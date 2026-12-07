import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRight, FileDown, PackagePlus, Printer } from 'lucide-react';
import {
  TRANSFER_STATUSES,
  TRANSFER_STATUS_LABELS,
  type TransferDto,
  type TransferQueue,
} from '@tsm/shared';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable, FilterSelect } from '@/components/app/DataTable';
import { PageHeader } from '@/components/app/PageHeader';
import { TransferStatusBadge } from '@/components/app/StatusBadges';
import { useOpenParam } from '@/components/app/useOpenParam';
import { usePdfActions } from '@/components/app/usePdfActions';
import { useTableState } from '@/components/app/useTableState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { useListQuery, useTransferQueueCounts } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { TransferDetailModal } from './TransferDetailModal';
import { TransferRequestDialog, useTransferBranches } from './TransferRequestDialog';

type Tab = 'all' | TransferQueue;

/**
 * Stock transfers between branches. Requests are approved by an administrator, dispatched
 * by logistics at the sending branch and confirmed by the receiving branch. The tabs show
 * what is waiting on the signed-in user.
 */
export default function TransfersPage() {
  const { can } = useAuth();
  // Approvers only review; the hands-on steps belong to the help desk, logistics and branches.
  const approver = can('transfers.approve');
  const step = (action: 'request' | 'dispatch' | 'receive') => !approver && can(`transfers.${action}`);
  const state = useTableState(['queue', 'status', 'branchId', 'direction']);
  const counts = useTransferQueueCounts().data;
  const branches = useTransferBranches().data ?? [];
  const [openId, setOpenId] = useOpenParam();
  const [requesting, setRequesting] = useState(false);
  const pdf = usePdfActions('/transfers');

  const tabs: { value: Tab; label: string; count?: number; show: boolean }[] = [
    { value: 'all', label: 'All transfers', show: true },
    { value: 'approve', label: 'To approve', count: counts?.approve, show: can('transfers.approve') },
    { value: 'dispatch', label: 'To dispatch', count: counts?.dispatch, show: step('dispatch') },
    { value: 'receive', label: 'To receive', count: counts?.receive, show: !approver && ((counts?.receive ?? 0) > 0 || step('receive')) },
    { value: 'mine', label: 'My requests', show: step('request') },
  ];
  const visibleTabs = tabs.filter((t) => t.show);
  const tab = (visibleTabs.find((t) => t.value === state.filters.queue)?.value ?? 'all') as Tab;
  const result = useListQuery<TransferDto>(qk.transfers, '/transfers', {
    ...state.query,
    queue: tab === 'all' ? undefined : tab,
  });

  const columns: ColumnDef<TransferDto>[] = [
    {
      id: 'number',
      meta: { sortKey: 'number' },
      header: 'Transfer',
      cell: ({ row }) => (
        <span className="flex items-center gap-2 whitespace-nowrap font-medium text-ink">
          {row.original.number}
          {row.original.priority === 'urgent' && <Badge tone="danger">Urgent</Badge>}
        </span>
      ),
    },
    {
      id: 'route',
      header: 'From → To',
      cell: ({ row }) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          {row.original.fromBranch.name}
          <ArrowRight aria-label="to" className="size-3.5 text-ink-subtle" />
          {row.original.toBranch.name}
        </span>
      ),
    },
    {
      id: 'items',
      header: 'Items',
      cell: ({ row }) => (
        <span className="line-clamp-1 max-w-xs text-ink-muted">
          {row.original.items.map((i) => i.name).join(', ')}
        </span>
      ),
    },
    {
      id: 'status',
      meta: { sortKey: 'status' },
      header: 'Status',
      cell: ({ row }) => <TransferStatusBadge status={row.original.status} short={row.original.hasDiscrepancy} />,
    },
    { id: 'requestedBy', header: 'Requested by', cell: ({ row }) => row.original.requestedBy.fullName },
    {
      id: 'requestedAt',
      meta: { sortKey: 'requestedAt' },
      header: 'Requested',
      cell: ({ row }) => <span className="whitespace-nowrap text-ink-muted">{formatDate(row.original.requestedAt)}</span>,
    },
    {
      id: 'neededBy',
      meta: { sortKey: 'neededBy' },
      header: 'Needed by',
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-ink-muted">{row.original.neededBy ? formatDate(row.original.neededBy) : '—'}</span>
      ),
    },
  ];

  const requestButton = step('request') && (
    <Button onClick={() => setRequesting(true)}>
      <PackagePlus aria-hidden /> Request transfer
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Transfers"
        description={
          approver
            ? 'Review transfer requests from the help desk: approve or reject them, and follow each one until the receiving branch confirms it.'
            : 'Move stock between branches: the help desk requests, an administrator approves, logistics dispatches and the receiving branch confirms.'
        }
        actions={requestButton}
      />
      {visibleTabs.length > 1 && (
        <div role="tablist" aria-label="Which transfers" className="mb-4 flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1 sm:inline-flex">
          {visibleTabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              className={cn(
                'flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-colors',
                tab === t.value ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink',
              )}
              onClick={() => state.setFilter('queue', t.value === 'all' ? undefined : t.value)}
            >
              {t.label}
              {Boolean(t.count) && (
                <span
                  className={cn(
                    'flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none',
                    tab === t.value ? 'bg-white/25 text-white' : 'bg-danger text-white',
                  )}
                >
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      <DataTable
        columns={columns}
        result={result}
        state={state}
        getRowId={(t) => t.id}
        caption="Stock transfers"
        searchPlaceholder="Search number, item, reason or requester"
        onRowClick={(t) => setOpenId(t.id)}
        rowActions={(t) => [
          { label: 'Print transfer note', icon: <Printer />, onSelect: () => void pdf.print(t) },
          { label: 'Download PDF', icon: <FileDown />, onSelect: () => void pdf.download(t) },
        ]}
        filters={
          <>
            <FilterSelect
              label="Status"
              value={state.filters.status}
              onChange={(v) => state.setFilter('status', v)}
              options={TRANSFER_STATUSES.map((s) => ({ value: s, label: TRANSFER_STATUS_LABELS[s] }))}
            />
            <FilterSelect
              label="Branch"
              value={state.filters.branchId}
              onChange={(v) => state.setFilter('branchId', v)}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
            {state.filters.branchId && (
              <FilterSelect
                label="Direction"
                value={state.filters.direction}
                onChange={(v) => state.setFilter('direction', v)}
                options={[
                  { value: 'out', label: 'Leaving this branch' },
                  { value: 'in', label: 'Coming to this branch' },
                ]}
              />
            )}
          </>
        }
        emptyTitle={tab === 'all' ? 'No transfers yet' : 'Nothing waiting on you'}
        emptyDescription={
          tab === 'all'
            ? 'When a branch needs stock another branch holds, request a transfer. It appears here at every step.'
            : 'Transfers that need your action will appear here.'
        }
        emptyAction={tab === 'all' && requestButton ? requestButton : undefined}
      />
      <TransferRequestDialog open={requesting} onOpenChange={setRequesting} onCreated={(t) => setOpenId(t.id)} />
      <TransferDetailModal transferId={openId} onOpenChange={(o) => !o && setOpenId(null)} />
    </>
  );
}
