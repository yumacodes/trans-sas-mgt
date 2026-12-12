import { Router } from 'express';
import { firstPrepaidMonth } from '../services/prepayments';
import { Prisma } from '@prisma/client';
import {
  STATEMENT_TITLES,
  balanceBreakdownQuerySchema,
  cashFlowQuerySchema,
  financialPositionQuerySchema,
  incomeStatementQuerySchema,
  type BalanceBreakdownDto,
  type LedgerDashboardDto,
  type StatementDto,
  type StatementKind,
} from '@tsm/shared';
import { z } from 'zod';
import { AppError, invalidState } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { ok } from '../lib/respond';
import { dateFromIso, isoDateOnly } from '../lib/serialize';
import { parse } from '../lib/validate';
import { ledgerSettings } from '../services/ledger-posting';
import { renderLedgerPdf, statementPrintable } from '../services/ledger-pdf';
import { pdfCompany } from '../services/pdf-company';
import {
  ZERO,
  addDays,
  addMonths,
  buildCashFlows,
  buildFinancialPosition,
  buildIncomeStatement,
  financialYearStart,
  longDate,
  monthEnd,
  monthStart,
  monthsOf,
  periodLabel,
  periodWords,
  previousPeriod,
  profitFrom,
  sameTimeLastYear,
  type CashColumn,
  type PeriodColumn,
  type StatementAccount,
  type Sums,
} from '../services/ledger-statements';
import { ageing } from './books-payables';
import { payrollAttention } from './books-payroll';

/**
 * Financial statements and the Books home summary, built from posted journal lines.
 * Mounted inside the ledger router, so only the Account Officer reaches it.
 */
export const ledgerReportsRouter = Router();

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
/** Months shown side by side in the monthly Income Statement. */
const MAX_MONTHS = 12;
const NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

async function settingsOrFail() {
  const settings = await ledgerSettings(prisma);
  if (!settings) throw invalidState('The books have not been set up yet.');
  return settings;
}

async function statementAccounts(): Promise<StatementAccount[]> {
  const rows = await prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } });
  return rows.map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    type: a.type,
    group: a.group,
    systemKey: a.systemKey,
    cashFlowClass: a.cashFlowClass,
    isPosting: a.isPosting,
    isActive: a.isActive,
  }));
}

/** Debit minus credit per account over posted entries, within optional dates and branch. */
async function sums(range: { from?: string; to?: string; branchId?: string }): Promise<Sums> {
  const rows = await prisma.$queryRaw<{ accountId: string; net: Prisma.Decimal }[]>`
    SELECT l."accountId", SUM(l."debit" - l."credit") AS net
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    WHERE e."status" = 'posted'
      ${range.from ? Prisma.sql`AND e."date" >= ${dateFromIso(range.from)}` : Prisma.empty}
      ${range.to ? Prisma.sql`AND e."date" <= ${dateFromIso(range.to)}` : Prisma.empty}
      ${range.branchId ? Prisma.sql`AND l."branchId" = ${range.branchId}::uuid` : Prisma.empty}
    GROUP BY l."accountId"`;
  return new Map(rows.map((r) => [r.accountId, D(r.net)]));
}

/** The same, one map per month (key "YYYY-MM"). */
async function monthlySums(from: string, to: string, branchId?: string) {
  const rows = await prisma.$queryRaw<{ month: string; accountId: string; net: Prisma.Decimal }[]>`
    SELECT to_char(e."date", 'YYYY-MM') AS month, l."accountId", SUM(l."debit" - l."credit") AS net
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    WHERE e."status" = 'posted' AND e."date" >= ${dateFromIso(from)} AND e."date" <= ${dateFromIso(to)}
      ${branchId ? Prisma.sql`AND l."branchId" = ${branchId}::uuid` : Prisma.empty}
    GROUP BY 1, 2`;
  const out = new Map<string, Sums>();
  for (const r of rows) {
    const m = out.get(r.month) ?? new Map<string, Prisma.Decimal>();
    m.set(r.accountId, D(r.net));
    out.set(r.month, m);
  }
  return out;
}

const generatedAt = () => new Date().toISOString();

// ── Income Statement ───────────────────────────────────────────────────────────

