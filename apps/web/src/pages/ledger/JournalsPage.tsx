import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Link, useSearchParams } from 'react-router';
import { BookOpenCheck, CheckCircle2, Download, Pencil, Plus, Printer, Trash2, Undo2, X } from 'lucide-react';
import type { z } from 'zod';
import {
  JOURNAL_HELD_REASON_LABELS,
  JOURNAL_SOURCE_LABELS,
  JOURNAL_SOURCES,
  JOURNAL_STATUS_LABELS,
  JOURNAL_STATUSES,
  journalInputSchema,
  toDecimal,
  type JournalEntryDto,
  type JournalInput,
  type JournalStatus,
  type JournalTemplateDto,
  type LedgerPartiesDto,
} from '@tsm/shared';
import { AttachmentsPanel } from '@/components/app/AttachmentsPanel';
import { usePdfActions } from '@/components/app/usePdfActions';
import { CellLink, DataTable, FilterSelect } from '@/components/app/DataTable';
import { ConfirmDialog, FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { DetailList, RecordModal } from '@/components/app/RecordModal';
import { useOpenParam } from '@/components/app/useOpenParam';
import { useTableState } from '@/components/app/useTableState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { useBranchOptions, useListQuery } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';
import { LedgerTable } from './LedgerTable';
import { accountLabel, amountOrBlank, ghs, useJournalTemplates, useLedgerAccountOptions, useLedgerSettings } from './ledgerData';

const STATUS_TONE: Record<JournalStatus, 'neutral' | 'warning' | 'success'> = { draft: 'neutral', held: 'warning', posted: 'success' };

export function JournalStatusBadge({ entry }: { entry: Pick<JournalEntryDto, 'status' | 'reversedBy'> }) {
  if (entry.reversedBy) return <Badge tone="neutral">Reversed</Badge>;
  return (
    <Badge tone={STATUS_TONE[entry.status]} dot>
      {JOURNAL_STATUS_LABELS[entry.status]}
    </Badge>
  );
}

export default function JournalsPage() {
  const state = useTableState(['source', 'status', 'dateFrom', 'dateTo'], { sort: 'date:desc' });
  const result = useListQuery<JournalEntryDto>([...qk.ledger, 'journals'], '/ledger/journals', state.query);
  const [viewId, setViewId, closeView] = useOpenParam();
  const [form, setForm] = useState<{ open: boolean; entry: JournalEntryDto | null; opening: boolean; preset?: TemplatePreset }>({
    open: false,
    entry: null,
    opening: false,
  });
  // A link such as the Income Statement's "Post the tax provision" opens a prefilled journal.
  const [params, setParams] = useSearchParams();
  const templates = useJournalTemplates();
  useEffect(() => {
    const key = params.get('template');
    if (!key || !templates.data) return;
    const template = templates.data.find((t) => t.key === key || t.id === key);
    if (template) {
      setForm({ open: true, entry: null, opening: false, preset: { template, amount: params.get('amount') ?? '', date: params.get('date') ?? '' } });
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const k of ['template', 'amount', 'date']) next.delete(k);
        return next;
      },
      { replace: true },
    );
  }, [params, setParams, templates.data]);

  const columns: ColumnDef<JournalEntryDto>[] = [
    {
      id: 'number',
      header: 'Journal',
      cell: ({ row }) => (
        <div>
          <CellLink onClick={() => setViewId(row.original.id)}>{row.original.number}</CellLink>
          <div className="text-xs text-ink-subtle">{formatDate(row.original.date)}</div>
        </div>
      ),
    },
    { id: 'memo', header: 'Description', cell: ({ row }) => row.original.memo },
    { id: 'source', header: 'Source', cell: ({ row }) => JOURNAL_SOURCE_LABELS[row.original.source] },
    {
      id: 'total',
      header: 'Amount',
      meta: { align: 'right', headerClassName: 'text-right' },
      cell: ({ row }) =>
        row.original.status === 'held' ? `${row.original.currency} ${Number(row.original.total).toFixed(2)}` : ghs(row.original.total),
    },
    { id: 'status', header: 'Status', cell: ({ row }) => <JournalStatusBadge entry={row.original} /> },
  ];

  const newButtons = (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => setForm({ open: true, entry: null, opening: true })}>
        Opening balances
      </Button>
      <Button onClick={() => setForm({ open: true, entry: null, opening: false })}>
        <Plus aria-hidden /> New journal
      </Button>
    </div>
  );

  return (
    <>
      <PageHeader
        title="Journals"
        description="Every entry in the books. Sales, payments, expenses and stock post here by themselves; add a journal for anything else, such as salaries, statutory payments, rent, loans or capital."
        actions={newButtons}
      />
      <DataTable
        columns={columns}
        result={result}
        state={state}
        getRowId={(e) => e.id}
        onRowClick={(e) => setViewId(e.id)}
        caption="Journal entries"
        searchPlaceholder="Search number, description or reference"
        filters={
          <>
            <FilterSelect
              label="Source"
              value={state.filters.source}
              onChange={(v) => state.setFilter('source', v)}
              options={JOURNAL_SOURCES.map((s) => ({ value: s, label: JOURNAL_SOURCE_LABELS[s] }))}
            />
            <FilterSelect
              label="Status"
              value={state.filters.status}
              onChange={(v) => state.setFilter('status', v)}
              options={JOURNAL_STATUSES.map((s) => ({ value: s, label: JOURNAL_STATUS_LABELS[s] }))}
            />
          </>
        }
        emptyTitle="No journal entries yet"
        emptyDescription="Entries appear as sales are confirmed, payments recorded, expenses approved and stock moves. Start with the opening balances."
      />
      <JournalView
        id={viewId}
        onClose={closeView}
        onEdit={(entry) => setForm({ open: true, entry, opening: entry.source === 'opening_balance' })}
        onOpen={setViewId}
      />
      <JournalFormDialog
        open={form.open}
        entry={form.entry}
        opening={form.opening}
        preset={form.preset}
        onOpenChange={(open) => setForm((f) => ({ ...f, open, ...(open ? {} : { preset: undefined }) }))}
        onSaved={(e) => setViewId(e.id)}
      />
    </>
  );
}

