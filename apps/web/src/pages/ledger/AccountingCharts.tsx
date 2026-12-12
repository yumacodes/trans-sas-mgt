import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { AGEING_BUCKETS, AGEING_BUCKET_LABELS, type LedgerDashboardDto } from '@tsm/shared';
import { ghs } from './ledgerData';

/**
 * Colours from the validated categorical order (blue, orange, aqua), always in that order.
 * Orange and aqua sit under 3:1 on white, so every chart carries a legend or names in its
 * tooltip, and a table of the figures.
 */
export const SERIES = { blue: '#257de0', orange: '#f47230', aqua: '#00b894' } as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

const axisTick = { fill: 'var(--color-ink-subtle)', fontSize: 11 };
const grid = <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />;

export function Legend({ items }: { items: { name: string; color: string; line?: boolean }[] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted" aria-hidden>
      {items.map((i) => (
        <span key={i.name} className="inline-flex items-center gap-1.5">
          {i.line ? (
            <span className="h-0.5 w-3 rounded-full" style={{ background: i.color }} />
          ) : (
            <span className="size-2.5 rounded-sm" style={{ background: i.color }} />
          )}
          {i.name}
        </span>
      ))}
    </div>
  );
}

function TooltipBox({ title, rows, footer }: { title: string; rows: { name: string; color?: string; value: string }[]; footer?: ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-4 text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            {r.color && <span className="size-2 rounded-sm" style={{ background: r.color }} aria-hidden />}
            {r.name}
          </span>
          <span className="tabular text-ink">{r.value}</span>
        </div>
      ))}
      {footer}
    </div>
  );
}