async function incomeStatement(q: z.output<typeof incomeStatementQuerySchema>): Promise<StatementDto> {
  const settings = await settingsOrFail();
  const accounts = await statementAccounts();
  let columns: PeriodColumn[];
  let change = false;
  if (q.monthly) {
    const months = monthsOf(q.dateFrom, q.dateTo);
    if (months.length > MAX_MONTHS) {
      const message = `Choose up to ${MAX_MONTHS} months for the monthly view.`;
      throw new AppError('VALIDATION_FAILED', message, { dateFrom: message });
    }
    const byMonth = await monthlySums(q.dateFrom, q.dateTo, q.branchId);
    columns = months.map((m) => ({
      key: m.dateFrom.slice(0, 7),
      label: periodLabel(monthStart(m.dateFrom), monthEnd(m.dateFrom)),
      dateFrom: m.dateFrom,
      dateTo: m.dateTo,
      sums: byMonth.get(m.dateFrom.slice(0, 7)) ?? new Map(),
    }));
    const total = new Map<string, Prisma.Decimal>();
    for (const c of columns) for (const [id, v] of c.sums) total.set(id, (total.get(id) ?? ZERO).plus(v));
    columns.push({ key: 'total', label: 'Total', dateFrom: q.dateFrom, dateTo: q.dateTo, sums: total });
  } else {
    columns = [
      {
        key: 'current',
        label: periodLabel(q.dateFrom, q.dateTo),
        dateFrom: q.dateFrom,
        dateTo: q.dateTo,
        sums: await sums({ from: q.dateFrom, to: q.dateTo, branchId: q.branchId }),
      },
    ];
    if (q.compare !== 'none') {
      const p = q.compare === 'previous' ? previousPeriod(q.dateFrom, q.dateTo) : sameTimeLastYear(q.dateFrom, q.dateTo);
      columns.push({
        key: 'comparison',
        label: periodLabel(p.dateFrom, p.dateTo),
        dateFrom: p.dateFrom,
        dateTo: p.dateTo,
        sums: await sums({ from: p.dateFrom, to: p.dateTo, branchId: q.branchId }),
      });
      change = true;
    }
  }
  const built = buildIncomeStatement({ accounts, columns, change, showEmpty: Boolean(q.showEmpty), taxRate: settings.corporateTaxRate });
  const branch = q.branchId ? await prisma.branch.findUnique({ where: { id: q.branchId }, select: { name: true } }) : null;
  const notes = [...built.notes];
  if (branch) notes.push('Branch figures include only lines recorded against the branch. Company-wide journals with no branch are left out.');
  return {
    kind: 'income_statement',
    title: STATEMENT_TITLES.income_statement,
    period: `For the period ${periodWords(q.dateFrom, q.dateTo)}`,
    branchName: branch?.name ?? null,
    columns: built.columns,
    rows: built.rows,
    checks: [],
    notes,
    // Offered only for the whole company: tax is not provided branch by branch.
    taxEstimate:
      built.taxEstimate && !q.branchId && !q.monthly
        ? { amount: built.taxEstimate.toFixed(2), dateTo: q.dateTo, rate: settings.corporateTaxRate.toFixed(2) }
        : null,
    reconciliation: null,
    generatedAt: generatedAt(),
  };
}

// ── Statement of Financial Position ────────────────────────────────────────────

async function positionColumn(key: string, asAt: string, startMonth: number) {
  const yearStart = financialYearStart(asAt, startMonth);
  const [balances, thisYear, earlier] = await Promise.all([
    sums({ to: asAt }),
    sums({ from: yearStart, to: asAt }),
    sums({ to: addDays(yearStart, -1) }),
  ]);
  return { key, asAt, balances, thisYear, earlier };
}

async function financialPosition(q: z.output<typeof financialPositionQuerySchema>): Promise<StatementDto> {
  const settings = await settingsOrFail();
  const accounts = await statementAccounts();
  const start = isoDateOnly(settings.booksStartDate);
  const dates = [{ key: 'current', asAt: q.asAt }];
  if (q.compare === 'year_end') {
    const yearEnd = addDays(financialYearStart(q.asAt, settings.financialYearStartMonth), -1);
    // Before the books start there is nothing to compare with.
    if (yearEnd >= start) dates.push({ key: 'comparison', asAt: yearEnd });
  }
  const raw = await Promise.all(dates.map((d) => positionColumn(d.key, d.asAt, settings.financialYearStartMonth)));
  const built = buildFinancialPosition({
    accounts,
    showEmpty: Boolean(q.showEmpty),
    columns: raw.map((c) => ({
      key: c.key,
      label: longDate(c.asAt),
      asAt: c.asAt,
      balances: c.balances,
      profitThisYear: profitFrom(accounts, c.thisYear),
      profitEarlierYears: profitFrom(accounts, c.earlier),
    })),
  });
  return {
    kind: 'financial_position',
    title: STATEMENT_TITLES.financial_position,
    period: `As at ${longDate(q.asAt)}`,
    branchName: null,
    columns: built.columns,
    rows: built.rows,
    checks: built.checks,
    notes: built.notes,
    taxEstimate: null,
    reconciliation: null,
    generatedAt: generatedAt(),
  };
}

