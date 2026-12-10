import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { AlertTriangle, CheckCircle2, ChevronRight, Lock } from 'lucide-react';
import { PageHeader } from '@/components/app/PageHeader';
import { ErrorState } from '@/components/app/States';
import { Card } from '@/components/ui/card';
import { errorMessage } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Loading } from './LedgerReportPages';
import { ghs, useLedgerDashboard } from './ledgerData';

/**
 * Two series, two hues from the validated categorical order (blue, orange). Text stays in
 * the ink tokens; the legend and tooltip carry the names, and a table carries the figures.
 */
const SERIES = { revenue: '#257de0', expenses: '#f47230' } as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

function Figure({ label, value, to, hint, tone }: { label: string; value: string; to?: string; hint?: string; tone?: 'danger' | 'success' }) {
  const body = (
    <>
      <div className="text-xs font-medium uppercase tracking-[0.08em] text-ink-subtle">{label}</div>
      <div className={cn('mt-1 text-xl font-semibold tabular text-ink', tone === 'danger' && 'text-danger')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-ink-muted">{hint}</div>}
    </>
  );
  return to ? (
    <Link to={to} className="block rounded-lg border border-border bg-surface p-4 transition-colors hover:border-accent/50">
      {body}
    </Link>
  ) : (
    <div className="rounded-lg border border-border bg-surface p-4">{body}</div>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

function ChartTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const revenue = Number(payload.find((p) => p.dataKey === 'revenue')?.value ?? 0);
  const expenses = Number(payload.find((p) => p.dataKey === 'expenses')?.value ?? 0);
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium text-ink">{label}</div>
      {(
        [
          ['revenue', 'Revenue', revenue],
          ['expenses', 'Costs and expenses', expenses],
        ] as const
      ).map(([key, name, v]) => (
        <div key={key} className="flex items-center justify-between gap-4 text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: SERIES[key] }} aria-hidden />
            {name}
          </span>
          <span className="tabular text-ink">{ghs(v)}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between gap-4 border-t border-border/60 pt-1 text-ink-muted">
        <span>Profit</span>
        <span className="tabular text-ink">{ghs(revenue - expenses, { brackets: true })}</span>
      </div>
    </div>
  );
}

function Attention({ ok, children, to }: { ok: boolean; children: ReactNode; to: string }) {
  return (
    <li>
      <Link to={to} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-muted">
        {ok ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden /> : <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />}
        <span className={cn('flex-1', ok ? 'text-ink-muted' : 'text-ink')}>{children}</span>
        <ChevronRight className="size-4 text-ink-subtle" aria-hidden />
      </Link>
    </li>
  );
}

export default function BooksHomePage() {
  const query = useLedgerDashboard();
  const d = query.data;

  if (query.isError) {
    return (
      <>
        <PageHeader title="Accounting" />
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </>
    );
  }
  if (!d) {
    return (
      <>
        <PageHeader title="Accounting" />
        <Card>
          <Loading />
        </Card>
      </>
    );
  }

  const y = d.yearToDate;
  const year = `${formatDate(d.financialYear.dateFrom)} to ${formatDate(d.financialYear.dateTo)}`;
  const totalCash = d.cash.reduce((s, c) => s + Number(c.balance), 0);
  const chart = d.months.map((m) => ({ month: monthLabel(m.month), revenue: Number(m.revenue), expenses: Number(m.expenses) }));
  const hasChart = chart.some((m) => m.revenue || m.expenses);
  const a = d.attention;
  const isLink = `/accounting/income-statement?period=custom&from=${d.financialYear.dateFrom}&to=${d.financialYear.dateTo}`;

  return (
    <>
      <PageHeader title="Accounting" description={`The company's results and position from the books. This financial year so far: ${year}.`} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure label="Net revenue" value={ghs(y.netRevenue)} to={isLink} hint="This financial year" />
        <Figure label="Gross profit" value={ghs(y.grossProfit, { brackets: true })} to={isLink} hint={y.grossMargin ? `${y.grossMargin}% of revenue` : 'No revenue yet'} />
        <Figure label="Operating expenses" value={ghs(y.operatingExpenses)} to={isLink} />
        <Figure
          label="Net profit"
          value={ghs(y.netProfit, { brackets: true })}
          to={isLink}
          tone={Number(y.netProfit) < 0 ? 'danger' : undefined}
          hint="Before any tax not yet posted"
        />
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Section title="Revenue and costs, last 12 months">
            {hasChart ? (
              <>
                <div className="mb-2 flex gap-4 text-xs text-ink-muted" aria-hidden>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm" style={{ background: SERIES.revenue }} /> Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm" style={{ background: SERIES.expenses }} /> Costs and expenses
                  </span>
                </div>
                <div className="h-64" role="img" aria-label="Bar chart of monthly revenue and costs for the last 12 months; the table below lists the figures">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chart} barGap={2} barCategoryGap="22%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
                      <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: 'var(--color-ink-subtle)', fontSize: 11 }} interval="preserveStartEnd" />
                      <YAxis tickLine={false} axisLine={false} width={48} tick={{ fill: 'var(--color-ink-subtle)', fontSize: 11 }} tickFormatter={(v: number) => compact(v)} />
                      <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--color-chart-grid)', opacity: 0.6 }} />
                      <Bar dataKey="revenue" name="Revenue" fill={SERIES.revenue} radius={[4, 4, 0, 0]} maxBarSize={18} />
                      <Bar dataKey="expenses" name="Costs and expenses" fill={SERIES.expenses} radius={[4, 4, 0, 0]} maxBarSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-xs text-ink-muted">Show the figures</summary>
                  <table className="mt-2 w-full text-xs">
                    <caption className="sr-only">Monthly revenue, costs and profit</caption>
                    <thead>
                      <tr className="text-ink-subtle">
                        <th scope="col" className="py-1 text-left font-medium">Month</th>
                        <th scope="col" className="py-1 text-right font-medium">Revenue</th>
                        <th scope="col" className="py-1 text-right font-medium">Costs and expenses</th>
                        <th scope="col" className="py-1 text-right font-medium">Profit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.months.map((m) => (
                        <tr key={m.month} className="border-t border-border/40">
                          <th scope="row" className="py-1 text-left font-normal">{monthLabel(m.month)}</th>
                          <td className="py-1 text-right tabular">{ghs(m.revenue)}</td>
                          <td className="py-1 text-right tabular">{ghs(m.expenses)}</td>
                          <td className="py-1 text-right tabular">{ghs(m.profit, { brackets: true })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </>
            ) : (
              <p className="py-10 text-center text-sm text-ink-muted">Nothing is posted to revenue or costs in the last 12 months yet.</p>
            )}
          </Section>
        </div>

        <Section title="Needs attention">
          <ul className="-mx-2 flex flex-col">
            <Attention ok={a.held === 0} to="/accounting/exceptions">
              {a.held === 0 ? 'No entries waiting for a rate or cost' : `${a.held} ${a.held === 1 ? 'entry is' : 'entries are'} waiting for a rate or cost`}
            </Attention>
            <Attention ok={a.unallocated === 0} to="/accounting/exceptions">
              {a.unallocated === 0
                ? 'Every expense category has an account'
                : `${a.unallocated} expense ${a.unallocated === 1 ? 'category needs' : 'categories need'} an account`}
            </Attention>
            <Attention ok={Number(a.inTransit) === 0} to="/accounting/exceptions">
              {Number(a.inTransit) === 0 ? 'No stock in transit' : `${ghs(a.inTransit)} of stock is in transit`}
            </Attention>
            <Attention ok={Number(a.openingBalanceEquity) === 0} to="/accounting/financial-position">
              {Number(a.openingBalanceEquity) === 0
                ? 'Opening balance equity is zero'
                : `Opening balance equity is ${ghs(a.openingBalanceEquity, { brackets: true })}: finish the opening balances`}
            </Attention>
            <Attention ok={a.drafts === 0} to="/accounting/journals">
              {a.drafts === 0 ? 'No draft journals' : `${a.drafts} draft ${a.drafts === 1 ? 'journal is' : 'journals are'} not posted`}
            </Attention>
            <Attention ok={a.draftBills === 0} to="/accounting/bills?status=draft">
              {a.draftBills === 0 ? 'No supplier bills waiting for approval' : `${a.draftBills} supplier ${a.draftBills === 1 ? 'bill is' : 'bills are'} waiting for approval`}
            </Attention>
            <Attention ok={a.billsOverdue === 0} to="/accounting/bills?overdue=true">
              {a.billsOverdue === 0
                ? `No supplier bills overdue${a.billsDueThisWeek ? ` · ${a.billsDueThisWeek} due this week` : ''}`
                : `${a.billsOverdue} supplier ${a.billsOverdue === 1 ? 'bill is' : 'bills are'} overdue${a.billsDueThisWeek ? ` · ${a.billsDueThisWeek} more due this week` : ''}`}
            </Attention>
            <Attention ok={a.clientsOver60 === 0} to="/accounting/aged-receivables">
              {a.clientsOver60 === 0
                ? 'No client is more than 60 days overdue'
                : `${a.clientsOver60} ${a.clientsOver60 === 1 ? 'client owes' : 'clients owe'} money more than 60 days overdue`}
            </Attention>
            <Attention ok={a.unregisteredAssets === 0} to="/accounting/assets?tab=unregistered">
              {a.unregisteredAssets === 0
                ? 'Every asset purchase is in the register'
                : `${a.unregisteredAssets} asset ${a.unregisteredAssets === 1 ? 'purchase is' : 'purchases are'} not in the register`}
            </Attention>
            <Attention ok={!a.depreciationDue} to="/accounting/depreciation">
              {a.depreciationDue ? `The month-end run for ${monthLabel(a.depreciationDue)} is due` : 'Month-end runs are up to date'}
            </Attention>
            <Attention ok={!a.missingMonthly} to="/expenses/general">
              {a.missingMonthly
                ? `Nothing recorded for ${monthLabel(a.missingMonthly.month)}: ${a.missingMonthly.categories.join(', ')}`
                : 'Monthly bills are all recorded for last month'}
            </Attention>
            <Attention ok={!a.payrollNotRun} to="/accounting/payroll">
              {a.payrollNotRun ? `Payroll for ${monthLabel(a.payrollNotRun)} hasn't been approved` : 'Payroll is up to date'}
            </Attention>
            {a.payrollOwed.map((o) => (
              <Attention key={`${o.runId}-${o.label}`} ok={false} to={`/accounting/payroll/${o.runId}`}>
                {`${o.label} for ${monthLabel(o.month)}: ${ghs(o.outstanding)} ${o.overdue ? 'overdue since' : 'due'} ${formatDate(o.dueDate)}`}
              </Attention>
            ))}
            {a.employeesMissingDetails > 0 && (
              <Attention ok={false} to="/accounting/employees">
                {`${a.employeesMissingDetails} ${a.employeesMissingDetails === 1 ? 'employee is' : 'employees are'} missing a Ghana Card, SSNIT number or bank details`}
              </Attention>
            )}
            {a.salariesTwice.length > 0 && (
              <Attention ok={false} to="/accounting/journals">
                {`Salaries were posted by journal as well as by payroll in ${a.salariesTwice.map(monthLabel).join(', ')}`}
              </Attention>
            )}
            <Attention ok={a.unlockedMonths === 0} to="/accounting/settings">
              <span className="inline-flex items-center gap-1">
                <Lock className="size-3.5" aria-hidden />
                {a.lockedUntil ? `Locked up to ${formatDate(a.lockedUntil)}` : 'No period is locked yet'}
                {a.unlockedMonths > 0 && ` · ${a.unlockedMonths} finished ${a.unlockedMonths === 1 ? 'month' : 'months'} open`}
              </span>
            </Attention>
          </ul>
        </Section>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Section
          title="Cash and bank today"
          action={
            <Link to="/accounting/cash-flows" className="text-xs text-accent hover:underline">
              Cash flows
            </Link>
          }
        >
          <ul className="flex flex-col gap-1.5 text-sm">
            {d.cash.map((c) => (
              <li key={c.accountId} className="flex justify-between gap-3">
                <Link to={`/accounting/general-ledger?account=${c.accountId}`} className="text-ink hover:text-accent hover:underline">
                  {c.name}
                </Link>
                <span className="text-right">
                  <span className="tabular">{ghs(c.balance, { brackets: true })}</span>
                  <Link to={`/accounting/bank?account=${c.accountId}`} className="block text-xs text-ink-subtle hover:text-accent">
                    {c.lastReconciled ? `Reconciled to ${formatDate(c.lastReconciled)}` : 'Not reconciled'}
                  </Link>
                </span>
              </li>
            ))}
            <li className="mt-1 flex justify-between gap-3 border-t border-border pt-2 font-semibold">
              <span>Total</span>
              <span className="tabular">{ghs(totalCash, { brackets: true })}</span>
            </li>
          </ul>
        </Section>

        <Section
          title="Owed today"
          action={
            <Link to="/accounting/financial-position" className="text-xs text-accent hover:underline">
              Financial position
            </Link>
          }
        >
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-ink-muted">Clients owe the company</dt>
            <dd className="text-right tabular">{ghs(d.receivables, { brackets: true })}</dd>
            <dt className="text-ink-muted">The company owes suppliers</dt>
            <dd className="text-right tabular">{ghs(d.payables, { brackets: true })}</dd>
            <dt className="text-ink-muted">Tax on purchases to reclaim</dt>
            <dd className="text-right tabular">{ghs(d.inputTax, { brackets: true })}</dd>
            <dt className="text-ink-muted">VAT and levies owed to GRA</dt>
            <dd className="text-right tabular">{ghs(d.taxPayable, { brackets: true })}</dd>
          </dl>
        </Section>

        <Section title="Largest expenses this year">
          {d.topExpenses.length === 0 ? (
            <p className="text-sm text-ink-muted">No expenses posted this year yet.</p>
          ) : (
            <ul className="flex flex-col gap-1.5 text-sm">
              {d.topExpenses.map((e) => (
                <li key={e.accountId} className="flex justify-between gap-3">
                  <Link
                    to={`/accounting/general-ledger?account=${e.accountId}&from=${d.financialYear.dateFrom}&to=${d.financialYear.dateTo}`}
                    className="text-ink hover:text-accent hover:underline"
                  >
                    {e.name}
                  </Link>
                  <span className="tabular">{formatMoney(e.amount, 'GHS')}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
