import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, ListTree, ReceiptText } from 'lucide-react';
import {
  type BalanceBreakdownDto,
  type StatementDto,
  type StatementRowDto,
} from '@tsm/shared';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { api, buildQuery, errorMessage, type QueryValue } from '@/lib/api';
import { downloadReportExcel, type ExportRow } from '@/lib/exportExcel';
import { formatDate, formatMoney, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ExportActions } from './ExportActions';
import { BranchFilter, FilterField, Loading, useReportParams } from './LedgerReportPages';
import { useLedgerSettings } from './ledgerData';

// ── Periods ────────────────────────────────────────────────────────────────────

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/** Ready-made periods, worked out from today and the financial year's first month (1-12). */
export function periodPresets(today: string, yearStartMonth: number) {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const mi = m - 1;
  const q = Math.floor(mi / 3) * 3;
  const fyYear = m >= yearStartMonth ? y : y - 1;
  return {
    'this-month': { label: 'This month', from: iso(utc(y, mi, 1)), to: iso(utc(y, mi + 1, 0)) },
    'last-month': { label: 'Last month', from: iso(utc(y, mi - 1, 1)), to: iso(utc(y, mi, 0)) },
    'this-quarter': { label: 'This quarter', from: iso(utc(y, q, 1)), to: iso(utc(y, q + 3, 0)) },
    'this-year': { label: 'This financial year', from: iso(utc(fyYear, yearStartMonth - 1, 1)), to: iso(utc(fyYear + 1, yearStartMonth - 1, 0)) },
    'last-year': { label: 'Last financial year', from: iso(utc(fyYear - 1, yearStartMonth - 1, 1)), to: iso(utc(fyYear, yearStartMonth - 1, 0)) },
  } as const;
}
type PresetKey = keyof ReturnType<typeof periodPresets>;

/** Period filter: a preset, or any dates. Kept in the address so a statement can be bookmarked. */
function usePeriod<E extends string>(defaultPreset: PresetKey, extra: readonly E[]) {
  const settings = useLedgerSettings();
  const [p, set] = useReportParams<'period' | 'from' | 'to' | E>(['period', 'from', 'to', ...extra]);
  const presets = periodPresets(todayIso(), settings.data?.financialYearStartMonth ?? 1);
  const key = (p.period || (p.from && p.to ? 'custom' : defaultPreset)) as PresetKey | 'custom';
  const range = key === 'custom' ? { from: p.from, to: p.to } : presets[key];
  return { p, set, presets, key, from: range.from, to: range.to, ready: Boolean(settings.data && range.from && range.to) };
}

type PeriodState = Pick<ReturnType<typeof usePeriod<never>>, 'presets' | 'key' | 'from' | 'to'> & {
  set: (key: 'period' | 'from' | 'to', value: string) => void;
};