// ── Statement of Cash Flows ────────────────────────────────────────────────────

/**
 * Entries against Opening balance equity (and opening balance journals) bring the books to
 * where they started. They are part of the cash at the start, never a cash flow.
 */
const openingEntry = (obeId: string) => Prisma.sql`(e."source" = 'opening_balance' OR EXISTS (
  SELECT 1 FROM journal_lines o WHERE o."entryId" = e."id" AND o."accountId" = ${obeId}::uuid))`;

async function cashColumn(key: string, from: string, to: string, cashIds: string[], obeId: string): Promise<CashColumn> {
  const cash = cashIds.length ? cashIds : [NO_ACCOUNT];
  const opening = openingEntry(obeId);
  const [flows, balances, movements] = await Promise.all([
    prisma.$queryRaw<{ accountId: string; net: Prisma.Decimal }[]>`
      SELECT l."accountId", SUM(l."credit" - l."debit") AS net
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND e."date" >= ${dateFromIso(from)} AND e."date" <= ${dateFromIso(to)}
        AND NOT ${opening}
        AND l."accountId" <> ALL(${cash}::uuid[])
        AND EXISTS (SELECT 1 FROM journal_lines c WHERE c."entryId" = e."id" AND c."accountId" = ANY(${cash}::uuid[]))
      GROUP BY l."accountId"`,
    prisma.$queryRaw<{ opening: Prisma.Decimal | null; closing: Prisma.Decimal | null }[]>`
      SELECT
        SUM(CASE WHEN e."date" < ${dateFromIso(from)} OR ${opening} THEN l."debit" - l."credit" ELSE 0 END) AS opening,
        SUM(l."debit" - l."credit") AS closing
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND e."date" <= ${dateFromIso(to)} AND l."accountId" = ANY(${cash}::uuid[])`,
    prisma.$queryRaw<{ accountId: string; net: Prisma.Decimal }[]>`
      SELECT l."accountId", SUM(l."debit" - l."credit") AS net
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND e."date" >= ${dateFromIso(from)} AND e."date" <= ${dateFromIso(to)} AND NOT ${opening}
      GROUP BY l."accountId"`,
  ]);
  return {
    key,
    label: periodLabel(from, to),
    dateFrom: from,
    dateTo: to,
    flows: new Map(flows.map((r) => [r.accountId, D(r.net)])),
    openingCash: D(balances[0]?.opening),
    closingCash: D(balances[0]?.closing),
    movements: new Map(movements.map((r) => [r.accountId, D(r.net)])),
  };
}

async function cashFlows(q: z.output<typeof cashFlowQuerySchema>): Promise<StatementDto> {
  await settingsOrFail();
  const accounts = await statementAccounts();
  const cashIds = accounts.filter((a) => a.group === 'bank_cash').map((a) => a.id);
  const obeId = accounts.find((a) => a.systemKey === 'opening_balance_equity')?.id ?? NO_ACCOUNT;
  const periods = [{ key: 'current', dateFrom: q.dateFrom, dateTo: q.dateTo }];
  if (q.compare !== 'none') {
    const p = q.compare === 'previous' ? previousPeriod(q.dateFrom, q.dateTo) : sameTimeLastYear(q.dateFrom, q.dateTo);
    periods.push({ key: 'comparison', ...p });
  }
  const columns = await Promise.all(periods.map((p) => cashColumn(p.key, p.dateFrom, p.dateTo, cashIds, obeId)));
  const built = buildCashFlows({ accounts, columns, change: periods.length > 1 });
  return {
    kind: 'cash_flows',
    title: STATEMENT_TITLES.cash_flows,
    period: `For the period ${periodWords(q.dateFrom, q.dateTo)}`,
    branchName: null,
    columns: built.columns,
    rows: built.rows,
    checks: built.checks,
    notes: [...built.notes, 'Opening balances are part of the cash at the start, not a cash flow.'],
    taxEstimate: null,
    reconciliation: built.reconciliation,
    generatedAt: generatedAt(),
  };
}

