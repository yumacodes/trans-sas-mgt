import { useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Ban, Check, CircleCheck, FileDown, PackageCheck, Pencil, Printer, Truck, X } from 'lucide-react';
import { TRANSFER_PRIORITY_LABELS, toDecimal, type TransferDto, type TransferPersonDto } from '@tsm/shared';
import { ReasonDialog } from '@/components/app/dialogs';
import { EntityHistory } from '@/components/app/EntityHistory';
import { useOperation } from '@/components/app/OperationFeedback';
import { DetailList, RecordModal } from '@/components/app/RecordModal';
import { TransferStatusBadge } from '@/components/app/StatusBadges';
import { usePdfActions } from '@/components/app/usePdfActions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, formatQuantity } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { TransferRequestDialog } from './TransferRequestDialog';
import { TransferStepDialog, type TransferStep } from './TransferStepDialog';

interface Props {
  transferId: string | null;
  onOpenChange: (open: boolean) => void;
}

export function TransferDetailModal({ transferId, onOpenChange }: Props) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const pdf = usePdfActions('/transfers');
  const [step, setStep] = useState<TransferStep | null>(null);
  const lastStep = useRef<TransferStep>('approve');
  const [reasonFor, setReasonFor] = useState<'reject' | 'cancel' | null>(null);
  const [editing, setEditing] = useState(false);

  const query = useQuery({
    queryKey: [...qk.transfers, 'detail', transferId],
    queryFn: ({ signal }) => api.get<TransferDto>(`/transfers/${transferId}`, undefined, signal),
    enabled: Boolean(transferId),
  });
  const t = query.data;

  const openStep = (s: TransferStep) => {
    lastStep.current = s;
    setStep(s);
  };

  const sendReason = async (action: 'reject' | 'cancel', reason: string) => {
    if (!t) return;
    try {
      await run(() => api.post<TransferDto>(`/transfers/${t.id}/${action}`, { reason }), {
        success: action === 'reject' ? `Transfer ${t.number} rejected` : `Transfer ${t.number} cancelled`,
      });
      void queryClient.invalidateQueries({ queryKey: qk.transfers });
      void queryClient.invalidateQueries({ queryKey: qk.stockBalances });
    } catch {
      // The error dialog already explained the failure.
    }
  };

  const overview = t && (
    <div className="space-y-5">
      <Progress transfer={t} />
      <DetailList
        items={[
          {
            label: 'Route',
            value: (
              <span className="flex flex-wrap items-center gap-1.5">
                {t.fromBranch.name} <ArrowRight aria-label="to" className="size-3.5 text-ink-subtle" /> {t.toBranch.name}
              </span>
            ),
          },
          {
            label: 'Priority',
            value: t.priority === 'urgent' ? <Badge tone="danger">Urgent</Badge> : TRANSFER_PRIORITY_LABELS[t.priority],
          },
          { label: 'Needed by', value: t.neededBy ? formatDate(t.neededBy) : null },
          { label: 'Expected arrival', value: t.expectedArrival ? formatDate(t.expectedArrival) : null },
          { label: 'Reason', value: t.reason, wide: true },
          ...(t.dispatchedAt
            ? [
                { label: 'Carrier', value: t.carrier },
                { label: 'Vehicle', value: t.vehicleNumber },
                {
                  label: 'Driver',
                  value: t.driverName ? `${t.driverName}${t.driverPhone ? ` · ${t.driverPhone}` : ''}` : t.driverPhone,
                },
              ]
            : []),
          { label: t.status === 'rejected' ? 'Reason for rejection' : 'Approval note', value: t.decisionNote, wide: true },
          { label: 'Dispatch note', value: t.dispatchNote, wide: true },
          { label: 'Receipt note', value: t.receiptNote, wide: true },
          { label: 'Reason for cancelling', value: t.cancelReason, wide: true },
        ].filter((i) => i.value !== null && i.value !== undefined && i.value !== '')}
      />
      <LinesTable transfer={t} />
    </div>
  );

  const actions = t && (
    <>
      {t.can.cancel && (
        <Button variant="secondary" onClick={() => setReasonFor('cancel')}>
          <Ban aria-hidden /> Cancel transfer
        </Button>
      )}
      {t.can.edit && (
        <Button variant="secondary" onClick={() => setEditing(true)}>
          <Pencil aria-hidden /> Edit
        </Button>
      )}
      {t.can.approve && (
        <>
          <Button variant="secondary" onClick={() => setReasonFor('reject')}>
            <X aria-hidden /> Reject
          </Button>
          <Button onClick={() => openStep('approve')}>
            <Check aria-hidden /> Approve
          </Button>
        </>
      )}
      {t.can.dispatch && (
        <Button onClick={() => openStep('dispatch')}>
          <Truck aria-hidden /> Dispatch
        </Button>
      )}
      {t.can.receive && (
        <Button onClick={() => openStep('receive')}>
          <PackageCheck aria-hidden /> Confirm receipt
        </Button>
      )}
      <Button variant="secondary" onClick={() => void pdf.print(t)} loading={pdf.isBusy('print', t.id)}>
        <Printer aria-hidden /> Print
      </Button>
    </>
  );

  return (
    <>
      <RecordModal
        open={Boolean(transferId)}
        onOpenChange={onOpenChange}
        title={t ? `Transfer ${t.number}` : 'Transfer'}
        reference={t?.number}
        subtitle={t ? `${t.fromBranch.name} → ${t.toBranch.name} · ${t.itemCount} item${t.itemCount === 1 ? '' : 's'}` : undefined}
        status={t && <TransferStatusBadge status={t.status} short={t.hasDiscrepancy} />}
        loading={query.isLoading}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        tabs={
          t
            ? [
                { value: 'details', label: 'Transfer', content: overview },
                { value: 'history', label: 'History', content: <EntityHistory entityType="stock_transfer" entityId={t.id} /> },
              ]
            : []
        }
        menu={t ? [{ label: 'Download PDF', icon: <FileDown />, onSelect: () => void pdf.download(t) }] : undefined}
        actions={actions}
      />
      {t && (
        <>
          <TransferStepDialog
            step={step}
            transfer={t}
            onOpenChange={(o) => setStep(o ? lastStep.current : null)}
          />
          <TransferRequestDialog open={editing} onOpenChange={setEditing} transfer={t} />
          <ReasonDialog
            open={reasonFor !== null}
            onOpenChange={(o) => !o && setReasonFor(null)}
            title={reasonFor === 'reject' ? `Reject transfer ${t.number}?` : `Cancel transfer ${t.number}?`}
            description={
              reasonFor === 'reject'
                ? `${t.requestedBy.fullName} will see your reason.`
                : t.status === 'approved'
                  ? 'The stock reserved for it at the sending branch is freed. Logistics and the requester are told.'
                  : 'The request is withdrawn before anyone acts on it.'
            }
            label="Reason"
            confirmLabel={reasonFor === 'reject' ? 'Reject transfer' : 'Cancel transfer'}
            destructive
            onConfirm={(reason) => reasonFor && void sendReason(reasonFor, reason)}
          />
        </>
      )}
    </>
  );
}