/** The figures behind a chart, folded away under it. */
export function FiguresTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-xs text-ink-muted">Show the figures</summary>
      <table className="mt-2 w-full text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-ink-subtle">
            {head.map((h, i) => (
              <th key={h} scope="col" className={i === 0 ? 'py-1 text-left font-medium' : 'py-1 text-right font-medium'}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r[0])} className="border-t border-border/40">
              {r.map((c, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="py-1 text-left font-normal">
                    {c}
                  </th>
                ) : (
                  <td key={i} className="py-1 text-right tabular">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="py-10 text-center text-sm text-ink-muted">{children}</p>;

/** Revenue and costs as bars, with the month's profit as a line on the same scale. */
export function ResultsChart({ months }: { months: LedgerDashboardDto['months'] }) {
  const data = months.map((m) => ({ month: monthLabel(m.month), revenue: Number(m.revenue), expenses: Number(m.expenses), profit: Number(m.profit) }));
  if (!data.some((m) => m.revenue || m.expenses)) return <Empty>Nothing is posted to revenue or costs in the last 12 months yet.</Empty>;
  return (
    <>
      <Legend
        items={[
          { name: 'Revenue', color: SERIES.blue },
          { name: 'Costs and expenses', color: SERIES.orange },
          { name: 'Profit', color: SERIES.aqua, line: true },
        ]}
      />
      <div className="h-64" role="img" aria-label="Monthly revenue and costs as bars with profit as a line, last 12 months; the table below lists the figures">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} barGap={2} barCategoryGap="22%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            {grid}
            <XAxis dataKey="month" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" />
            <YAxis tickLine={false} axisLine={false} width={48} tick={axisTick} tickFormatter={(v: number) => compact(v)} />
            <ReferenceLine y={0} stroke="var(--color-ink-subtle)" strokeOpacity={0.5} />
            <Tooltip
              cursor={{ fill: 'var(--color-chart-grid)', opacity: 0.6 }}
              content={({ active, payload, label }: TooltipProps<number, string>) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !p) return null;
                return (
                  <TooltipBox
                    title={String(label)}
                    rows={[
                      { name: 'Revenue', color: SERIES.blue, value: ghs(p.revenue) },
                      { name: 'Costs and expenses', color: SERIES.orange, value: ghs(p.expenses) },
                      { name: 'Profit', color: SERIES.aqua, value: ghs(p.profit, { brackets: true }) },
                    ]}
                  />
                );
              }}
            />
            <Bar dataKey="revenue" fill={SERIES.blue} radius={[4, 4, 0, 0]} maxBarSize={18} />
            <Bar dataKey="expenses" fill={SERIES.orange} radius={[4, 4, 0, 0]} maxBarSize={18} />
            <Line
              dataKey="profit"
              type="monotone"
              stroke={SERIES.aqua}
              strokeWidth={2}
              dot={{ r: 4, fill: SERIES.aqua, stroke: 'var(--color-surface)', strokeWidth: 2 }}
              activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <FiguresTable
        caption="Monthly revenue, costs and profit"
        head={['Month', 'Revenue', 'Costs and expenses', 'Profit']}
        rows={months.map((m) => [monthLabel(m.month), ghs(m.revenue), ghs(m.expenses), ghs(m.profit, { brackets: true })])}
      />
    </>
  );
}

/** Total cash and bank at each month end. */
export function CashTrendChart({ trend }: { trend: LedgerDashboardDto['cashTrend'] }) {
  const data = trend.map((t) => ({ month: monthLabel(t.month), balance: Number(t.balance) }));
  if (!data.some((d) => d.balance)) return <Empty>No cash or bank movements in the last 12 months yet.</Empty>;
  const last = data[data.length - 1]!;
  return (
    <>
      <p className="mb-2 text-xs text-ink-muted">
        Today <span className="ml-1 text-sm font-semibold tabular text-ink">{ghs(last.balance, { brackets: true })}</span>
      </p>
      <div className="h-52" role="img" aria-label="Line chart of total cash and bank at each month end, last 12 months; the table below lists the figures">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="cash-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES.blue} stopOpacity={0.18} />
                <stop offset="100%" stopColor={SERIES.blue} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            {grid}
            <XAxis dataKey="month" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" />
            <YAxis tickLine={false} axisLine={false} width={48} tick={axisTick} tickFormatter={(v: number) => compact(v)} />
            <Tooltip
              cursor={{ stroke: 'var(--color-ink-subtle)', strokeDasharray: '3 3' }}
              content={({ active, payload, label }: TooltipProps<number, string>) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !p) return null;
                return <TooltipBox title={`End of ${label}`} rows={[{ name: 'Cash and bank', color: SERIES.blue, value: ghs(p.balance, { brackets: true }) }]} />;
              }}
            />
            <Area
              dataKey="balance"
              type="monotone"
              stroke={SERIES.blue}
              strokeWidth={2}
              fill="url(#cash-fill)"
              dot={false}
              activeDot={{ r: 5, fill: SERIES.blue, stroke: 'var(--color-surface)', strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <FiguresTable
        caption="Cash and bank at each month end"
        head={['Month end', 'Cash and bank']}
        rows={trend.map((t) => [monthLabel(t.month), ghs(t.balance, { brackets: true })])}
      />
    </>
  );
}

/** What clients owe against what the company owes suppliers, by days past due. */
export function AgeingChart({ ageing }: { ageing: LedgerDashboardDto['ageing'] }) {
  const data = AGEING_BUCKETS.map((b) => ({
    bucket: AGEING_BUCKET_LABELS[b],
    receivables: Number(ageing.receivables.buckets[b]),
    payables: Number(ageing.payables.buckets[b]),
  }));
  if (!data.some((d) => d.receivables || d.payables)) return <Empty>No open sales or supplier bills.</Empty>;
  const other = [
    Number(ageing.receivables.other) ? `Clients also owe ${ghs(ageing.receivables.other, { brackets: true })} from opening balances and journals.` : '',
    Number(ageing.payables.other) ? `Suppliers: ${ghs(ageing.payables.other, { brackets: true })} not yet billed or set against a bill.` : '',
  ].filter(Boolean);
  return (
    <>
      <Legend
        items={[
          { name: 'Clients owe the company', color: SERIES.blue },
          { name: 'The company owes suppliers', color: SERIES.orange },
        ]}
      />
      <div className="h-56" role="img" aria-label="Bar chart of money owed by clients and to suppliers, by days past due; the table below lists the figures">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="26%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            {grid}
            <XAxis dataKey="bucket" tickLine={false} axisLine={false} tick={axisTick} />
            <YAxis tickLine={false} axisLine={false} width={48} tick={axisTick} tickFormatter={(v: number) => compact(v)} />
            <Tooltip
              cursor={{ fill: 'var(--color-chart-grid)', opacity: 0.6 }}
              content={({ active, payload, label }: TooltipProps<number, string>) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !p) return null;
                return (
                  <TooltipBox
                    title={String(label)}
                    rows={[
                      { name: 'Clients owe', color: SERIES.blue, value: ghs(p.receivables, { brackets: true }) },
                      { name: 'Owed to suppliers', color: SERIES.orange, value: ghs(p.payables, { brackets: true }) },
                    ]}
                  />
                );
              }}
            />
            <Bar dataKey="receivables" fill={SERIES.blue} radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Bar dataKey="payables" fill={SERIES.orange} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {other.length > 0 && <p className="mt-2 text-xs text-ink-muted">{other.join(' ')}</p>}
      <FiguresTable
        caption="Money owed by days past due"
        head={['Days past due', 'Clients owe', 'Owed to suppliers']}
        rows={[
          ...data.map((d) => [d.bucket, ghs(d.receivables, { brackets: true }), ghs(d.payables, { brackets: true })]),
          ['Other', ghs(ageing.receivables.other, { brackets: true }), ghs(ageing.payables.other, { brackets: true })],
          ['Total', ghs(ageing.receivables.total, { brackets: true }), ghs(ageing.payables.total, { brackets: true })],
        ]}
      />
    </>
  );
}