// ── Routes ─────────────────────────────────────────────────────────────────────

const kindSchema = z.enum(['income-statement', 'financial-position', 'cash-flows']);
const KIND: Record<z.infer<typeof kindSchema>, StatementKind> = {
  'income-statement': 'income_statement',
  'financial-position': 'financial_position',
  'cash-flows': 'cash_flows',
};

function buildStatement(kind: StatementKind, query: unknown) {
  switch (kind) {
    case 'income_statement':
      return incomeStatement(parse(incomeStatementQuerySchema, query));
    case 'financial_position':
      return financialPosition(parse(financialPositionQuerySchema, query));
    case 'cash_flows':
      return cashFlows(parse(cashFlowQuerySchema, query));
  }
}

/** What each client owes, or what is owed to each supplier, as at a date. */
ledgerReportsRouter.get('/statements/breakdown', async (req, res) => {
  const q = parse(balanceBreakdownQuerySchema, req.query);
  const key = q.account;
  const rows =
    key === 'receivables'
      ? await prisma.$queryRaw<{ id: string | null; name: string | null; amount: Prisma.Decimal }[]>`
          SELECT l."clientId" AS id, c."name", SUM(l."debit" - l."credit") AS amount
          FROM journal_lines l
          JOIN journal_entries e ON e."id" = l."entryId"
          JOIN ledger_accounts a ON a."id" = l."accountId"
          LEFT JOIN clients c ON c."id" = l."clientId"
          WHERE e."status" = 'posted' AND a."systemKey" = 'receivables' AND e."date" <= ${dateFromIso(q.asAt)}
          GROUP BY 1, 2
          HAVING SUM(l."debit" - l."credit") <> 0
          ORDER BY 3 DESC`
      : await prisma.$queryRaw<{ id: string | null; name: string | null; amount: Prisma.Decimal }[]>`
          SELECT l."supplierId" AS id, s."name", SUM(l."credit" - l."debit") AS amount
          FROM journal_lines l
          JOIN journal_entries e ON e."id" = l."entryId"
          JOIN ledger_accounts a ON a."id" = l."accountId"
          LEFT JOIN suppliers s ON s."id" = l."supplierId"
          WHERE e."status" = 'posted' AND a."systemKey" = 'payables' AND e."date" <= ${dateFromIso(q.asAt)}
          GROUP BY 1, 2
          HAVING SUM(l."credit" - l."debit") <> 0
          ORDER BY 3 DESC`;
  const dto: BalanceBreakdownDto = {
    account: key,
    asAt: q.asAt,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name ?? (key === 'receivables' ? 'No client recorded' : 'No supplier recorded'),
      amount: D(r.amount).toFixed(2),
    })),
    total: rows.reduce((s, r) => s.plus(r.amount), ZERO).toFixed(2),
  };
  ok(res, dto);
});

ledgerReportsRouter.get('/statements/:kind', async (req, res) => {
  ok(res, await buildStatement(KIND[parse(kindSchema, req.params.kind)], req.query));
});

