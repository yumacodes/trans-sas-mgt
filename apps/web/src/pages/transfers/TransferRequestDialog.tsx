import { useEffect, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import type { z } from 'zod';
import {
  TRANSFER_MAX_LINES,
  TRANSFER_PRIORITIES,
  TRANSFER_PRIORITY_LABELS,
  transferRequestSchema,
  type TransferAvailabilityDto,
  type TransferBranchOptionDto,
  type TransferDto,
  type TransferRequestInput,
} from '@tsm/shared';
import { FormDialog } from '@/components/app/dialogs';
import { ItemNameInput } from '@/components/app/DocumentPickers';
import { Field, FormError, FormGrid, useIdempotencyKey } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { useKeepInput } from '@/components/app/useKeepInput';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatQuantity, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';

type Output = z.output<typeof transferRequestSchema>;
interface Label {
  name: string;
  unit: string;
}

/** Every active branch; `mine` marks the ones the user works in. */
export function useTransferBranches() {
  return useQuery({
    queryKey: [...qk.transfers, 'branches'],
    queryFn: ({ signal }) => api.get<TransferBranchOptionDto[]>('/transfers/branches', undefined, signal),
    staleTime: 5 * 60_000,
  });
}

/** Free stock (on hand less reserved) of some items at one branch. */
function useAvailability(branchId: string, itemIds: string[]) {
  const ids = [...new Set(itemIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: [...qk.transfers, 'availability', branchId, ids.join(',')],
    queryFn: async ({ signal }) => {
      const rows = await api.get<TransferAvailabilityDto[]>('/transfers/availability', { branchId, itemIds: ids.join(',') }, signal);
      return new Map(rows.map((r) => [r.stockItemId, r]));
    },
    enabled: Boolean(branchId) && ids.length > 0,
    staleTime: 0,
  });
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Editing a request that is still awaiting approval. */
  transfer?: TransferDto | null;
  onCreated?: (transfer: TransferDto) => void;
}

/** Asks for stock to move from one branch to another; an administrator approves it. */
export function TransferRequestDialog({ open, onOpenChange, transfer, onCreated }: Props) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const idem = useIdempotencyKey();
  const recovery = useKeepInput();
  const branches = useTransferBranches();
  const branchList = branches.data ?? [];
  const mine = branchList.filter((b) => b.mine);
  const [labels, setLabels] = useState<Label[]>([]);

  const blank = (): TransferRequestInput =>
    transfer
      ? {
          fromBranchId: transfer.fromBranch.id,
          toBranchId: transfer.toBranch.id,
          priority: transfer.priority,
          neededBy: transfer.neededBy ?? '',
          reason: transfer.reason,
          items: transfer.items.map((i) => ({ stockItemId: i.stockItemId, quantity: i.requestedQuantity })),
        }
      : {
          fromBranchId: '',
          // Most requests are for the requester's own branch.
          toBranchId: mine.length === 1 ? mine[0]!.id : '',
          priority: 'normal',
          neededBy: '',
          reason: '',
          items: [{ stockItemId: '', quantity: '' }],
        };
  const form = useForm<TransferRequestInput, unknown, Output>({
    resolver: zodForm(transferRequestSchema),
    defaultValues: blank(),
  });
  const lines = useFieldArray({ control: form.control, name: 'items' });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (open && !recovery.restoring()) {
      form.reset(blank());
      setLabels(transfer ? transfer.items.map((i) => ({ name: i.name, unit: i.unit })) : [{ name: '', unit: '' }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, transfer?.id, branches.isSuccess]);

  const fromBranchId = form.watch('fromBranchId');
  const toBranchId = form.watch('toBranchId');
  const items = form.watch('items');
  const fromName = branchList.find((b) => b.id === fromBranchId)?.name;
  const availability = useAvailability(fromBranchId, items.map((i) => i.stockItemId));
  const tooFewBranches = branches.isSuccess && branchList.length < 2;

  const setLabel = (index: number, label: Label) =>
    setLabels((prev) => {
      const next = [...prev];
      next[index] = label;
      return next;
    });

  const onSubmit = form.handleSubmit(async (values) => {
    onOpenChange(false);
    try {
      const saved = await run(
        () =>
          transfer
            ? api.put<TransferDto>(`/transfers/${transfer.id}`, values)
            : api.post<TransferDto>('/transfers', values, idem.keyFor(values)),
        {
          pending: transfer ? 'Saving the request…' : 'Sending the request…',
          success: (t) => (transfer ? `Request ${t.number} updated` : `Transfer ${t.number} requested. An administrator will review it.`),
        },
      );
      idem.reset();
      void queryClient.invalidateQueries({ queryKey: qk.transfers });
      if (!transfer && saved) onCreated?.(saved);
    } catch (error) {
      recovery.keepNextOpen(error, form.setError);
      onOpenChange(true);
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      size="lg"
      title={transfer ? `Edit request ${transfer.number}` : 'Request a stock transfer'}
      description="Say which branch has the stock, which branch needs it and why. An administrator approves it, then logistics moves it."
    >
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody className="space-y-5">
          {tooFewBranches && <FormError message="Transfers need at least two active branches. Ask your administrator to add one." />}
          <FormGrid>
            <Field label="From branch (has the stock)" error={errors.fromBranchId?.message} required>
              <NativeSelect {...form.register('fromBranchId')}>
                <option value="">Choose a branch</option>
                {branchList
                  .filter((b) => b.id !== toBranchId || b.id === fromBranchId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="To branch (needs the stock)" error={errors.toBranchId?.message} required>
              <NativeSelect {...form.register('toBranchId')}>
                <option value="">Choose a branch</option>
                {branchList
                  .filter((b) => b.id !== fromBranchId || b.id === toBranchId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                      {b.mine ? ' (your branch)' : ''}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Priority" error={errors.priority?.message}>
              <NativeSelect {...form.register('priority')}>
                {TRANSFER_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TRANSFER_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Needed by" error={errors.neededBy?.message} hint="Optional">
              <Input type="date" min={todayIso()} {...form.register('neededBy')} />
            </Field>
            <Field label="Reason" error={errors.reason?.message} required className="sm:col-span-2">
              <Textarea rows={2} placeholder="e.g. Customer order SL-2026-0142 at Tamale; we have none in stock" {...form.register('reason')} />
            </Field>
          </FormGrid>

          <div className="space-y-3">
            <h3 className="eyebrow !text-accent">Items</h3>
            {errors.items?.message && <FormError message={errors.items.message} />}
            {lines.fields.map((field, index) => {
              const e = errors.items?.[index];
              const itemId = items[index]?.stockItemId ?? '';
              const label = labels[index] ?? { name: '', unit: '' };
              const free = itemId ? availability.data?.get(itemId) : undefined;
              const asked = Number(items[index]?.quantity || 0);
              const hint =
                itemId && fromBranchId
                  ? availability.isLoading
                    ? 'Checking stock…'
                    : `Free at ${fromName ?? 'source'}: ${formatQuantity(free?.available ?? '0')} ${label.unit}`.trim()
                  : undefined;
              const over = free !== undefined && asked > Number(free.available);
              return (
                <div
                  key={field.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-2xl border border-border p-3 sm:grid-cols-[minmax(0,3fr)_150px_auto]"
                >
                  <Field label="Item" error={e?.stockItemId?.message} required className="col-span-2 sm:col-span-1">
                    <ItemNameInput
                      base="/transfers"
                      value={label.name}
                      invalid={Boolean(e?.stockItemId)}
                      placeholder="Search item code or name"
                      onChange={(text) => {
                        setLabel(index, { name: text, unit: '' });
                        form.setValue(`items.${index}.stockItemId`, '', { shouldDirty: true });
                      }}
                      onPick={(i) => {
                        setLabel(index, { name: i.name, unit: i.unit });
                        form.setValue(`items.${index}.stockItemId`, i.id, { shouldDirty: true, shouldValidate: true });
                      }}
                    />
                  </Field>
                  <Field
                    label="Quantity"
                    error={e?.quantity?.message ?? (over ? 'More than is free there; it may be approved for less.' : undefined)}
                    required
                    hint={hint}
                  >
                    <Input inputMode="decimal" className="tabular" {...form.register(`items.${index}.quantity`)} />
                  </Field>
                  <div className="flex items-end pb-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove item ${index + 1}`}
                      disabled={lines.fields.length <= 1}
                      onClick={() => {
                        lines.remove(index);
                        setLabels((prev) => prev.filter((_, i) => i !== index));
                      }}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={lines.fields.length >= TRANSFER_MAX_LINES}
              onClick={() => {
                lines.append({ stockItemId: '', quantity: '' });
                setLabels((prev) => [...prev, { name: '', unit: '' }]);
              }}
            >
              <Plus aria-hidden /> Add item
            </Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit" disabled={tooFewBranches}>
            {transfer ? 'Save request' : 'Send request'}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
