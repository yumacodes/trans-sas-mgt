import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarPlus, Check, Undo2, X } from 'lucide-react';
import type { z } from 'zod';
import {
  LEAVE_STATUSES,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPES,
  LEAVE_TYPE_LABELS,
  leaveDays,
  leaveRequestInputSchema,
  type LeaveRequestDto,
  type LeaveRequestInput,
} from '@tsm/shared';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable, FilterSelect } from '@/components/app/DataTable';
import { ConfirmDialog, FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid, useIdempotencyKey } from '@/components/app/form';
import { useKeepInput } from '@/components/app/useKeepInput';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { DetailList, RecordModal } from '@/components/app/RecordModal';
import { LeaveStatusBadge } from '@/components/app/StatusBadges';
import { useOpenParam } from '@/components/app/useOpenParam';
import { useTableState } from '@/components/app/useTableState';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { patchRecord } from '@/lib/optimistic';
import { useListQuery } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { zodForm } from '@/lib/zodForm';

const period = (l: Pick<LeaveRequestDto, 'startDate' | 'endDate'>) =>
  l.startDate === l.endDate ? formatDate(l.startDate) : `${formatDate(l.startDate)} – ${formatDate(l.endDate)}`;

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * Leave. Everyone sees and requests their own; administrators (leave.approve) also get an
 * "All staff" view where they approve or reject pending requests.
 */