ledgerReportsRouter.get('/statements/:kind/pdf', async (req, res) => {
  const kind = parse(kindSchema, req.params.kind);
  const statement = await buildStatement(KIND[kind], req.query);
  const pdf = await renderLedgerPdf(statementPrintable(statement), await pdfCompany(statement.title));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${kind}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

// ── Books home ─────────────────────────────────────────────────────────────────

ledgerReportsRouter.get('/dashboard', async (_req, res) => {
  const settings = await settingsOrFail();
  const accounts = await statementAccounts();
  const today = isoDateOnly(new Date());
  const yearStart = financialYearStart(today, settings.financialYearStartMonth);
  const booksStart = isoDateOnly(settings.booksStartDate);
  const from = yearStart < booksStart ? booksStart : yearStart;
  const chartFrom = monthStart(addMonths(today, -11));

  const weekAhead = addDays(today, 7);
  const [ytd, balances, byMonth, held, unallocated, drafts, books] = await Promise.all([
    sums({ from, to: today }),
    sums({ to: today }),
    monthlySums(chartFrom, today),
    prisma.journalEntry.count({ where: { status: 'held' } }),
    prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM (
        SELECT l."description"
        FROM journal_lines l
        JOIN journal_entries e ON e."id" = l."entryId"
        JOIN ledger_accounts a ON a."id" = l."accountId"
        WHERE e."status" = 'posted' AND a."systemKey" = 'unallocated_expense'
        GROUP BY l."description"
        HAVING SUM(l."debit" - l."credit") <> 0
      ) categories`,
    prisma.journalEntry.count({ where: { status: 'draft' } }),
    phaseThreeAttention(today, weekAhead),
  ]);

  const year = buildIncomeStatement({
    accounts,
    columns: [{ key: 'ytd', label: '', dateFrom: from, dateTo: today, sums: ytd }],
    change: false,
    showEmpty: false,
    taxRate: settings.corporateTaxRate,
  });
  const bal = (key: string, creditNormal = false) => {
    const a = accounts.find((x) => x.systemKey === key);
    const v = a ? (balances.get(a.id) ?? ZERO) : ZERO;
    return (creditNormal ? v.neg() : v).toFixed(2);
  };
  const months = monthsOf(chartFrom, today).map((m) => {
    const s = byMonth.get(m.dateFrom.slice(0, 7)) ?? new Map();
    const revenue = accounts.filter((a) => a.type === 'income').reduce((t, a) => t.minus(s.get(a.id) ?? ZERO), ZERO);
    const expenses = accounts
      .filter((a) => a.type === 'cost_of_sales' || a.type === 'expense')
      .reduce((t, a) => t.plus(s.get(a.id) ?? ZERO), ZERO);
    return { month: m.dateFrom.slice(0, 7), revenue: revenue.toFixed(2), expenses: expenses.toFixed(2), profit: revenue.minus(expenses).toFixed(2) };
  });
  const allExpenses = accounts
    .filter((a) => a.type === 'expense')
    .map((a) => ({ accountId: a.id, name: a.name, amount: ytd.get(a.id) ?? ZERO }))
    .filter((x) => x.amount.gt(0))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  const topExpenses = allExpenses.slice(0, 6).map((x) => ({ ...x, amount: x.amount.toFixed(2) }));
  const otherExpenses = allExpenses.slice(6).reduce((t, x) => t.plus(x.amount), ZERO).toFixed(2);

  // Cash and bank at each month end: today's balance, less what moved in the months after.
  const cashIds = accounts.filter((a) => a.group === 'bank_cash' && a.isPosting).map((a) => a.id);
  const cashNow = cashIds.reduce((t, id) => t.plus(balances.get(id) ?? ZERO), ZERO);
  const cashMoved = months.map((m) => {
    const s = byMonth.get(m.month) ?? new Map();
    return cashIds.reduce((t, id) => t.plus(s.get(id) ?? ZERO), ZERO);
  });
  let later = ZERO;
  const cashTrend = months
    .map((m, i) => ({ m, i }))
    .reverse()
    .map(({ m, i }) => {
      const balance = cashNow.minus(later);
      later = later.plus(cashMoved[i]!);
      return { month: m.month, balance: balance.toFixed(2) };
    })
    .reverse();

  // Month ends after the lock date (or the books start) up to last month's end.
  const lastMonthEnd = addDays(monthStart(today), -1);
  const lockedUntil = settings.lockedUntil ? isoDateOnly(settings.lockedUntil) : null;
  let unlockedMonths = 0;
  for (let end = monthEnd(lockedUntil ? addDays(lockedUntil, 1) : booksStart); end <= lastMonthEnd; end = monthEnd(addMonths(monthStart(end), 1))) {
    if (!lockedUntil || end > lockedUntil) unlockedMonths++;
  }

  const transit = accounts.find((a) => a.systemKey === 'stock_in_transit');
  const dto: LedgerDashboardDto = {
    financialYear: { dateFrom: from, dateTo: today },
    yearToDate: {
      netRevenue: year.netRevenue[0]!.toFixed(2),
      grossProfit: year.grossProfit[0]!.toFixed(2),
      grossMargin: year.margin[0] ? year.margin[0].toFixed(1) : null,
      operatingExpenses: year.operatingExpenses[0]!.toFixed(2),
      netProfit: year.netProfit[0]!.toFixed(2),
    },
    cash: accounts
      .filter((a) => a.group === 'bank_cash' && a.isPosting && (a.isActive || !(balances.get(a.id) ?? ZERO).isZero()))
      .map((a) => ({
        accountId: a.id,
        code: a.code,
        name: a.name,
        balance: (balances.get(a.id) ?? ZERO).toFixed(2),
        lastReconciled: books.reconciled.get(a.id) ?? null,
      })),
    receivables: bal('receivables'),
    payables: bal('payables', true),
    inputTax: bal('input_tax'),
    taxPayable: bal('tax_payable', true),
    months,
    cashTrend,
    topExpenses,
    otherExpenses,
    ageing: books.ageing,
    attention: {
      held,
      unallocated: Number(unallocated[0]?.count ?? 0),
      inTransit: transit ? (balances.get(transit.id) ?? ZERO).toFixed(2) : '0.00',
      openingBalanceEquity: bal('opening_balance_equity', true),
      drafts,
      lockedUntil,
      unlockedMonths,
      ...books.attention,
      ...(await payrollAttention(prisma)),
    },
  };
  ok(res, dto);
});

/** What phase 3 adds to Books › Home: bills, client ageing, reconciliations and depreciation. */
async function phaseThreeAttention(today: string, weekAhead: string) {
  const open = { in: ['approved', 'part_paid'] as ('approved' | 'part_paid')[] };
  const lastMonth = addDays(monthStart(today), -1).slice(0, 7);
  const [draftBills, billsOverdue, billsDueThisWeek, clients, suppliers, unregistered, recs, lastRun, assets] = await Promise.all([
    prisma.supplierBill.count({ where: { status: 'draft' } }),
    prisma.supplierBill.count({ where: { status: open, dueDate: { lt: dateFromIso(today) } } }),
    prisma.supplierBill.count({ where: { status: open, dueDate: { gte: dateFromIso(today), lte: dateFromIso(weekAhead) } } }),
    ageing(prisma, 'client', today),
    ageing(prisma, 'supplier', today),
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND l."debit" > 0 AND e."source" NOT IN ('asset_disposal', 'reversal')
        AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r."reversesId" = e."id")
        AND l."accountId" IN (SELECT "accountId" FROM asset_categories)
        AND NOT EXISTS (SELECT 1 FROM asset_ignored_lines i WHERE i."journalLineId" = l."id")
        AND l."debit" > COALESCE((SELECT SUM(f."cost") FROM fixed_assets f WHERE f."sourceLineId" = l."id"), 0)`,
    prisma.bankReconciliation.groupBy({ by: ['accountId'], where: { reopenedAt: null }, _max: { date: true } }),
    prisma.depreciationRun.findFirst({ orderBy: { month: 'desc' }, select: { month: true } }),
    prisma.fixedAsset.findFirst({ where: { status: 'active' }, orderBy: { purchaseDate: 'asc' }, select: { purchaseDate: true } }),
  ]);
  let depreciationDue: string | null = null;
  const firstPrepaid = await firstPrepaidMonth(prisma);
  if (assets || firstPrepaid || lastRun) {
    const firstAsset = assets ? addMonths(monthStart(isoDateOnly(assets.purchaseDate)), 1).slice(0, 7) : null;
    const first = [firstAsset, firstPrepaid].filter((m): m is string => Boolean(m)).sort()[0];
    const next = lastRun ? addMonths(isoDateOnly(lastRun.month), 1).slice(0, 7) : first;
    if (next && next <= lastMonth) depreciationDue = next;
  }
  // Monthly bills with nothing recorded for last month (only once the books cover it).
  let missingMonthly: { month: string; categories: string[] } | null = null;
  const settings = await prisma.ledgerSettings.findUnique({ where: { id: 1 }, select: { booksStartDate: true } });
  if (settings && isoDateOnly(settings.booksStartDate).slice(0, 7) <= lastMonth) {
    const from = dateFromIso(`${lastMonth}-01`);
    const to = dateFromIso(addDays(monthStart(today), -1));
    const missing = await prisma.expenseCategory.findMany({
      where: { isActive: true, monthly: true, expenses: { none: { status: { in: ['pending', 'approved'] }, transactionDate: { gte: from, lte: to } } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { name: true },
    });
    if (missing.length) missingMonthly = { month: lastMonth, categories: missing.map((m) => m.name) };
  }
  const ageingOf = (a: typeof clients) => ({ buckets: a.totals.buckets, other: a.totals.other, total: a.totals.total });
  return {
    ageing: { receivables: ageingOf(clients), payables: ageingOf(suppliers) },
    reconciled: new Map(recs.map((r) => [r.accountId, r._max.date ? isoDateOnly(r._max.date) : null])),
    attention: {
      draftBills,
      billsOverdue,
      billsDueThisWeek,
      clientsOver60: clients.rows.filter((r) => Number(r.buckets.d61_90) > 0 || Number(r.buckets.over_90) > 0).length,
      unregisteredAssets: Number(unregistered[0]?.n ?? 0),
      depreciationDue,
      missingMonthly,
    },
  };
}
