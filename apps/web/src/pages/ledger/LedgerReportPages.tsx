import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  JOURNAL_SOURCE_LABELS,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
  type GeneralLedgerDto,
  type TrialBalanceDto,
} from '@tsm/shared';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, buildQuery, errorMessage } from '@/lib/api';
import { downloadReportExcel } from '@/lib/exportExcel';
import { formatDate, todayIso } from '@/lib/format';
import { useBranchOptions } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { ExportActions } from './ExportActions';
import { LedgerTable } from './LedgerTable';
import { accountLabel, amountOrBlank, ghs, useLedgerAccountOptions } from './ledgerData';

/** Filters kept in the address, so a report can be bookmarked or sent to someone. */
export function useReportParams<K extends string>(keys: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((k) => [k, params.get(k) ?? ''])) as Record<K, string>;
  const set = (key: K, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  return [values, set] as const;
}

export function FilterField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-[150px] flex-col gap-1">
      <Label htmlFor={id} className="text-xs text-ink-muted">
        {label}
      </Label>
      {children}
    </div>
  );
}

export function BranchFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const branches = useBranchOptions();
  return (
    <FilterField id="ledger-branch" label="Branch">
      <NativeSelect id="ledger-branch" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All branches</option>
        {(branches.data ?? []).map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </NativeSelect>
    </FilterField>
  );
}

export function Loading() {
  return (
    <div className="space-y-2 p-5">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-5 w-full" />
      ))}
    </div>
  );
}

const plain = (v: string) => Number(v);

// ── General ledger ─────────────────────────────────────────────────────────────