function JournalView({
  id,
  onClose,
  onEdit,
  onOpen,
}: {
  id: string | null;
  onClose: () => void;
  onEdit: (entry: JournalEntryDto) => void;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const pdf = usePdfActions('/ledger/journals');
  const [confirm, setConfirm] = useState<'post' | 'delete' | 'reverse' | null>(null);
  const query = useQuery({
    queryKey: [...qk.ledger, 'journal', id],
    queryFn: ({ signal }) => api.get<JournalEntryDto>(`/ledger/journals/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
  const e = query.data;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.ledger });

  const act = async (fn: () => Promise<JournalEntryDto | undefined>, success: string) => {
    try {
      const out = await run(fn, { success });
      refresh();
      return out;
    } catch {
      // The error dialog already explained the failure.
      return undefined;
    }
  };

  const debit = e?.lines.reduce((s, l) => s.plus(l.debit), toDecimal(0)).toFixed(2) ?? '0';
  const credit = e?.lines.reduce((s, l) => s.plus(l.credit), toDecimal(0)).toFixed(2) ?? '0';
  const foreign = e && e.currency !== 'GHS';

  return (
    <>
      <RecordModal
        open={Boolean(id)}
        onOpenChange={(open) => !open && onClose()}
        title={e ? e.memo : 'Journal entry'}
        reference={e?.number}
        status={e && <JournalStatusBadge entry={e} />}
        subtitle={e && `${formatDate(e.date)} · ${JOURNAL_SOURCE_LABELS[e.source]}`}
        loading={query.isPending && Boolean(id)}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        actions={
          e && (
            <>
              {e.can.edit && (
                <Button variant="secondary" onClick={() => { onClose(); onEdit(e); }}>
                  <Pencil aria-hidden /> Edit
                </Button>
              )}
              {e.can.delete && (
                <Button variant="secondary" onClick={() => setConfirm('delete')}>
                  <Trash2 aria-hidden /> Delete
                </Button>
              )}
              {e.can.post && (
                <Button onClick={() => setConfirm('post')}>
                  <CheckCircle2 aria-hidden /> Post
                </Button>
              )}
              {e.can.reverse && (
                <Button variant="secondary" onClick={() => setConfirm('reverse')}>
                  <Undo2 aria-hidden /> Reverse
                </Button>
              )}
              <Button variant="secondary" onClick={() => void pdf.print(e)} disabled={pdf.isBusy('print', e.id)}>
                <Printer aria-hidden /> Print
              </Button>
              <Button variant="secondary" onClick={() => void pdf.download(e)} disabled={pdf.isBusy('download', e.id)}>
                <Download aria-hidden /> PDF
              </Button>
              {e.sourcePath && (
                <Button variant="secondary" asChild>
                  <Link to={e.sourcePath}>
                    <BookOpenCheck aria-hidden /> Open record
                  </Link>
                </Button>
              )}
            </>
          )
        }
        tabs={
          e
            ? [
                {
                  value: 'lines',
                  label: 'Lines',
                  content: (
                    <div className="space-y-4">
                      {e.status === 'held' && e.heldReason && (
                        <p className="rounded-2xl bg-warning/10 p-3 text-sm text-ink">
                          Held: {JOURNAL_HELD_REASON_LABELS[e.heldReason]}. It is not in the books until this is settled under{' '}
                          <Link to="/accounting/exceptions" className="font-medium text-accent hover:underline">
                            Exceptions
                          </Link>
                          .
                        </p>
                      )}
                      <LedgerTable
                        caption="Journal lines"
                        rows={e.lines}
                        rowKey={(l) => l.id}
                        columns={[
                          {
                            key: 'account',
                            header: 'Account',
                            cell: (l) => (
                              <div>
                                <Link to={`/accounting/general-ledger?account=${l.accountId}`} className="font-medium text-accent hover:underline">
                                  {accountLabel({ code: l.accountCode, name: l.accountName })}
                                </Link>
                                {(l.description || l.clientName || l.supplierName || l.branchName) && (
                                  <div className="text-xs text-ink-subtle">
                                    {[l.description, l.clientName ?? l.supplierName, l.branchName].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                              </div>
                            ),
                          },
                          ...(foreign
                            ? [
                                { key: 'txn', header: e.currency, align: 'right' as const, cell: (l: JournalEntryDto['lines'][number]) => (Number(l.txnDebit) ? l.txnDebit : Number(l.txnCredit) ? `(${l.txnCredit})` : '') },
                              ]
                            : []),
                          { key: 'debit', header: 'Debit', align: 'right', cell: (l) => amountOrBlank(l.debit) },
                          { key: 'credit', header: 'Credit', align: 'right', cell: (l) => amountOrBlank(l.credit) },
                        ]}
                        footer={[[ 'Total', ...(foreign ? [''] : []), ghs(debit), ghs(credit)]]}
                      />
                    </div>
                  ),
                },
                {
                  value: 'files',
                  label: 'Files',
                  content: <AttachmentsPanel ownerType="journal" ownerId={e.id} canManage />,
                },
                {
                  value: 'details',
                  label: 'Details',
                  content: (
                    <DetailList
                      items={[
                        { label: 'Reference', value: e.reference },
                        { label: 'Currency', value: foreign ? `${e.currency} at ${Number(e.exchangeRate)} cedis` : 'GHS' },
                        { label: 'Created by', value: e.createdBy ?? 'The system' },
                        { label: 'Created', value: formatDateTime(e.createdAt) },
                        { label: 'Posted', value: e.postedAt ? formatDateTime(e.postedAt) : null },
                        {
                          label: 'Reverses',
                          value: e.reverses && (
                            <button type="button" className="text-accent hover:underline" onClick={() => onOpen(e.reverses!.id)}>
                              {e.reverses.number}
                            </button>
                          ),
                        },
                        {
                          label: 'Reversed by',
                          value: e.reversedBy && (
                            <button type="button" className="text-accent hover:underline" onClick={() => onOpen(e.reversedBy!.id)}>
                              {e.reversedBy.number}
                            </button>
                          ),
                        },
                      ]}
                    />
                  ),
                },
              ]
            : []
        }
      />
      {e && (
        <>
          <ConfirmDialog
            open={confirm === 'post'}
            onOpenChange={(o) => !o && setConfirm(null)}
            title={`Post ${e.number}?`}
            description={`It goes into the books for ${formatDate(e.date)} and can no longer be changed or deleted. A mistake after this is corrected by reversing it.`}
            confirmLabel="Post"
            onConfirm={async () => {
              setConfirm(null);
              await act(() => api.post<JournalEntryDto>(`/ledger/journals/${e.id}/post`), `${e.number} posted`);
            }}
          />
          <ConfirmDialog
            open={confirm === 'delete'}
            onOpenChange={(o) => !o && setConfirm(null)}
            title={`Delete draft ${e.number}?`}
            description="The draft was never in the books, so nothing else changes."
            confirmLabel="Delete"
            destructive
            onConfirm={async () => {
              setConfirm(null);
              await act(() => api.delete(`/ledger/journals/${e.id}`), `${e.number} deleted`);
              onClose();
            }}
          />
          <ReasonDialog
            open={confirm === 'reverse'}
            onOpenChange={(o) => !o && setConfirm(null)}
            title={`Reverse ${e.number}?`}
            description="A new entry dated today undoes every line of this one. Both stay in the books, linked to each other."
            label="Reason"
            confirmLabel="Reverse"
            onConfirm={async (reason) => {
              setConfirm(null);
              const reversal = await act(
                () => api.post<JournalEntryDto>(`/ledger/journals/${e.id}/reverse`, { date: todayIso(), reason }),
                `${e.number} reversed`,
              );
              if (reversal) onOpen(reversal.id);
            }}
          />
        </>
      )}
    </>
  );
}

type FormOutput = z.output<typeof journalInputSchema>;
const blankLine = () => ({ accountId: '', debit: '', credit: '', description: '', branchId: '', clientId: '', supplierId: '' });

/** A template to start a new journal from, with an amount for each line when one is known. */
export interface TemplatePreset {
  template: JournalTemplateDto;
  amount?: string;
  date?: string;
}

const linesFromTemplate = (template: JournalTemplateDto, amount = '') =>
  template.lines.map((l) => ({
    ...blankLine(),
    accountId: l.accountId,
    description: l.description ?? '',
    // One amount fits only a two-line template; longer ones are typed line by line.
    debit: l.side === 'debit' && template.lines.length === 2 ? amount : '',
    credit: l.side === 'credit' && template.lines.length === 2 ? amount : '',
  }));

function useParties() {
  return useQuery({
    queryKey: [...qk.ledger, 'parties'],
    queryFn: ({ signal }) => api.get<LedgerPartiesDto>('/ledger/parties', undefined, signal),
    staleTime: 5 * 60_000,
  });
}

function JournalFormDialog({
  open,
  onOpenChange,
  entry,
  opening,
  preset,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: JournalEntryDto | null;
  opening: boolean;
  preset?: TemplatePreset;
  onSaved: (entry: JournalEntryDto) => void;
}) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const accounts = useLedgerAccountOptions();
  const branches = useBranchOptions();
  const settings = useLedgerSettings();
  const templates = useJournalTemplates();
  const parties = useParties();
  const keyOf = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.id, a.systemKey])), [accounts.data]);

  const initial = useMemo((): JournalInput => {
    if (entry) {
      return {
        date: entry.date,
        memo: entry.memo,
        reference: entry.reference ?? '',
        openingBalance: entry.source === 'opening_balance',
        lines: entry.lines.map((l) => ({
          accountId: l.accountId,
          debit: Number(l.debit) ? l.debit : '',
          credit: Number(l.credit) ? l.credit : '',
          description: l.description ?? '',
          branchId: l.branchId ?? '',
          clientId: l.clientId ?? '',
          supplierId: l.supplierId ?? '',
        })),
      };
    }
    if (preset) {
      return {
        date: preset.date || todayIso(),
        memo: preset.template.memo,
        reference: '',
        openingBalance: false,
        lines: linesFromTemplate(preset.template, preset.amount),
      };
    }
    return {
      date: opening ? (settings.data?.booksStartDate ?? todayIso()) : todayIso(),
      memo: opening ? 'Opening balances' : '',
      reference: '',
      openingBalance: opening,
      lines: [blankLine(), blankLine()],
    };
  }, [entry, opening, preset, settings.data?.booksStartDate]);

  const form = useForm<JournalInput, unknown, FormOutput>({ resolver: zodForm(journalInputSchema), defaultValues: initial });
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (open) form.reset(initial);
  }, [open, initial, form]);

  const watched = form.watch('lines');
  const totals = watched.reduce(
    (t, l) => ({ debit: t.debit.plus(toDecimal(l.debit || 0)), credit: t.credit.plus(toDecimal(l.credit || 0)) }),
    { debit: toDecimal(0), credit: toDecimal(0) },
  );
  const difference = totals.debit.minus(totals.credit);

  const onSubmit = form.handleSubmit(async (values) => {
    const body = {
      ...values,
      lines: values.lines.map((l) => {
        // Only Receivables lines name a client, and only Payables lines a supplier.
        const key = keyOf.get(l.accountId);
        return {
          ...l,
          branchId: l.branchId || null,
          clientId: key === 'receivables' ? l.clientId || null : null,
          supplierId: key === 'payables' ? l.supplierId || null : null,
        };
      }),
    };
    try {
      const saved = await run(
        () => (entry ? api.put<JournalEntryDto>(`/ledger/journals/${entry.id}`, body) : api.post<JournalEntryDto>('/ledger/journals', body)),
        { success: (e) => `${e.number} saved as a draft` },
      );
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
      onSaved(saved);
    } catch {
      // The error dialog already explained the failure.
    }
  });

  const isOpening = form.watch('openingBalance');
  const linesError = (errors.lines as { message?: string; root?: { message?: string } } | undefined);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      size="xl"
      title={entry ? `Edit ${entry.number}` : isOpening ? 'Opening balances' : 'New journal'}
      description={
        isOpening
          ? `What each account held when the books started (${settings.data?.booksStartDate ?? '…'}). Put any difference on 3090 Opening balance equity.`
          : 'Saved as a draft. It counts in the books only once you post it.'
      }
    >
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            {!entry && !isOpening && (
              <Field label="Start from a template" hint="Fills in the accounts; you type the amounts." className="sm:col-span-2">
                <NativeSelect
                  defaultValue=""
                  onChange={(e) => {
                    const template = templates.data?.find((t) => t.id === e.target.value);
                    if (!template) return;
                    form.setValue('memo', template.memo, { shouldDirty: true });
                    lines.replace(linesFromTemplate(template));
                  }}
                >
                  <option value="">No template</option>
                  {(templates.data ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <Field label="Date" error={errors.date?.message} required>
              <Input type="date" readOnly={isOpening} {...form.register('date')} />
            </Field>
            <Field label="Reference" error={errors.reference?.message} hint="Cheque, receipt or bank reference">
              <Input {...form.register('reference')} />
            </Field>
            <Field label="Description" error={errors.memo?.message} required className="sm:col-span-2">
              <Input {...form.register('memo')} placeholder="e.g. Salaries for March" />
            </Field>
          </FormGrid>
          <div className="mt-5 space-y-2">
            <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_7rem_7rem_2.25rem] gap-2 px-1 text-[11px] font-medium uppercase tracking-[0.09em] text-ink-subtle md:grid">
              <span>Account</span>
              <span>Note, client or supplier</span>
              <span>Branch</span>
              <span className="text-right">Debit</span>
              <span className="text-right">Credit</span>
              <span />
            </div>
            {lines.fields.map((field, i) => {
              const err = errors.lines?.[i];
              return (
                <div key={field.id} className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-muted/50 p-2 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_7rem_7rem_2.25rem] md:bg-transparent md:p-0">
                  <div className="col-span-2 md:col-span-1">
                    <NativeSelect aria-label={`Line ${i + 1} account`} aria-invalid={Boolean(err?.accountId)} {...form.register(`lines.${i}.accountId`)}>
                      <option value="">Choose an account</option>
                      {(accounts.data ?? []).map((a) => (
                        <option key={a.id} value={a.id}>
                          {accountLabel(a)}
                        </option>
                      ))}
                    </NativeSelect>
                    {err?.accountId && <p className="mt-1 text-xs text-danger">{err.accountId.message}</p>}
                  </div>
                  {keyOf.get(watched[i]?.accountId ?? '') === 'receivables' ? (
                    <NativeSelect aria-label={`Line ${i + 1} client`} className="col-span-2 md:col-span-1" {...form.register(`lines.${i}.clientId`)}>
                      <option value="">Which client?</option>
                      {(parties.data?.clients ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : keyOf.get(watched[i]?.accountId ?? '') === 'payables' ? (
                    <NativeSelect aria-label={`Line ${i + 1} supplier`} className="col-span-2 md:col-span-1" {...form.register(`lines.${i}.supplierId`)}>
                      <option value="">Which supplier?</option>
                      {(parties.data?.suppliers ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    <Input aria-label={`Line ${i + 1} note`} className="col-span-2 md:col-span-1" {...form.register(`lines.${i}.description`)} />
                  )}
                  <NativeSelect aria-label={`Line ${i + 1} branch`} className="col-span-2 md:col-span-1" {...form.register(`lines.${i}.branchId`)}>
                    <option value="">No branch</option>
                    {(branches.data ?? []).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </NativeSelect>
                  <Input aria-label={`Line ${i + 1} debit`} inputMode="decimal" className="text-right tabular" placeholder="Debit" {...form.register(`lines.${i}.debit`)} />
                  <Input aria-label={`Line ${i + 1} credit`} inputMode="decimal" className="text-right tabular" placeholder="Credit" {...form.register(`lines.${i}.credit`)} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.fields.length <= 2}
                    onClick={() => lines.remove(i)}
                  >
                    <X aria-hidden />
                  </Button>
                  {(err?.debit || err?.credit) && <p className="col-span-full text-xs text-danger">{err.debit?.message ?? err.credit?.message}</p>}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => lines.append(blankLine())}>
                <Plus aria-hidden /> Add line
              </Button>
              <div className="text-sm tabular" aria-live="polite">
                <span className="text-ink-muted">Debits</span> {ghs(totals.debit.toFixed(2))} · <span className="text-ink-muted">Credits</span>{' '}
                {ghs(totals.credit.toFixed(2))}
                {!difference.isZero() && <span className="ml-2 font-medium text-danger">Out by {ghs(difference.abs().toFixed(2))}</span>}
              </div>
            </div>
            {(linesError?.message || linesError?.root?.message) && (
              <p className="text-sm text-danger">{linesError.message ?? linesError.root?.message}</p>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Save draft</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