function PeriodFilter({ period }: { period: PeriodState }) {
  const { set, presets, key, from, to } = period;
  const choose = (value: string) => {
    if (value === 'custom') {
      set('from', from);
      set('to', to);
    }
    set('period', value === 'custom' ? 'custom' : value);
  };
  return (
    <>
      <FilterField id="st-period" label="Period">
        <NativeSelect id="st-period" value={key} onChange={(e) => choose(e.target.value)}>
          {Object.entries(presets).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
          <option value="custom">Choose dates</option>
        </NativeSelect>
      </FilterField>
      {key === 'custom' && (
        <>
          <FilterField id="st-from" label="From">
            <Input id="st-from" type="date" value={from} onChange={(e) => set('from', e.target.value)} />
          </FilterField>
          <FilterField id="st-to" label="To">
            <Input id="st-to" type="date" value={to} onChange={(e) => set('to', e.target.value)} />
          </FilterField>
        </>
      )}
    </>
  );
}

function ShowEmpty({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 pb-2 text-sm text-ink-muted">
      <Switch checked={value} onCheckedChange={onChange} aria-label="Show accounts with no amounts" />
      Show empty accounts
    </label>
  );
}

// ── Print, PDF and Excel ───────────────────────────────────────────────────────

function excelRows(s: StatementDto): ExportRow[] {
  const amounts = (r: StatementRowDto) => r.values.map((v) => (v === null ? null : r.kind === 'ratio' ? `${Number(v).toFixed(1)}%` : Number(v)));
  const rows: ExportRow[] = [[s.title], [s.period + (s.branchName ? ` · ${s.branchName}` : '')], [], ['', ...s.columns.map((c) => c.label)]];
  for (const r of s.rows) rows.push(r.kind === 'heading' ? [r.label] : [r.kind === 'detail' ? `    ${r.label}` : r.label, ...amounts(r)]);
  if (s.reconciliation) {
    rows.push([], ['Reconciliation: profit to net cash from operating activities']);
    for (const r of s.reconciliation) rows.push([r.label, ...amounts(r)]);
  }
  rows.push([], ...s.notes.map((n) => [n]));
  return rows;
}

function exportExcel(s: StatementDto, filename: string) {
  void downloadReportExcel(filename, excelRows(s), {
    widths: [48, ...s.columns.map(() => 18)],
    boldRows: (row, i) => i === 0 || i === 3 || row.length === 1,
  });
}

// ── The statement table ────────────────────────────────────────────────────────

/** Accountants' style: brackets for negatives, a dash for zero. */
function amount(value: string | null, kind: StatementRowDto['kind']) {
  if (value === null) return '';
  const n = Number(value);
  if (kind === 'ratio') return `${n.toFixed(1)}%`;
  if (n === 0) return '–';
  const text = formatMoney(Math.abs(n), 'GHS').replace(/^GHS\s?/, '');
  return n < 0 ? `(${text})` : text;
}

function glLink(accountId: string, from: string | null, to: string | null) {
  return `/accounting/general-ledger${buildQuery({ account: accountId, from, to })}`;
}

function StatementTable({ statement, rows, caption }: { statement: StatementDto; rows: StatementRowDto[]; caption: string }) {
  const [breakdown, setBreakdown] = useState<{ account: 'receivables' | 'payables'; asAt: string; accountId: string } | null>(null);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border/70">
            <th scope="col" className="px-3 py-2 text-left text-[11px] font-medium uppercase tracking-[0.09em] text-ink-subtle xl:px-4">
              <span className="sr-only">Line</span>
            </th>
            {statement.columns.map((c) => (
              <th key={c.key} scope="col" className="whitespace-nowrap px-3 py-2 text-right text-[11px] font-medium uppercase tracking-[0.09em] text-ink-subtle xl:px-4">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const heading = r.kind === 'heading';
            const strong = r.kind === 'subtotal' || r.kind === 'total';
            return (
              <tr
                key={r.key}
                className={cn(
                  'border-b border-border/30 last:border-0',
                  r.kind === 'total' && 'border-t border-border bg-surface-muted/60',
                  r.kind === 'subtotal' && 'border-t border-border/70',
                )}
              >
                <th
                  scope="row"
                  colSpan={heading ? statement.columns.length + 1 : 1}
                  className={cn(
                    'px-3 text-left font-normal xl:px-4',
                    heading ? 'pb-1.5 pt-4 text-[13px] font-semibold text-accent' : 'py-2',
                    strong && 'font-semibold text-ink',
                    r.kind === 'detail' && 'pl-8 text-xs text-ink-muted xl:pl-9',
                    (r.kind === 'ratio' || r.kind === 'estimate') && 'text-xs italic text-ink-muted',
                    r.warning && 'text-danger',
                  )}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {r.warning && <AlertTriangle className="size-3.5" aria-label="Needs attention" />}
                    {r.label}
                    {r.breakdown && (
                      <button
                        type="button"
                        onClick={() => setBreakdown({ account: r.breakdown!, asAt: statement.columns[0]!.dateTo!, accountId: r.accountId! })}
                        className="ml-1 inline-flex items-center gap-1 rounded px-1 text-xs text-accent hover:underline print:hidden"
                      >
                        <ListTree className="size-3.5" aria-hidden /> {r.breakdown === 'receivables' ? 'By client' : 'By supplier'}
                      </button>
                    )}
                  </span>
                </th>
                {!heading &&
                  r.values.map((v, i) => {
                    const column = statement.columns[i]!;
                    const text = amount(v, r.kind);
                    const linkable = r.accountId && !column.isChange && v !== null && Number(v) !== 0;
                    return (
                      <td
                        key={column.key}
                        className={cn(
                          'whitespace-nowrap px-3 py-2 text-right tabular xl:px-4',
                          strong && 'font-semibold',
                          r.kind === 'detail' && 'text-xs text-ink-muted',
                          (r.kind === 'ratio' || r.kind === 'estimate') && 'text-xs italic text-ink-muted',
                          column.isChange && 'text-ink-muted',
                        )}
                      >
                        {linkable ? (
                          <Link to={glLink(r.accountId!, column.dateFrom, column.dateTo)} className="hover:text-accent hover:underline" title="Open in the General Ledger">
                            {text}
                          </Link>
                        ) : (
                          text
                        )}
                      </td>
                    );
                  })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {breakdown && <BreakdownDialog {...breakdown} onClose={() => setBreakdown(null)} />}
    </div>
  );
}

function BreakdownDialog({
  account,
  asAt,
  accountId,
  onClose,
}: {
  account: 'receivables' | 'payables';
  asAt: string;
  accountId: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: [...qk.ledger, 'breakdown', account, asAt],
    queryFn: ({ signal }) => api.get<BalanceBreakdownDto>('/ledger/statements/breakdown', { account, asAt }, signal),
  });
  const receivables = account === 'receivables';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{receivables ? 'What each client owes' : 'What is owed to each supplier'}</DialogTitle>
          <DialogDescription>As at {formatDate(asAt)}, from posted entries.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {query.isError ? (
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          ) : !query.data ? (
            <Loading />
          ) : query.data.rows.length === 0 ? (
            <p className="text-sm text-ink-muted">Nothing is outstanding.</p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">{receivables ? 'Balances by client' : 'Balances by supplier'}</caption>
              <tbody>
                {query.data.rows.map((r) => (
                  <tr key={r.id ?? 'none'} className="border-b border-border/40">
                    <th scope="row" className="py-2 text-left font-normal">
                      {r.id ? (
                        <Link
                          className="text-accent hover:underline"
                          onClick={onClose}
                          to={`/accounting/general-ledger${buildQuery({ account: accountId, to: asAt, [receivables ? 'client' : 'supplier']: r.id })}`}
                        >
                          {r.name}
                        </Link>
                      ) : (
                        <span className="text-ink-muted">{r.name}</span>
                      )}
                    </th>
                    <td className="py-2 text-right tabular">{amount(r.amount, 'line')}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className="py-2 text-left">
                    Total
                  </th>
                  <td className="py-2 text-right tabular">{amount(query.data.total, 'total')}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function Checks({ statement }: { statement: StatementDto }) {
  if (!statement.checks.length) return null;
  return (
    <ul className="mb-3 flex flex-col gap-1" aria-label="Checks">
      {statement.checks.map((c) => (
        <li key={c.label} className={cn('inline-flex items-center gap-1.5 text-sm', c.ok ? 'text-success' : 'text-danger')} role="status">
          {c.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
          {c.ok ? `${c.label}: ${c.detail}` : c.detail}
        </li>
      ))}
    </ul>
  );
}

function StatementBody({ query, emptyText }: { query: ReturnType<typeof useStatement>; emptyText: string }) {
  const s = query.data;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!s) return <Loading />;
  const hasAmounts = s.rows.some((r) => r.kind !== 'heading' && r.values.some((v) => v !== null && Number(v) !== 0));
  if (!hasAmounts) return <EmptyState title="Nothing posted" description={emptyText} />;
  return <StatementTable statement={s} rows={s.rows} caption={`${s.title}, ${s.period}`} />;
}

function Notes({ statement }: { statement: StatementDto | undefined }) {
  if (!statement?.notes.length) return null;
  return (
    <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-ink-subtle">
      {statement.notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

function useStatement(path: string, params: Record<string, QueryValue>, enabled: boolean) {
  return useQuery({
    queryKey: [...qk.ledger, 'statement', path, params],
    queryFn: ({ signal }) => api.get<StatementDto>(`/ledger/statements/${path}`, params, signal),
    enabled,
  });
}

// ── Pages ──────────────────────────────────────────────────────────────────────

export function IncomeStatementPage() {
  const period = usePeriod('this-year', ['branch', 'compare', 'view', 'empty'] as const);
  const { p, set } = period;
  const monthly = p.view === 'monthly';
  const params = {
    dateFrom: period.from,
    dateTo: period.to,
    branchId: p.branch || undefined,
    compare: p.compare || 'previous',
    monthly: monthly ? 'true' : undefined,
    showEmpty: p.empty === '1' ? 'true' : undefined,
  };
  const query = useStatement('income-statement', params, period.ready);
  const s = query.data;
  const estimate = s?.taxEstimate;

  return (
    <>
      <PageHeader
        title="Income Statement"
        description="Revenue, costs and profit for a period, from posted entries. Click an amount to see the entries behind it."
        actions={
          s && (
            <ExportActions
              pdfPath={`/ledger/statements/income-statement/pdf${buildQuery(params)}`}
              filename={`income-statement-${period.from}-${period.to}`}
              onExcel={() => exportExcel(s, `income-statement-${period.from}-${period.to}`)}
            />
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <PeriodFilter period={period} />
        <FilterField id="is-view" label="Show">
          <NativeSelect id="is-view" value={monthly ? 'monthly' : 'period'} onChange={(e) => set('view', e.target.value === 'monthly' ? 'monthly' : '')}>
            <option value="period">One column</option>
            <option value="monthly">Month by month</option>
          </NativeSelect>
        </FilterField>
        {!monthly && (
          <FilterField id="is-compare" label="Compare with">
            <NativeSelect id="is-compare" value={p.compare || 'previous'} onChange={(e) => set('compare', e.target.value)}>
              <option value="previous">The period before</option>
              <option value="last_year">The same period last year</option>
              <option value="none">Nothing</option>
            </NativeSelect>
          </FilterField>
        )}
        <BranchFilter value={p.branch} onChange={(v) => set('branch', v)} />
        <ShowEmpty value={p.empty === '1'} onChange={(v) => set('empty', v ? '1' : '')} />
      </div>
      {estimate && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm print:hidden">
          <span>
            No corporate tax is posted for this period. At {Number(estimate.rate).toFixed(0)}% it would be about{' '}
            <strong className="tabular">{formatMoney(estimate.amount, 'GHS')}</strong>.
          </span>
          <Button asChild variant="secondary" size="sm">
            <Link to={`/accounting/journals${buildQuery({ template: 'tax_provision', amount: estimate.amount, date: estimate.dateTo })}`}>
              <ReceiptText aria-hidden /> Post the tax provision
            </Link>
          </Button>
        </div>
      )}
      <Card className="overflow-hidden">
        <StatementBody query={query} emptyText="Revenue and costs appear once entries are posted for this period." />
      </Card>
      <Notes statement={s} />
    </>
  );
}

export function FinancialPositionPage() {
  const [p, set] = useReportParams(['asAt', 'compare', 'empty'] as const);
  const asAt = p.asAt || todayIso();
  const params = { asAt, compare: p.compare || 'year_end', showEmpty: p.empty === '1' ? 'true' : undefined };
  const query = useStatement('financial-position', params, true);
  const s = query.data;
  return (
    <>
      <PageHeader
        title="Financial Position"
        description="What the company owns, what it owes and the owners' equity on a date. Click an amount to see the entries behind it."
        actions={
          s && (
            <ExportActions
              pdfPath={`/ledger/statements/financial-position/pdf${buildQuery(params)}`}
              filename={`financial-position-${asAt}`}
              onExcel={() => exportExcel(s, `financial-position-${asAt}`)}
            />
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <FilterField id="fp-asat" label="As at">
          <Input id="fp-asat" type="date" value={asAt} onChange={(e) => set('asAt', e.target.value)} />
        </FilterField>
        <FilterField id="fp-compare" label="Compare with">
          <NativeSelect id="fp-compare" value={p.compare || 'year_end'} onChange={(e) => set('compare', e.target.value)}>
            <option value="year_end">The last financial year end</option>
            <option value="none">Nothing</option>
          </NativeSelect>
        </FilterField>
        <ShowEmpty value={p.empty === '1'} onChange={(v) => set('empty', v ? '1' : '')} />
      </div>
      {s && <Checks statement={s} />}
      <Card className="overflow-hidden">
        <StatementBody query={query} emptyText="Balances appear once the opening balances and other entries are posted." />
      </Card>
      <Notes statement={s} />
    </>
  );
}

export function CashFlowsPage() {
  const period = usePeriod('this-year', ['compare'] as const);
  const { p, set } = period;
  const params = { dateFrom: period.from, dateTo: period.to, compare: p.compare || 'none' };
  const query = useStatement('cash-flows', params, period.ready);
  const s = query.data;
  return (
    <>
      <PageHeader
        title="Cash Flows"
        description="Money received and paid in a period, by operating, investing and financing activities. Click an amount to see the entries behind it."
        actions={
          s && (
            <ExportActions
              pdfPath={`/ledger/statements/cash-flows/pdf${buildQuery(params)}`}
              filename={`cash-flows-${period.from}-${period.to}`}
              onExcel={() => exportExcel(s, `cash-flows-${period.from}-${period.to}`)}
            />
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <PeriodFilter period={period} />
        <FilterField id="cf-compare" label="Compare with">
          <NativeSelect id="cf-compare" value={p.compare || 'none'} onChange={(e) => set('compare', e.target.value)}>
            <option value="none">Nothing</option>
            <option value="previous">The period before</option>
            <option value="last_year">The same period last year</option>
          </NativeSelect>
        </FilterField>
      </div>
      {s && <Checks statement={s} />}
      <Card className="overflow-hidden">
        <StatementBody query={query} emptyText="Cash movements appear once payments, receipts and journals touch a bank or cash account." />
      </Card>
      {s?.reconciliation && s.rows.some((r) => r.kind !== 'heading' && r.values.some((v) => v !== null && Number(v) !== 0)) && (
        <details className="mt-4 rounded-lg border border-border bg-surface">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink">Check: profit to net cash from operating activities</summary>
          <div className="border-t border-border/60">
            <StatementTable statement={s} rows={s.reconciliation} caption="Reconciliation of profit to net cash from operating activities" />
          </div>
        </details>
      )}
      <Notes statement={s} />
    </>
  );
}