export default function LeavePage() {
  const { can } = useAuth();
  const approver = can('leave.approve');
  const state = useTableState(['scope', 'status']);
  const scope = approver && state.filters.scope === 'all' ? 'all' : 'mine';
  const result = useListQuery<LeaveRequestDto>(qk.leave, '/leave', { ...state.query, scope });
  const [openId, setOpenId] = useOpenParam();
  const [requesting, setRequesting] = useState(false);

  const columns: ColumnDef<LeaveRequestDto>[] = [
    ...(scope === 'all'
      ? [{ id: 'staff', header: 'Staff', cell: ({ row }) => row.original.requestedBy.fullName } satisfies ColumnDef<LeaveRequestDto>]
      : []),
    { id: 'type', header: 'Type', cell: ({ row }) => LEAVE_TYPE_LABELS[row.original.type] },
    { id: 'dates', header: 'Dates', cell: ({ row }) => <span className="whitespace-nowrap">{period(row.original)}</span> },
    { id: 'days', header: 'Days', cell: ({ row }) => days(row.original.days) },
    {
      id: 'reason',
      header: 'Reason',
      cell: ({ row }) => <span className="line-clamp-1 max-w-xs text-ink-muted">{row.original.reason}</span>,
    },
    { id: 'status', header: 'Status', cell: ({ row }) => <LeaveStatusBadge status={row.original.status} /> },
    {
      id: 'createdAt',
      header: 'Requested',
      cell: ({ row }) => <span className="whitespace-nowrap text-ink-muted">{formatDate(row.original.createdAt)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Leave"
        description={
          approver
            ? 'Request your own leave, and approve or reject requests from staff.'
            : 'Request leave and follow its progress. An administrator approves or rejects each request.'
        }
        actions={
          <Button onClick={() => setRequesting(true)}>
            <CalendarPlus aria-hidden /> Request leave
          </Button>
        }
      />
      {approver && (
        <div role="tablist" aria-label="Whose leave" className="mb-4 inline-flex rounded-xl border border-border bg-surface p-1">
          {(['mine', 'all'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={scope === value}
              className={cn(
                'rounded-lg px-4 py-1.5 text-sm font-medium transition-colors',
                scope === value ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink',
              )}
              onClick={() => state.setFilter('scope', value === 'all' ? 'all' : undefined)}
            >
              {value === 'mine' ? 'My leave' : 'All staff'}
            </button>
          ))}
        </div>
      )}
      <DataTable
        columns={columns}
        result={result}
        state={state}
        getRowId={(l) => l.id}
        caption={scope === 'all' ? 'Leave requests from all staff' : 'Your leave requests'}
        searchPlaceholder={scope === 'all' ? 'Search by name or reason' : 'Search reasons'}
        onRowClick={(l) => setOpenId(l.id)}
        filters={
          <FilterSelect
            label="Status"
            value={state.filters.status}
            onChange={(v) => state.setFilter('status', v)}
            options={LEAVE_STATUSES.map((s) => ({ value: s, label: LEAVE_STATUS_LABELS[s] }))}
          />
        }
        emptyTitle={scope === 'all' ? 'No leave requests yet' : 'You haven’t requested any leave'}
        emptyDescription="Requests appear here with their status as soon as they are sent."
        emptyAction={
          scope === 'mine' ? (
            <Button onClick={() => setRequesting(true)}>
              <CalendarPlus aria-hidden /> Request leave
            </Button>
          ) : undefined
        }
      />
      <LeaveRequestDialog open={requesting} onOpenChange={setRequesting} />
      <LeaveDetailModal leaveId={openId} onOpenChange={(o) => !o && setOpenId(null)} />
    </>
  );
}

type Output = z.output<typeof leaveRequestInputSchema>;
const blank = (): LeaveRequestInput => ({ type: 'annual', startDate: todayIso(), endDate: todayIso(), reason: '' });

export function LeaveRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const idem = useIdempotencyKey();
  const recovery = useKeepInput();
  const form = useForm<LeaveRequestInput, unknown, Output>({
    resolver: zodForm(leaveRequestInputSchema),
    defaultValues: blank(),
  });
  const { errors, isDirty } = form.formState;
  const [start, end] = form.watch(['startDate', 'endDate']);
  const count = start && end && end >= start ? leaveDays(start, end) : null;

  useEffect(() => {
    if (open && !recovery.restoring()) form.reset(blank());
  }, [open, recovery, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    // Close straight away; the request carries on in the background.
    onOpenChange(false);
    try {
      await run(() => api.post<LeaveRequestDto>('/leave', values, idem.keyFor(values)), {
        pending: 'Sending your request…',
        success: 'Leave requested. An administrator will review it.',
      });
      idem.reset();
      void queryClient.invalidateQueries({ queryKey: qk.leave });
    } catch (error) {
      // Reopen with what was typed; problems such as overlapping leave show on the field.
      recovery.keepNextOpen(error, form.setError);
      onOpenChange(true);
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      size="md"
      title="Request leave"
      description="Choose the first and last day you’ll be away, and say why. An administrator approves or rejects it."
    >
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody className="space-y-4">
          <FormGrid>
            <Field label="Type of leave" error={errors.type?.message} required className="sm:col-span-2">
              <NativeSelect {...form.register('type')}>
                {LEAVE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LEAVE_TYPE_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="First day" error={errors.startDate?.message} required>
              <Input type="date" {...form.register('startDate')} />
            </Field>
            <Field label="Last day" error={errors.endDate?.message} required hint={count ? days(count) : undefined}>
              <Input type="date" min={start || undefined} {...form.register('endDate')} />
            </Field>
            <Field label="Reason" error={errors.reason?.message} required className="sm:col-span-2">
              <Textarea rows={4} placeholder="e.g. Family wedding in Kumasi" {...form.register('reason')} />
            </Field>
          </FormGrid>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Send request</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function LeaveDetailModal({ leaveId, onOpenChange }: { leaveId: string | null; onOpenChange: (open: boolean) => void }) {
  const { can, me } = useAuth();
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [action, setAction] = useState<'approve' | 'reject' | 'withdraw' | null>(null);

  const query = useQuery({
    queryKey: [...qk.leave, 'detail', leaveId],
    queryFn: ({ signal }) => api.get<LeaveRequestDto>(`/leave/${leaveId}`, undefined, signal),
    enabled: Boolean(leaveId),
  });
  const l = query.data;
  const mine = Boolean(l && me && l.requestedBy.id === me.user.id);
  const canDecide = Boolean(l && l.status === 'pending' && can('leave.approve') && !mine);

  const send = async (path: string, body: unknown, status: LeaveRequestDto['status'], success: string) => {
    if (!l) return;
    try {
      await run(() => api.post<LeaveRequestDto>(`/leave/${l.id}/${path}`, body), {
        optimistic: () => patchRecord<LeaveRequestDto>(queryClient, qk.leave, l.id, { status }),
        success,
      });
      void queryClient.invalidateQueries({ queryKey: qk.leave });
    } catch {
      // The error dialog already explained the failure.
    }
  };

  const details = l && (
    <div className="space-y-5">
      <DetailList
        items={[
          { label: 'Staff', value: l.requestedBy.fullName },
          { label: 'Type', value: LEAVE_TYPE_LABELS[l.type] },
          { label: 'Dates', value: period(l) },
          { label: 'Length', value: days(l.days) },
          { label: 'Requested', value: formatDateTime(l.createdAt) },
          {
            label: l.status === 'rejected' ? 'Rejected by' : 'Approved by',
            value: l.decidedBy && (l.status === 'approved' || l.status === 'rejected') ? l.decidedBy.fullName : null,
          },
          { label: 'Decided', value: l.decidedAt ? formatDateTime(l.decidedAt) : null },
          { label: 'Reason', value: <span className="whitespace-pre-line">{l.reason}</span>, wide: true },
          { label: 'Administrator’s note', value: l.decisionNote, wide: true },
        ]}
      />
    </div>
  );

  return (
    <>
      <RecordModal
        open={Boolean(leaveId)}
        onOpenChange={onOpenChange}
        title={l ? `${LEAVE_TYPE_LABELS[l.type]} · ${l.requestedBy.fullName}` : 'Leave request'}
        subtitle={l ? `${period(l)} · ${days(l.days)}` : undefined}
        status={l && <LeaveStatusBadge status={l.status} />}
        loading={query.isLoading}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        tabs={l ? [{ value: 'details', label: 'Request', content: details }] : []}
        actions={
          l && (
            <>
              {mine && l.status === 'pending' && (
                <Button variant="secondary" onClick={() => setAction('withdraw')}>
                  <Undo2 aria-hidden /> Withdraw
                </Button>
              )}
              {canDecide && (
                <>
                  <Button variant="secondary" onClick={() => setAction('reject')}>
                    <X aria-hidden /> Reject
                  </Button>
                  <Button onClick={() => setAction('approve')}>
                    <Check aria-hidden /> Approve
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <ConfirmDialog
        open={action === 'approve' || action === 'withdraw'}
        onOpenChange={(o) => !o && setAction(null)}
        title={action === 'approve' ? 'Approve this leave?' : 'Withdraw this request?'}
        description={
          action === 'approve'
            ? `${l?.requestedBy.fullName ?? 'They'} will be told in the app and by email.`
            : 'Nobody has decided on it yet. You can send a new request at any time.'
        }
        confirmLabel={action === 'approve' ? 'Approve leave' : 'Withdraw request'}
        destructive={action === 'withdraw'}
        onConfirm={() =>
          action === 'approve'
            ? send('decision', { status: 'approved' }, 'approved', 'Leave approved')
            : send('cancel', undefined, 'cancelled', 'Request withdrawn')
        }
      />
      <ReasonDialog
        open={action === 'reject'}
        onOpenChange={(o) => !o && setAction(null)}
        title="Reject this leave?"
        description={`${l?.requestedBy.fullName ?? 'They'} will see your reason in the app and by email.`}
        label="Reason"
        confirmLabel="Reject leave"
        destructive
        onConfirm={(note) => void send('decision', { status: 'rejected', note }, 'rejected', 'Leave rejected')}
      />
    </>
  );
}
