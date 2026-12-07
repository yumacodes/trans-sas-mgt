import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toDecimal, type TransferDto, type TransferLineDto } from '@tsm/shared';
import { FormDialog } from '@/components/app/dialogs';
import { Field, FormGrid, useIdempotencyKey } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError } from '@/lib/api';
import { formatQuantity, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';

export type TransferStep = 'approve' | 'dispatch' | 'receive';

interface StepCopy {
  title: (t: TransferDto) => string;
  description: (t: TransferDto) => string;
  /** The quantity the previous step allowed, and its column heading. */
  limit: (l: TransferLineDto) => string;
  limitLabel: string;
  inputLabel: string;
  submit: string;
  pending: string;
  success: (t: TransferDto) => string;
  noteLabel: string;
  notePlaceholder: string;
  /** A note is required when any line falls short of its limit. */
  noteRequiredWhenShort: string | null;
}

const COPY: Record<TransferStep, StepCopy> = {
  approve: {
    title: (t) => `Approve transfer ${t.number}`,
    description: (t) =>
      `Approve what ${t.fromBranch.name} should send to ${t.toBranch.name}. You can approve less than was asked; the approved stock is reserved at ${t.fromBranch.name} until it leaves.`,
    limit: (l) => l.requestedQuantity,
    limitLabel: 'Asked',
    inputLabel: 'Approve',
    submit: 'Approve transfer',
    pending: 'Approving…',
    success: (t) => `Transfer ${t.number} approved. Logistics has been told to dispatch it.`,
    noteLabel: 'Note for the requester and logistics',
    notePlaceholder: 'Optional',
    noteRequiredWhenShort: null,
  },
  dispatch: {
    title: (t) => `Dispatch transfer ${t.number}`,
    description: (t) =>
      `Enter what is loaded for ${t.toBranch.name}. It leaves ${t.fromBranch.name}'s stock now and shows as in transit until the receiving branch confirms it.`,
    limit: (l) => l.approvedQuantity ?? '0',
    limitLabel: 'Approved',
    inputLabel: 'Loaded',
    submit: 'Dispatch',
    pending: 'Recording the dispatch…',
    success: (t) => `Transfer ${t.number} dispatched. ${t.toBranch.name} has been told it is on its way.`,
    noteLabel: 'Dispatch note',
    notePlaceholder: 'Packaging, seal number, anything the receiver should know',
    noteRequiredWhenShort: 'Say why less than approved is being sent.',
  },
  receive: {
    title: (t) => `Receive transfer ${t.number}`,
    description: (t) =>
      `Count what arrived from ${t.fromBranch.name} and enter it. Only what you enter goes into ${t.toBranch.name}'s stock; record any shortage or damage below.`,
    limit: (l) => l.dispatchedQuantity ?? '0',
    limitLabel: 'Sent',
    inputLabel: 'Received in good condition',
    submit: 'Confirm receipt',
    pending: 'Confirming receipt…',
    success: (t) =>
      t.hasDiscrepancy ? `Transfer ${t.number} received short. The administrators have been told.` : `Transfer ${t.number} received in full. Stock updated.`,
    noteLabel: 'Receipt note',
    notePlaceholder: 'Missing or damaged items, condition of the goods',
    noteRequiredWhenShort: 'Describe what was missing or damaged.',
  },
};

interface Props {
  step: TransferStep | null;
  transfer: TransferDto;
  onOpenChange: (open: boolean) => void;
}

/** Approve, dispatch or receive: one quantity per line, capped by the step before. */
export function TransferStepDialog({ step, transfer, onOpenChange }: Props) {
  const open = step !== null;
  const copy = COPY[step ?? 'approve'];
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const idem = useIdempotencyKey();
  const lines = transfer.items.filter((l) => toDecimal(copy.limit(l)).gt(0));

  const initial = useMemo(() => Object.fromEntries(lines.map((l) => [l.id, copy.limit(l)])), [step, transfer.id, transfer.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [quantities, setQuantities] = useState<Record<string, string>>(initial);
  const [note, setNote] = useState('');
  const [transport, setTransport] = useState({ carrier: '', vehicleNumber: '', driverName: '', driverPhone: '', expectedArrival: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Set when the dialog reopens after a refused save, so what was typed is kept.
  const keepInput = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (keepInput.current) {
      keepInput.current = false;
      return;
    }
    // Start from "everything allowed"; people lower what isn't.
    setQuantities(initial);
    setNote('');
    setTransport({ carrier: '', vehicleNumber: '', driverName: '', driverPhone: '', expectedArrival: '' });
    setErrors({});
  }, [open, initial]);

  const isDirty =
    note.trim() !== '' ||
    Object.values(transport).some((v) => v !== '') ||
    Object.entries(quantities).some(([id, q]) => (initial[id] ?? '') !== q);

  const shortLines = lines.filter((l) => {
    const q = quantities[l.id] ?? '';
    return /^\d+(\.\d{1,3})?$/.test(q) && toDecimal(q).lt(copy.limit(l));
  });

  const submit = async () => {
    if (!step) return;
    const found: Record<string, string> = {};
    for (const l of lines) {
      const q = (quantities[l.id] ?? '').trim();
      if (!/^\d+(\.\d{1,3})?$/.test(q)) found[l.id] = 'Enter 0 or a quantity.';
      else if (toDecimal(q).gt(copy.limit(l))) found[l.id] = `At most ${formatQuantity(copy.limit(l))}.`;
    }
    const total = lines.reduce((sum, l) => sum + Number(quantities[l.id] || 0), 0);
    if (step !== 'receive' && total <= 0) {
      found.items = step === 'approve' ? 'Approve at least one item, or reject the request.' : 'Load at least one item, or ask an administrator to cancel.';
    }
    if (copy.noteRequiredWhenShort && shortLines.length && !note.trim()) found.note = copy.noteRequiredWhenShort;
    setErrors(found);
    if (Object.keys(found).length) return;

    const body: Record<string, unknown> = {
      items: lines.map((l) => ({ lineId: l.id, quantity: quantities[l.id]!.trim() })),
      note: note.trim() || null,
      ...(step === 'dispatch' ? transport : {}),
    };
    onOpenChange(false);
    try {
      await run(() => api.post<TransferDto>(`/transfers/${transfer.id}/${step}`, body, step === 'approve' ? undefined : idem.keyFor(body)), {
        pending: copy.pending,
        success: copy.success,
      });
      idem.reset();
      void queryClient.invalidateQueries({ queryKey: qk.transfers });
      void queryClient.invalidateQueries({ queryKey: qk.stockBalances });
      void queryClient.invalidateQueries({ queryKey: qk.stockItems });
      void queryClient.invalidateQueries({ queryKey: qk.notifications });
    } catch (error) {
      // Field problems (not enough stock, a missing note) reopen the dialog on the right line.
      if (error instanceof ApiError && error.fields) {
        const mapped: Record<string, string> = {};
        for (const [key, message] of Object.entries(error.fields)) {
          const match = /^items\.(\d+)\.quantity$/.exec(key);
          const line = match ? transfer.items[Number(match[1])] : undefined;
          if (line) mapped[line.id] = message;
          else if (key === 'note') mapped.note = message;
          else if (!match) mapped.items = message;
        }
        if (Object.keys(mapped).length) {
          keepInput.current = true;
          setErrors(mapped);
          onOpenChange(true);
        }
      }
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      size="lg"
      title={copy.title(transfer)}
      description={copy.description(transfer)}
    >
      <DialogBody className="space-y-4">
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-left text-xs text-ink-muted">
              <tr>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">{copy.limitLabel}</th>
                <th className="px-3 py-2 text-right">{copy.inputLabel}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-t border-border align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium text-ink">{l.name}</div>
                    <div className="text-xs text-ink-subtle">{l.sku}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular">
                    {formatQuantity(copy.limit(l))} {l.unit}
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      inputMode="decimal"
                      aria-label={`${copy.inputLabel}: ${l.name}`}
                      aria-invalid={Boolean(errors[l.id])}
                      className={cn('ml-auto h-9 w-28 text-right tabular', errors[l.id] && 'border-danger')}
                      value={quantities[l.id] ?? ''}
                      onChange={(e) => setQuantities((q) => ({ ...q, [l.id]: e.target.value }))}
                    />
                    {errors[l.id] && <p className="mt-1 max-w-56 text-right text-xs text-danger ml-auto">{errors[l.id]}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errors.items && (
          <p role="alert" className="text-sm text-danger">
            {errors.items}
          </p>
        )}

        {step === 'dispatch' && (
          <FormGrid>
            <Field label="Carrier" hint="Company vehicle, courier or bus company">
              <Input value={transport.carrier} onChange={(e) => setTransport((t) => ({ ...t, carrier: e.target.value }))} />
            </Field>
            <Field label="Vehicle number">
              <Input
                value={transport.vehicleNumber}
                placeholder="GR 1234-24"
                onChange={(e) => setTransport((t) => ({ ...t, vehicleNumber: e.target.value }))}
              />
            </Field>
            <Field label="Driver’s name">
              <Input value={transport.driverName} onChange={(e) => setTransport((t) => ({ ...t, driverName: e.target.value }))} />
            </Field>
            <Field label="Driver’s phone">
              <Input
                type="tel"
                inputMode="tel"
                value={transport.driverPhone}
                onChange={(e) => setTransport((t) => ({ ...t, driverPhone: e.target.value }))}
              />
            </Field>
            <Field label="Expected arrival">
              <Input
                type="date"
                min={todayIso()}
                value={transport.expectedArrival}
                onChange={(e) => setTransport((t) => ({ ...t, expectedArrival: e.target.value }))}
              />
            </Field>
          </FormGrid>
        )}

        <Field
          label={copy.noteLabel}
          error={errors.note}
          required={Boolean(copy.noteRequiredWhenShort && shortLines.length)}
          hint={copy.noteRequiredWhenShort && shortLines.length ? `${shortLines.length} line(s) below the ${copy.limitLabel.toLowerCase()} quantity.` : undefined}
        >
          <Textarea rows={2} value={note} placeholder={copy.notePlaceholder} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()}>{copy.submit}</Button>
      </DialogFooter>
    </FormDialog>
  );
}
