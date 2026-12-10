import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CheckCircle2, Coins, Download, FileUp, Link2, Link2Off, RotateCcw, Sparkles, Upload } from 'lucide-react';
import {
  BANK_DATE_FORMAT_LABELS,
  BANK_DATE_FORMATS,
  toDecimal,
  type BankAccountSummaryDto,
  type BankLayout,
  type BankReconciliationPreviewDto,
  type BankWorkspaceDto,
} from '@tsm/shared';
import { FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { reportFailure, useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api, downloadFile, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { useBranchOptions } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { applyLayout, findHeaderRow, guessLayout, parseCsv, type Cell } from './bankImport';
import { FilterField, Loading, useReportParams } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { accountLabel, ghs, useLedgerAccountOptions } from './ledgerData';

const signed = (v: string) => ghs(v, { brackets: true });

export default function BankPage() {
  const [p, set] = useReportParams(['account', 'matched'] as const);
  const accounts = useQuery({
    queryKey: [...qk.ledger, 'bank', 'accounts'],
    queryFn: ({ signal }) => api.get<BankAccountSummaryDto[]>('/ledger/bank/accounts', undefined, signal),
  });
  const accountId = p.account || accounts.data?.[0]?.accountId || '';

  return (
    <>
      <PageHeader
        title="Bank Reconciliation"
        description="Import the bank’s statement, match it to the books, post what only the bank knew about, and confirm the books agree with the bank at a date."
      />
      {accounts.isError ? (
        <ErrorState message={errorMessage(accounts.error)} onRetry={() => void accounts.refetch()} />
      ) : !accounts.data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {accounts.data.map((a) => (
              <button
                key={a.accountId}
                type="button"
                onClick={() => set('account', a.accountId)}
                className={cn(
                  'rounded-2xl border p-4 text-left transition-colors hover:border-accent',
                  a.accountId === accountId ? 'border-accent bg-accent/5' : 'border-border bg-surface',
                )}
                aria-pressed={a.accountId === accountId}
              >
                <div className="text-sm font-medium">{accountLabel(a)}</div>
                <div className="mt-1 text-lg font-semibold tabular">{signed(a.bookBalance)}</div>
                <div className="mt-1 text-xs text-ink-subtle">
                  {a.lastReconciledDate ? `Reconciled to ${formatDate(a.lastReconciledDate)}` : 'Never reconciled'}
                  {a.unmatchedStatementLines ? ` · ${a.unmatchedStatementLines} statement lines to match` : ''}
                </div>
              </button>
            ))}
          </div>
          {accountId && <Workspace accountId={accountId} showMatched={p.matched === '1'} setShowMatched={(v) => set('matched', v ? '1' : '')} />}
        </>
      )}
    </>
  );
}

function Workspace({ accountId, showMatched, setShowMatched }: { accountId: string; showMatched: boolean; setShowMatched: (v: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const query = useQuery({
    queryKey: [...qk.ledger, 'bank', 'workspace', accountId, showMatched],
    queryFn: ({ signal }) => api.get<BankWorkspaceDto>(`/ledger/bank/${accountId}/workspace`, { showMatched: showMatched ? 'true' : undefined }, signal),
  });
  const w = query.data;
  const [pickS, setPickS] = useState<Set<string>>(new Set());
  const [pickB, setPickB] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [counting, setCounting] = useState(false);
  const [posting, setPosting] = useState<BankWorkspaceDto['statementLines'][number] | null>(null);
  useEffect(() => {
    setPickS(new Set());
    setPickB(new Set());
  }, [accountId, w]);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.ledger });
  const act = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await run(fn, { success });
      refresh();
    } catch {
      // The error dialog already explained the failure.
    }
  };

  const sumS = (w?.statementLines ?? []).filter((l) => pickS.has(l.id)).reduce((s, l) => s.plus(l.amount), toDecimal(0));
  const sumB = (w?.bookLines ?? []).filter((l) => pickB.has(l.id)).reduce((s, l) => s.plus(l.amount), toDecimal(0));
  const firstStatement = w?.statementLines.length ? w.statementLines.map((l) => l.date).sort()[0] : w?.account.lastStatementDate;
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const byId = useMemo(() => new Map((w?.statementLines ?? []).map((l) => [l.id, l])), [w]);
  const bookById = useMemo(() => new Map((w?.bookLines ?? []).map((l) => [l.id, l])), [w]);

  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!w) return <Loading />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setImporting(true)}>
          <Upload aria-hidden /> Import statement
        </Button>
        <Button variant="secondary" onClick={() => setCounting(true)}>
          <Coins aria-hidden /> Count cash
        </Button>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <Checkbox checked={showMatched} onCheckedChange={(v) => setShowMatched(v === true)} />
          Show matched lines
        </label>
      </div>

      {w.suggestions.length > 0 && (
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <Sparkles className="size-5 text-accent" aria-hidden />
          <div className="flex-1 text-sm">
            <span className="font-medium">{w.suggestions.length} likely matches</span>{' '}
            <span className="text-ink-muted">(same amount within three days). Check them below, ticked in pairs, or accept them all.</span>
          </div>
          <Button variant="secondary" onClick={() => {
            const s = new Set(w.suggestions.map((x) => x.statementLineId));
            const b = new Set(w.suggestions.map((x) => x.journalLineId));
            setPickS(s);
            setPickB(b);
          }}>
            Tick them
          </Button>
          <Button
            onClick={() =>
              void act(
                () => api.post('/ledger/bank/accept', { accountId, pairs: w.suggestions.map((s) => ({ statementLineId: s.statementLineId, journalLineId: s.journalLineId })) }),
                `${w.suggestions.length} matches accepted`,
              )
            }
          >
            Accept all
          </Button>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-semibold">On the statement</h2>
            <span className="text-xs text-ink-subtle">{w.statementLines.filter((l) => !l.matchId).length} not matched</span>
          </div>
          {w.statementLines.length === 0 ? (
            <EmptyState title="No statement lines" description="Import the bank’s statement to start." icon={<FileUp aria-hidden />} />
          ) : (
            <LedgerTable
              caption="Statement lines"
              rows={w.statementLines}
              rowKey={(l) => l.id}
              rowClassName={(l) => (l.matchId ? 'opacity-60' : undefined)}
              columns={[
                {
                  key: 'pick',
                  header: '',
                  cell: (l) =>
                    l.matchId ? null : (
                      <Checkbox aria-label={`Choose ${l.description}`} checked={pickS.has(l.id)} onCheckedChange={() => setPickS((s) => toggle(s, l.id))} />
                    ),
                },
                { key: 'date', header: 'Date', cell: (l) => formatDate(l.date) },
                {
                  key: 'desc',
                  header: 'Description',
                  cell: (l) => (
                    <div>
                      <div>{l.description}</div>
                      {l.reference && <div className="text-xs text-ink-subtle">{l.reference}</div>}
                    </div>
                  ),
                },
                { key: 'amount', header: 'Amount', align: 'right', cell: (l) => signed(l.amount) },
                {
                  key: 'act',
                  header: '',
                  align: 'right',
                  cell: (l) =>
                    l.matchId ? (
                      !l.locked && (
                        <Button variant="ghost" size="sm" onClick={() => void act(() => api.delete(`/ledger/bank/matches/${l.matchId}`), 'Unmatched')}>
                          <Link2Off aria-hidden /> Unmatch
                        </Button>
                      )
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => setPosting(l)}>
                        Post
                      </Button>
                    ),
                },
              ]}
            />
          )}
        </Card>
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-semibold">In the books</h2>
            <span className="text-xs text-ink-subtle">{w.bookLines.filter((l) => !l.matchId).length} not matched</span>
          </div>
          {w.bookLines.length === 0 ? (
            <EmptyState title="Nothing to match" description="Every posted line on this account is matched." />
          ) : (
            <LedgerTable
              caption="Book lines"
              rows={w.bookLines}
              rowKey={(l) => l.id}
              rowClassName={(l) => (l.matchId ? 'opacity-60' : undefined)}
              columns={[
                {
                  key: 'pick',
                  header: '',
                  cell: (l) =>
                    l.matchId ? null : <Checkbox aria-label={`Choose ${l.number}`} checked={pickB.has(l.id)} onCheckedChange={() => setPickB((s) => toggle(s, l.id))} />,
                },
                { key: 'date', header: 'Date', cell: (l) => formatDate(l.date) },
                {
                  key: 'memo',
                  header: 'Entry',
                  cell: (l) => (
                    <div>
                      <Link to={`/accounting/journals?open=${l.entryId}`} className="text-accent hover:underline">
                        {l.number}
                      </Link>
                      <div className="text-xs text-ink-subtle">{l.memo}</div>
                    </div>
                  ),
                },
                { key: 'amount', header: 'Amount', align: 'right', cell: (l) => signed(l.amount) },
                {
                  key: 'act',
                  header: '',
                  align: 'right',
                  cell: (l) =>
                    l.matchId && !l.locked ? (
                      <Button variant="ghost" size="sm" onClick={() => void act(() => api.delete(`/ledger/bank/matches/${l.matchId}`), 'Unmatched')}>
                        <Link2Off aria-hidden /> Unmatch
                      </Button>
                    ) : null,
                },
              ]}
            />
          )}
        </Card>
      </div>

      {(pickS.size > 0 || pickB.size > 0) && (
        <Card className="sticky bottom-4 z-10 flex flex-wrap items-center gap-4 p-4 shadow-lg">
          <span className="text-sm">
            Statement: <strong className="tabular">{signed(sumS.toFixed(2))}</strong> ({pickS.size})
          </span>
          <span className="text-sm">
            Books: <strong className="tabular">{signed(sumB.toFixed(2))}</strong> ({pickB.size})
          </span>
          {!sumS.eq(sumB) && pickS.size > 0 && pickB.size > 0 && (
            <Badge tone="warning">Differ by {ghs(sumS.minus(sumB).abs().toFixed(2))}</Badge>
          )}
          <div className="ml-auto flex gap-2">
            {pickS.size === 0 && pickB.size > 0 && firstStatement && [...pickB].every((id) => (bookById.get(id)?.date ?? '9') < firstStatement) && (
              <Button
                variant="secondary"
                onClick={() => void act(() => api.post('/ledger/bank/clear', { accountId, journalLineIds: [...pickB] }), 'Marked as cleared before the statements')}
              >
                Cleared before the statements
              </Button>
            )}
            <Button
              disabled={!pickS.size || !pickB.size || !sumS.eq(sumB)}
              onClick={() => void act(() => api.post('/ledger/bank/match', { accountId, statementLineIds: [...pickS], journalLineIds: [...pickB] }), 'Matched')}
            >
              <Link2 aria-hidden /> Match
            </Button>
          </div>
        </Card>
      )}

      <Reconcile accountId={accountId} workspace={w} onDone={refresh} />

      <ImportDialog open={importing} onClose={() => setImporting(false)} accountId={accountId} saved={w.layout} onDone={refresh} />
      <CashCountDialog open={counting} onClose={() => setCounting(false)} account={w.account} onDone={refresh} />
      <PostLineDialog line={posting && byId.get(posting.id) ? posting : null} onClose={() => setPosting(null)} onDone={refresh} />
    </div>
  );
}