export function GeneralLedgerPage() {
  const [p, set] = useReportParams(['account', 'from', 'to', 'branch', 'client', 'supplier'] as const);
  const accounts = useLedgerAccountOptions();
  const query = useQuery({
    queryKey: [...qk.ledger, 'general-ledger', p],
    queryFn: ({ signal }) =>
      api.get<GeneralLedgerDto>(
        '/ledger/general-ledger',
        {
          accountId: p.account,
          dateFrom: p.from || undefined,
          dateTo: p.to || undefined,
          branchId: p.branch || undefined,
          clientId: p.client || undefined,
          supplierId: p.supplier || undefined,
        },
        signal,
      ),
    enabled: Boolean(p.account),
  });
  const gl = query.data;

  const exportExcel = () => {
    if (!gl) return;
    void downloadReportExcel(`general-ledger-${gl.account.code}`, [
      [`General ledger: ${accountLabel(gl.account)}`],
      [`${gl.dateFrom ? formatDate(gl.dateFrom) : 'From the start'} to ${gl.dateTo ? formatDate(gl.dateTo) : 'today'}`],
      [],
      ['Date', 'Journal', 'Description', 'Source', 'Client or supplier', 'Debit', 'Credit', 'Balance'],
      ['', '', 'Opening balance', '', '', null, null, plain(gl.opening)],
      ...gl.rows.map((r) => [
        new Date(`${r.date}T00:00:00`),
        r.number,
        r.description ? `${r.memo} (${r.description})` : r.memo,
        JOURNAL_SOURCE_LABELS[r.source],
        r.counterparty ?? '',
        plain(r.debit) || null,
        plain(r.credit) || null,
        plain(r.balance),
      ]),
      ['', '', 'Closing balance', '', '', plain(gl.totalDebit), plain(gl.totalCredit), plain(gl.closing)],
    ], { widths: [12, 16, 48, 16, 28, 14, 14, 16], boldRows: (row, i) => i === 0 || i === 3 || row[2] === 'Closing balance' });
  };

  return (
    <>
      <PageHeader
        title="General Ledger"
        description="Every posted line on one account, with its running balance. Debit balances are positive; brackets are credit balances."
        actions={
          gl && (
            <ExportActions
              pdfPath={`/ledger/general-ledger/pdf${buildQuery({
                accountId: p.account,
                dateFrom: p.from,
                dateTo: p.to,
                branchId: p.branch,
                clientId: p.client,
                supplierId: p.supplier,
              })}`}
              filename={`general-ledger-${gl.account.code}`}
              onExcel={exportExcel}
            />
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <FilterField id="gl-account" label="Account">
          <NativeSelect id="gl-account" value={p.account} onChange={(e) => set('account', e.target.value)} className="min-w-[260px]">
            <option value="">Choose an account</option>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </NativeSelect>
        </FilterField>
        <FilterField id="gl-from" label="From">
          <Input id="gl-from" type="date" value={p.from} onChange={(e) => set('from', e.target.value)} />
        </FilterField>
        <FilterField id="gl-to" label="To">
          <Input id="gl-to" type="date" value={p.to} onChange={(e) => set('to', e.target.value)} />
        </FilterField>
        <BranchFilter value={p.branch} onChange={(v) => set('branch', v)} />
        {(p.client || p.supplier) && (
          <Button
            variant="secondary"
            size="sm"
            className="mb-0.5"
            onClick={() => {
              set('client', '');
              set('supplier', '');
            }}
          >
            {p.client ? 'One client only' : 'One supplier only'} · Show all
          </Button>
        )}
      </div>
      <Card className="overflow-hidden">
        {!p.account ? (
          <EmptyState title="Choose an account" description="Pick an account to see every entry on it." />
        ) : query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !gl ? (
          <Loading />
        ) : (
          <LedgerTable
            caption={`General ledger for ${accountLabel(gl.account)}`}
            rows={[{ opening: true } as const, ...gl.rows]}
            rowKey={(r, i) => ('opening' in r ? 'opening' : `${r.entryId}-${i}`)}
            columns={[
              { key: 'date', header: 'Date', className: 'whitespace-nowrap', cell: (r) => ('opening' in r ? '' : formatDate(r.date)) },
              {
                key: 'journal',
                header: 'Journal',
                className: 'whitespace-nowrap',
                cell: (r) =>
                  'opening' in r ? '' : (
                    <Link to={`/accounting/journals?open=${r.entryId}`} className="font-medium text-accent hover:underline">
                      {r.number}
                    </Link>
                  ),
              },
              {
                key: 'memo',
                header: 'Description',
                cell: (r) =>
                  'opening' in r ? (
                    <span className="font-medium">Opening balance</span>
                  ) : (
                    <div>
                      {r.memo}
                      {(r.description || r.counterparty) && (
                        <div className="text-xs text-ink-subtle">{[r.description, r.counterparty].filter(Boolean).join(' · ')}</div>
                      )}
                    </div>
                  ),
              },
              { key: 'debit', header: 'Debit', align: 'right', cell: (r) => ('opening' in r ? '' : amountOrBlank(r.debit)) },
              { key: 'credit', header: 'Credit', align: 'right', cell: (r) => ('opening' in r ? '' : amountOrBlank(r.credit)) },
              {
                key: 'balance',
                header: 'Balance',
                align: 'right',
                cell: (r) => ghs('opening' in r ? gl.opening : r.balance, { brackets: true }),
              },
            ]}
            footer={[['', '', 'Closing balance', ghs(gl.totalDebit), ghs(gl.totalCredit), ghs(gl.closing, { brackets: true })]]}
          />
        )}
      </Card>
      {gl?.truncated && (
        <p className="mt-3 text-xs text-warning">Only the first 2,000 lines are shown. Narrow the dates to see the rest.</p>
      )}
    </>
  );
}

// ── Trial balance ──────────────────────────────────────────────────────────────

export function TrialBalancePage() {
  const [p, set] = useReportParams(['from', 'to', 'branch'] as const);
  const asAt = p.to || todayIso();
  const query = useQuery({
    queryKey: [...qk.ledger, 'trial-balance', p],
    queryFn: ({ signal }) =>
      api.get<TrialBalanceDto>('/ledger/trial-balance', { dateFrom: p.from || undefined, dateTo: asAt, branchId: p.branch || undefined }, signal),
  });
  const tb = query.data;
  const sections = useMemo(
    () => LEDGER_ACCOUNT_TYPES.map((type) => ({ type, rows: (tb?.rows ?? []).filter((r) => r.type === type) })).filter((s) => s.rows.length),
    [tb],
  );
  const period = p.from ? `${formatDate(p.from)} to ${formatDate(asAt)}` : `As at ${formatDate(asAt)}`;

  const exportExcel = () => {
    if (!tb) return;
    void downloadReportExcel(`trial-balance-${asAt}`, [
      ['Trial balance'],
      [period],
      [],
      ['Code', 'Account', 'Debit', 'Credit'],
      ...sections.flatMap((s) => [
        [LEDGER_ACCOUNT_TYPE_LABELS[s.type]],
        ...s.rows.map((r) => [r.code, r.name, plain(r.debit) || null, plain(r.credit) || null]),
      ]),
      ['', 'Total', plain(tb.totalDebit), plain(tb.totalCredit)],
    ], { widths: [10, 44, 16, 16], boldRows: (row, i) => i === 3 || row.length === 1 || row[1] === 'Total' });
  };

  return (
    <>
      <PageHeader
        title="Trial Balance"
        description="The balance of every account, from posted entries. Debits and credits must be equal."
        actions={
          tb && (
            <ExportActions
              pdfPath={`/ledger/trial-balance/pdf${buildQuery({ dateFrom: p.from, dateTo: asAt, branchId: p.branch })}`}
              filename={`trial-balance-${asAt}`}
              onExcel={exportExcel}
            />
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <FilterField id="tb-from" label="Movement from (optional)">
          <Input id="tb-from" type="date" value={p.from} onChange={(e) => set('from', e.target.value)} />
        </FilterField>
        <FilterField id="tb-to" label="As at">
          <Input id="tb-to" type="date" value={asAt} onChange={(e) => set('to', e.target.value)} />
        </FilterField>
        <BranchFilter value={p.branch} onChange={(v) => set('branch', v)} />
      </div>
      {tb && (
        <p className={`mb-3 inline-flex items-center gap-1.5 text-sm ${tb.balanced ? 'text-success' : 'text-danger'}`} role="status">
          {tb.balanced ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
          {tb.balanced ? `Balanced · ${period}` : `Out of balance by ${ghs(Math.abs(Number(tb.totalDebit) - Number(tb.totalCredit)))} · ${period}`}
        </p>
      )}
      <Card className="overflow-hidden">
        {query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !tb ? (
          <Loading />
        ) : tb.rows.length === 0 ? (
          <EmptyState title="Nothing posted yet" description="Balances appear once entries are posted for this period." />
        ) : (
          <LedgerTable
            caption={`Trial balance, ${period}`}
            rows={sections.flatMap((s) => [{ heading: LEDGER_ACCOUNT_TYPE_LABELS[s.type] } as const, ...s.rows])}
            rowKey={(r, i) => ('heading' in r ? `h-${r.heading}` : r.accountId) + i}
            rowClassName={(r) => ('heading' in r ? 'bg-surface-muted/40' : undefined)}
            columns={[
              { key: 'code', header: 'Code', className: 'font-mono w-20', cell: (r) => ('heading' in r ? '' : r.code) },
              {
                key: 'name',
                header: 'Account',
                cell: (r) =>
                  'heading' in r ? (
                    <span className="font-semibold">{r.heading}</span>
                  ) : (
                    <Link
                      to={`/accounting/general-ledger?account=${r.accountId}${p.from ? `&from=${p.from}` : ''}&to=${asAt}${p.branch ? `&branch=${p.branch}` : ''}`}
                      className="text-accent hover:underline"
                    >
                      {r.name}
                    </Link>
                  ),
              },
              { key: 'debit', header: 'Debit', align: 'right', cell: (r) => ('heading' in r ? '' : amountOrBlank(r.debit)) },
              { key: 'credit', header: 'Credit', align: 'right', cell: (r) => ('heading' in r ? '' : amountOrBlank(r.credit)) },
            ]}
            footer={[['', 'Total', ghs(tb.totalDebit), ghs(tb.totalCredit)]]}
          />
        )}
      </Card>
    </>
  );
}