/** The four hand-offs, with who did each and when. */
function Progress({ transfer: t }: { transfer: TransferDto }) {
  const stopped = t.status === 'rejected' || t.status === 'cancelled';
  const stages: { label: string; person: TransferPersonDto | null; at: string | null; done: boolean; icon: ReactNode }[] = [
    { label: 'Requested', person: t.requestedBy, at: t.requestedAt, done: true, icon: <Pencil aria-hidden /> },
    {
      label: t.status === 'rejected' ? 'Rejected' : 'Approved',
      person: t.decidedBy,
      at: t.decidedAt,
      done: Boolean(t.decidedAt),
      icon: t.status === 'rejected' ? <X aria-hidden /> : <Check aria-hidden />,
    },
    { label: 'Dispatched', person: t.dispatchedBy, at: t.dispatchedAt, done: Boolean(t.dispatchedAt), icon: <Truck aria-hidden /> },
    {
      label: t.hasDiscrepancy ? 'Received short' : 'Received',
      person: t.receivedBy,
      at: t.receivedAt,
      done: Boolean(t.receivedAt),
      icon: <CircleCheck aria-hidden />,
    },
  ];
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Progress">
      {stages.map((s) => {
        const failed = s.done && (s.label === 'Rejected' || s.label === 'Received short');
        return (
          <li
            key={s.label}
            className={cn(
              'rounded-2xl border p-3 text-sm',
              s.done ? (failed ? 'border-warning/40 bg-warning/5' : 'border-success/30 bg-success/5') : 'border-border text-ink-subtle',
            )}
          >
            <div className="flex items-center gap-2 font-medium [&_svg]:size-4">
              {s.icon}
              {s.label}
            </div>
            {s.done ? (
              <>
                <div className="mt-1 text-ink">{s.person?.fullName ?? '—'}</div>
                <div className="text-xs text-ink-muted">{s.at ? formatDateTime(s.at) : ''}</div>
              </>
            ) : (
              <div className="mt-1 text-xs">{stopped ? 'Not reached' : 'Waiting'}</div>
            )}
          </li>
        );
      })}
      {t.status === 'cancelled' && (
        <li className="col-span-2 rounded-2xl border border-border bg-surface-muted/60 p-3 text-sm sm:col-span-4">
          Cancelled by {t.cancelledBy?.fullName ?? 'someone'} on {t.cancelledAt ? formatDateTime(t.cancelledAt) : '—'}.
        </li>
      )}
    </ol>
  );
}

/** Each line through every stage, with any shortfall marked. */
function LinesTable({ transfer: t }: { transfer: TransferDto }) {
  const cell = (v: string | null) => (v === null ? <span className="text-ink-subtle">—</span> : formatQuantity(v));
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-surface-muted text-left text-xs text-ink-muted">
          <tr>
            <th className="px-3 py-2">Item</th>
            <th className="px-3 py-2 text-right">Asked</th>
            <th className="px-3 py-2 text-right">Approved</th>
            <th className="px-3 py-2 text-right">Sent</th>
            <th className="px-3 py-2 text-right">Received</th>
            <th className="px-3 py-2">Unit</th>
          </tr>
        </thead>
        <tbody>
          {t.items.map((l) => {
            const short =
              l.receivedQuantity !== null && l.dispatchedQuantity !== null && toDecimal(l.receivedQuantity).lt(l.dispatchedQuantity);
            return (
              <tr key={l.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <div className="font-medium text-ink">{l.name}</div>
                  <div className="text-xs text-ink-subtle">{l.sku}</div>
                </td>
                <td className="px-3 py-2 text-right tabular">{cell(l.requestedQuantity)}</td>
                <td className="px-3 py-2 text-right tabular">{cell(l.approvedQuantity)}</td>
                <td className="px-3 py-2 text-right tabular">{cell(l.dispatchedQuantity)}</td>
                <td className={cn('px-3 py-2 text-right tabular', short && 'font-semibold text-danger')}>
                  {cell(l.receivedQuantity)}
                  {short && <span className="sr-only"> (short)</span>}
                </td>
                <td className="px-3 py-2 text-ink-muted">{l.unit}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