function Reconcile({ accountId, workspace, onDone }: { accountId: string; workspace: BankWorkspaceDto; onDone: () => void }) {
  const { run } = useOperation();
  const [date, setDate] = useState(workspace.account.lastStatementDate ?? todayIso());
  const [balance, setBalance] = useState('');
  const [reopen, setReopen] = useState<string | null>(null);
  useEffect(() => {
    setDate(workspace.account.lastStatementDate ?? todayIso());
    setBalance('');
  }, [accountId, workspace.account.lastStatementDate]);
  const preview = useQuery({
    queryKey: [...qk.ledger, 'bank', 'reconciliation', accountId, date, balance],
    queryFn: ({ signal }) =>
      api.get<BankReconciliationPreviewDto>(`/ledger/bank/${accountId}/reconciliation`, { date, statementBalance: balance.trim() || undefined }, signal),
    enabled: Boolean(date),
  });
  const r = preview.data;
  useEffect(() => {
    if (r?.statementBalance && !balance) setBalance(r.statementBalance);
  }, [r?.statementBalance, balance]);
  const agrees = r?.difference !== null && r?.difference !== undefined && Number(r.difference) === 0;

  return (
    <Card className="p-5">
      <h2 className="mb-1 text-base font-semibold">Reconcile</h2>
      <p className="mb-4 text-sm text-ink-muted">Enter the closing balance on the bank statement for a date. The books agree with the bank when the difference is nil.</p>
      <div className="flex flex-wrap items-end gap-3">
        <FilterField id="rec-date" label="As at">
          <Input id="rec-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </FilterField>
        <FilterField id="rec-balance" label="Statement balance">
          <Input id="rec-balance" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} className="w-44 text-right" />
        </FilterField>
      </div>
      {r && (
        <div className="mt-4 max-w-xl space-y-1 text-sm tabular">
          <Row label="Balance per bank statement" value={r.statementBalance ? signed(r.statementBalance) : '—'} />
          <Row label={`Less: in the bank, not yet in the books (${r.uncleared.length})`} value={signed(toDecimal(r.unclearedTotal).neg().toFixed(2))} />
          <Row label={`Add: in the books, not yet through the bank (${r.unpresented.length})`} value={signed(r.unpresentedTotal)} />
          <Row label="Balance per books, worked out" value={r.adjustedBalance ? signed(r.adjustedBalance) : '—'} strong />
          <Row label="General Ledger balance" value={signed(r.bookBalance)} />
          <Row
            label="Difference"
            value={
              r.difference === null ? (
                '—'
              ) : agrees ? (
                <span className="inline-flex items-center gap-1 text-success">
                  <CheckCircle2 className="size-4" aria-hidden /> Nil
                </span>
              ) : (
                <span className="text-danger">{signed(r.difference)}</span>
              )
            }
            strong
          />
          <div className="pt-3">
            {r.done ? (
              <Badge tone="success" dot>
                Reconciled {formatDateTime(r.done.doneAt)}
              </Badge>
            ) : (
              <Button
                disabled={!agrees}
                onClick={async () => {
                  try {
                    await run(() => api.post('/ledger/bank/reconcile', { accountId, date, statementBalance: r.statementBalance }), { success: `Reconciled at ${formatDate(date)}` });
                    onDone();
                  } catch {
                    // The error dialog already explained the failure.
                  }
                }}
              >
                <CheckCircle2 aria-hidden /> Mark as reconciled
              </Button>
            )}
          </div>
        </div>
      )}
      {workspace.reconciliations.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-semibold">Earlier reconciliations</h3>
          <LedgerTable
            caption="Reconciliations"
            rows={workspace.reconciliations}
            rowKey={(x) => x.id}
            columns={[
              { key: 'date', header: 'As at', cell: (x) => formatDate(x.date) },
              { key: 'balance', header: 'Statement', align: 'right', cell: (x) => signed(x.statementBalance) },
              { key: 'books', header: 'Books', align: 'right', cell: (x) => signed(x.bookBalance) },
              {
                key: 'by',
                header: 'Done',
                cell: (x) => (
                  <div>
                    <div>{[x.doneBy, formatDateTime(x.doneAt)].filter(Boolean).join(', ')}</div>
                    {x.reopenedAt && <div className="text-xs text-warning">Reopened: {x.reopenReason}</div>}
                  </div>
                ),
              },
              {
                key: 'act',
                header: '',
                align: 'right',
                cell: (x) => (
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void downloadFile(`/ledger/bank/reconciliations/${x.id}/pdf`, `Bank-reconciliation-${x.date}.pdf`).catch((e) => reportFailure(errorMessage(e)))}
                    >
                      <Download aria-hidden /> PDF
                    </Button>
                    {!x.reopenedAt && (
                      <Button variant="ghost" size="sm" onClick={() => setReopen(x.id)}>
                        <RotateCcw aria-hidden /> Reopen
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}
      <ReasonDialog
        open={Boolean(reopen)}
        onOpenChange={(o) => !o && setReopen(null)}
        title="Reopen this reconciliation?"
        description="Its matches can then be changed. It stays in the history, marked as reopened."
        label="Why reopen it?"
        confirmLabel="Reopen"
        onConfirm={async (reason) => {
          try {
            await run(() => api.post(`/ledger/bank/reconciliations/${reopen}/reopen`, { reason }), { success: 'Reconciliation reopened' });
            onDone();
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </Card>
  );
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-4 border-b border-border/60 py-1.5', strong && 'font-semibold')}>
      <span className={strong ? undefined : 'text-ink-muted'}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

const MAX_BYTES = 5 * 1024 * 1024;

function ImportDialog({ open, onClose, accountId, saved, onDone }: { open: boolean; onClose: () => void; accountId: string; saved: BankLayout | null; onDone: () => void }) {
  const { run } = useOperation();
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [body, setBody] = useState<Cell[][]>([]);
  const [layout, setLayout] = useState<BankLayout | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setFileName('');
    setHeaders([]);
    setBody([]);
    setLayout(null);
    setProblem(null);
  }, [open]);

  const read = async (file: File) => {
    setProblem(null);
    if (file.size > MAX_BYTES) return setProblem('The file is larger than 5 MB.');
    try {
      let rows: Cell[][];
      if (/\.csv$/i.test(file.name) || file.type === 'text/csv') rows = parseCsv(await file.text());
      else if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        rows = (await readSheet(file)) as Cell[][];
      } else return setProblem('Choose the statement as a CSV or Excel (.xlsx) file. Most banks offer one of these under “Export” or “Download”.');
      const h = findHeaderRow(rows);
      const head = (rows[h] ?? []).map((c, i) => (c === null || String(c).trim() === '' ? `Column ${i + 1}` : String(c).trim()));
      const rest = rows.slice(h + 1);
      if (!rest.length) return setProblem('No lines were found under the heading row.');
      setFileName(file.name);
      setHeaders(head);
      setBody(rest);
      // The remembered layout, when this bank's file has the same columns.
      const fits = saved && [saved.date, saved.description].every((c) => head.includes(c));
      setLayout(fits ? saved : guessLayout(head));
    } catch {
      setProblem('This file couldn’t be read. Save it again from the bank as CSV or Excel and retry.');
    }
  };

  const result = useMemo(() => (layout && headers.length ? applyLayout(headers, body, layout) : null), [layout, headers, body]);
  const setL = (patch: Partial<BankLayout>) => setLayout((l) => (l ? { ...l, ...patch } : l));
  const pick = (label: string, key: 'date' | 'description' | 'reference' | 'amount' | 'moneyIn' | 'moneyOut' | 'balance', optional = false) => (
    <Field label={label}>
      <NativeSelect value={layout?.[key] ?? ''} onChange={(e) => setL({ [key]: e.target.value || null })}>
        <option value="">{optional ? 'None' : 'Choose a column'}</option>
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );

  const submit = async () => {
    if (!layout || !result?.rows.length) return;
    try {
      const out = await run(() => api.post<{ imported: number; skipped: number }>('/ledger/bank/import', { accountId, fileName, layout, rows: result.rows }), {
        success: 'Statement imported',
      });
      if (out && out.skipped) reportFailure(`${out.imported} lines imported. ${out.skipped} were already imported before and were skipped.`);
      onDone();
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };

  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={Boolean(fileName)} size="xl" title="Import a bank statement">
      <DialogBody>
        <div className="space-y-4">
          <Field label="Statement file" hint="CSV or Excel, as downloaded from the bank. Importing the same statement twice is safe: lines already in are skipped.">
            <Input type="file" accept=".csv,.xlsx,text/csv" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
          </Field>
          {problem && <p className="rounded-2xl bg-danger/10 p-3 text-sm text-danger">{problem}</p>}
          {layout && (
            <>
              <FormGrid>
                {pick('Date', 'date')}
                <Field label="Dates are written">
                  <NativeSelect value={layout.dateFormat} onChange={(e) => setL({ dateFormat: e.target.value as BankLayout['dateFormat'] })}>
                    {BANK_DATE_FORMATS.map((f) => (
                      <option key={f} value={f}>
                        {BANK_DATE_FORMAT_LABELS[f]}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                {pick('Description', 'description')}
                {pick('Reference', 'reference', true)}
                <Field label="Amounts are in">
                  <NativeSelect value={layout.amountMode} onChange={(e) => setL({ amountMode: e.target.value as 'single' | 'split' })}>
                    <option value="split">Two columns: money in and money out</option>
                    <option value="single">One column, money out negative</option>
                  </NativeSelect>
                </Field>
                {layout.amountMode === 'split' ? (
                  <>
                    {pick('Money in (credit)', 'moneyIn')}
                    {pick('Money out (debit)', 'moneyOut')}
                  </>
                ) : (
                  <>
                    {pick('Amount', 'amount')}
                    <label className="flex items-center gap-2 self-end pb-2 text-sm">
                      <Checkbox checked={layout.invert} onCheckedChange={(v) => setL({ invert: v === true })} />
                      Money out is shown as positive
                    </label>
                  </>
                )}
                {pick('Running balance', 'balance', true)}
              </FormGrid>
              {result && (
                <div>
                  <p className="mb-2 text-sm">
                    <strong>{result.rows.length}</strong> lines read
                    {result.skipped ? `; ${result.skipped} rows skipped (no date or no amount, such as opening and closing balance lines)` : ''}. The first ten:
                  </p>
                  <LedgerTable
                    caption="Preview"
                    rows={result.rows.slice(0, 10)}
                    rowKey={(_, i) => String(i)}
                    columns={[
                      { key: 'date', header: 'Date', cell: (r) => formatDate(r.date) },
                      { key: 'desc', header: 'Description', cell: (r) => r.description },
                      { key: 'ref', header: 'Reference', cell: (r) => r.reference ?? '' },
                      { key: 'amount', header: 'Amount', align: 'right', cell: (r) => signed(r.amount) },
                      { key: 'bal', header: 'Balance', align: 'right', cell: (r) => (r.balance ? signed(r.balance) : '') },
                    ]}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()} disabled={!result?.rows.length}>
          Import {result?.rows.length ?? 0} lines
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

function PostLineDialog({ line, onClose, onDone }: { line: BankWorkspaceDto['statementLines'][number] | null; onClose: () => void; onDone: () => void }) {
  const { run } = useOperation();
  const accounts = useLedgerAccountOptions();
  const branches = useBranchOptions();
  const [accountId, setAccountId] = useState('');
  const [memo, setMemo] = useState('');
  const [branchId, setBranchId] = useState('');
  useEffect(() => {
    if (!line) return;
    setMemo(line.description);
    setBranchId('');
    // Money out with no entry is usually a bank charge.
    const charges = accounts.data?.find((a) => a.systemKey === 'bank_charges');
    setAccountId(Number(line.amount) < 0 && charges ? charges.id : '');
  }, [line, accounts.data]);
  const submit = async () => {
    if (!line) return;
    try {
      await run(() => api.post('/ledger/bank/post', { statementLineId: line.id, accountId, memo, branchId: branchId || null }), { success: 'Posted and matched' });
      onDone();
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };
  return (
    <FormDialog open={Boolean(line)} onOpenChange={(o) => !o && onClose()} isDirty={false} size="md" title="Post this line to the books">
      <DialogBody>
        {line && (
          <div className="space-y-4">
            <p className="text-sm">
              {formatDate(line.date)} · {line.description} · <strong className="tabular">{signed(line.amount)}</strong>
            </p>
            <FormGrid>
              <Field label={Number(line.amount) < 0 ? 'What was it for?' : 'Where did it come from?'} className="sm:col-span-2" required>
                <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Choose an account</option>
                  {(accounts.data ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Description" className="sm:col-span-2" required>
                <Input value={memo} onChange={(e) => setMemo(e.target.value)} />
              </Field>
              <Field label="Branch">
                <NativeSelect value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  <option value="">Whole company</option>
                  {(branches.data ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </FormGrid>
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()} disabled={!accountId || !memo.trim()}>
          Post and match
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

function CashCountDialog({ open, onClose, account, onDone }: { open: boolean; onClose: () => void; account: BankAccountSummaryDto; onDone: () => void }) {
  const { run } = useOperation();
  const [date, setDate] = useState(todayIso());
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) {
      setDate(todayIso());
      setCounted('');
      setReason('');
    }
  }, [open]);
  const diff = counted ? toDecimal(counted || 0).minus(account.bookBalance) : null;
  const submit = async () => {
    try {
      await run(() => api.post('/ledger/bank/cash-count', { accountId: account.accountId, date, counted, reason }), { success: 'Cash count recorded' });
      onDone();
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={Boolean(counted)} size="md" title={`Count ${account.name}`}>
      <DialogBody>
        <p className="mb-4 text-sm text-ink-muted">
          For cash with no bank statement. Count it, enter the total, and any difference from the books is posted to Cash differences. The count is
          recorded as a reconciliation.
        </p>
        <FormGrid>
          <Field label="Counted on" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Cash counted (GHS)" required>
            <Input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} />
          </Field>
          <Field label="Note" hint="Who counted it, and why any difference." className="sm:col-span-2" required>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </FormGrid>
        {diff && (
          <p className="mt-3 text-sm">
            Books today: {signed(account.bookBalance)}.{' '}
            {diff.isZero() ? 'The count agrees.' : <strong>{diff.gt(0) ? 'Over' : 'Short'} by {ghs(diff.abs().toFixed(2))}</strong>}
            {date !== todayIso() && ' (the difference is worked out against the books on the count date)'}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()} disabled={!counted || !reason.trim()}>
          Record count
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}