/** This year's expenses by account: the six largest and the rest together. One series, one hue. */
export function ExpenseMixChart({
  top,
  other,
  onSelect,
}: {
  top: LedgerDashboardDto['topExpenses'];
  other: string;
  onSelect?: (accountId: string) => void;
}) {
  const data = [
    ...top.map((e) => ({ id: e.accountId, name: e.name, amount: Number(e.amount) })),
    ...(Number(other) > 0 ? [{ id: '', name: 'All other expenses', amount: Number(other) }] : []),
  ];
  if (!data.length) return <Empty>No expenses posted this year yet.</Empty>;
  const total = data.reduce((s, d) => s + d.amount, 0);
  return (
    <>
      <div style={{ height: data.length * 34 + 8 }} role="img" aria-label="Bar chart of this year's largest expenses; the table below lists the figures">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" barCategoryGap={8} margin={{ top: 0, right: 48, left: 0, bottom: 0 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} tick={{ ...axisTick, fill: 'var(--color-ink-muted)' }} />
            <Tooltip
              cursor={{ fill: 'var(--color-chart-grid)', opacity: 0.6 }}
              content={({ active, payload }: TooltipProps<number, string>) => {
                const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !p) return null;
                return (
                  <TooltipBox
                    title={p.name}
                    rows={[
                      { name: 'This year', value: ghs(p.amount) },
                      { name: 'Share of expenses', value: `${((p.amount / total) * 100).toFixed(1)}%` },
                    ]}
                  />
                );
              }}
            />
            <Bar
              dataKey="amount"
              radius={[0, 4, 4, 0]}
              maxBarSize={18}
              label={{ position: 'right', fill: 'var(--color-ink-muted)', fontSize: 11, formatter: (v: number) => compact(v) }}
              onClick={(d: { id?: string }) => d.id && onSelect?.(d.id)}
              className={onSelect ? 'cursor-pointer' : undefined}
            >
              {data.map((d) => (
                <Cell key={d.name} fill={d.id ? SERIES.blue : '#84b9f3'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <FiguresTable
        caption="This year's expenses by account"
        head={['Account', 'This year', 'Share']}
        rows={data.map((d) => [d.name, ghs(d.amount), `${((d.amount / total) * 100).toFixed(1)}%`])}
      />
    </>
  );
}
