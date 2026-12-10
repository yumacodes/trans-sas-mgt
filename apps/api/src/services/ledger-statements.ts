import { Prisma } from '@prisma/client';
import type {
  CashFlowClass,
  LedgerAccountType,
  LedgerGroup,
  StatementCheckDto,
  StatementColumnDto,
  StatementRowDto,
} from '@tsm/shared';

/**
 * The financial statements, built from posted journal lines.
 *
 * Everything here is arithmetic over per-account sums (debit minus credit) that the caller
 * fetched, so the statements can be tested without a database and always agree with the
 * Trial Balance: they are the same numbers arranged differently.
 */

export type Decimal = Prisma.Decimal;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
export const ZERO = new Prisma.Decimal(0);
const str = (v: Decimal) => v.toFixed(2);

export interface StatementAccount {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  group: LedgerGroup | string;
  systemKey: string | null;
  cashFlowClass: CashFlowClass | string;
  isPosting: boolean;
  isActive: boolean;
}

/** Debit minus credit per account id. */
export type Sums = Map<string, Decimal>;

const isIncomeStatement = (type: LedgerAccountType) => type === 'income' || type === 'cost_of_sales' || type === 'expense';
const creditNormal = (type: LedgerAccountType) => type === 'liability' || type === 'equity' || type === 'income';
/** An account's amount as it is read: income, liabilities and equity positive when in credit. */
const natural = (account: StatementAccount, sums: Sums) => {
  const v = sums.get(account.id) ?? ZERO;
  return creditNormal(account.type) ? v.neg() : v;
};

/** Profit (income less costs) from a set of sums: income credits less cost and expense debits. */
export function profitFrom(accounts: StatementAccount[], sums: Sums) {
  return accounts.filter((a) => isIncomeStatement(a.type)).reduce((s, a) => s.minus(sums.get(a.id) ?? ZERO), ZERO);
}

const byCode = (a: StatementAccount, b: StatementAccount) => a.code.localeCompare(b.code);

// ── Dates ──────────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return { y, m, d };
};
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

export const addDays = (iso: string, n: number) => {
  const { y, m, d } = parts(iso);
  return toIso(utc(y, m, d + n));
};
/** Same day n months away, kept inside the month (31 Mar less a month is 28/29 Feb). */
export const addMonths = (iso: string, n: number) => {
  const { y, m, d } = parts(iso);
  const first = utc(y, m + n, 1);
  const last = utc(first.getUTCFullYear(), first.getUTCMonth() + 2, 0).getUTCDate();
  return toIso(utc(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, last)));
};
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
export const monthEnd = (iso: string) => {
  const { y, m } = parts(iso);
  return toIso(utc(y, m + 1, 0));
};
const isMonthStart = (iso: string) => iso.endsWith('-01');
const isMonthEnd = (iso: string) => monthEnd(iso) === iso;
const monthsBetween = (from: string, to: string) => {
  const a = parts(from);
  const b = parts(to);
  return (b.y - a.y) * 12 + (b.m - a.m) + 1;
};

/** First day of the financial year that contains the date. */
export function financialYearStart(iso: string, startMonth: number) {
  const { y, m } = parts(iso);
  const year = m >= startMonth ? y : y - 1;
  return toIso(utc(year, startMonth, 1));
}

/** The period before, of the same length: whole months stay whole months. */
export function previousPeriod(from: string, to: string) {
  if (isMonthStart(from) && isMonthEnd(to)) {
    const n = monthsBetween(from, to);
    return { dateFrom: addMonths(from, -n), dateTo: monthEnd(addMonths(from, -1)) };
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  const dateTo = addDays(from, -1);
  return { dateFrom: addDays(dateTo, -days), dateTo };
}

export function sameTimeLastYear(from: string, to: string) {
  return { dateFrom: addMonths(from, -12), dateTo: isMonthEnd(to) ? monthEnd(addMonths(to, -12)) : addMonths(to, -12) };
}

/** Months of a period, as [first day, last day] clipped to the period. */
export function monthsOf(from: string, to: string) {
  const out: { dateFrom: string; dateTo: string }[] = [];
  for (let start = monthStart(from); start <= to; start = addMonths(start, 1)) {
    out.push({ dateFrom: start < from ? from : start, dateTo: monthEnd(start) > to ? to : monthEnd(start) });
  }
  return out;
}

export const longDate = (iso: string) => {
  const { y, m, d } = parts(iso);
  return `${d} ${LONG_MONTHS[m - 1]} ${y}`;
};
const shortDate = (iso: string) => {
  const { y, m, d } = parts(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

/** A short column heading for a period: "2026", "Mar 2026", "Jan–Mar 2026", or the dates. */
export function periodLabel(from: string, to: string) {
  const a = parts(from);
  const b = parts(to);
  if (isMonthStart(from) && isMonthEnd(to)) {
    if (a.y === b.y && a.m === 1 && b.m === 12) return String(a.y);
    if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m - 1]} ${a.y}`;
    if (a.y === b.y) return `${MONTHS[a.m - 1]}–${MONTHS[b.m - 1]} ${a.y}`;
    return `${MONTHS[a.m - 1]} ${a.y}–${MONTHS[b.m - 1]} ${b.y}`;
  }
  return `${shortDate(from)} – ${shortDate(to)}`;
}
export const periodWords = (from: string, to: string) => `${longDate(from)} to ${longDate(to)}`;

// ── Rows ───────────────────────────────────────────────────────────────────────

function row(key: string, label: string, kind: StatementRowDto['kind'], values: (Decimal | null)[], extra: Partial<StatementRowDto> = {}): StatementRowDto {
  return { key, label, kind, values: values.map((v) => (v === null ? null : str(v))), accountId: null, breakdown: null, warning: false, ...extra };
}

/** Adds a difference column (first minus second) to every row with amounts. */
function withChange(rows: StatementRowDto[]) {
  return rows.map((r) => {
    const [a, b] = r.values;
    const change = r.kind === 'ratio' || r.kind === 'heading' || a === null || a === undefined || b === null || b === undefined ? null : D(a).minus(D(b)).toFixed(2);
    return { ...r, values: [...r.values, change] };
  });
}

const changeColumn = (): StatementColumnDto => ({ key: 'change', label: 'Change', dateFrom: null, dateTo: null, isChange: true });

const sum = (values: Decimal[][], i: number) => values.reduce((s, v) => s.plus(v[i] ?? ZERO), ZERO);
const add = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.plus(b[i] ?? ZERO));
const sub = (a: Decimal[], b: Decimal[]) => a.map((v, i) => v.minus(b[i] ?? ZERO));

/** Account lines for a section, leaving out accounts with nothing in any column. */
function accountLines(accounts: StatementAccount[], columns: Sums[], showEmpty: boolean, valueOf: (a: StatementAccount, s: Sums) => Decimal) {
  const lines = accounts
    .sort(byCode)
    .map((a) => ({ account: a, values: columns.map((s) => valueOf(a, s)) }))
    .filter((l) => (showEmpty && l.account.isActive && l.account.isPosting) || l.values.some((v) => !v.isZero()));
  const totals = columns.map((_, i) => sum(lines.map((l) => l.values), i));
  return { lines, totals };
}

// ── Income Statement ───────────────────────────────────────────────────────────

export interface PeriodColumn {
  key: string;
  label: string;
  dateFrom: string;
  dateTo: string;
  sums: Sums;
}

export function buildIncomeStatement(input: {
  accounts: StatementAccount[];
  columns: PeriodColumn[];
  /** Add a Change column (first column less the second). */
  change: boolean;
  showEmpty: boolean;
  /** Percent. */
  taxRate: Decimal;
}) {
  const { accounts, columns, showEmpty } = input;
  const sums = columns.map((c) => c.sums);
  const pick = (f: (a: StatementAccount) => boolean) => accounts.filter(f);
  const taxAccount = accounts.find((a) => a.systemKey === 'income_tax') ?? null;
  const line = (a: StatementAccount, values: Decimal[]) =>
    row(`a-${a.id}`, a.name, 'line', values, { accountId: a.id });

  const revenue = accountLines(pick((a) => a.type === 'income'), sums, showEmpty, natural);
  const cost = accountLines(pick((a) => a.type === 'cost_of_sales'), sums, showEmpty, natural);
  const expenses = accountLines(pick((a) => a.type === 'expense' && a.id !== taxAccount?.id), sums, showEmpty, natural);
  const tax = sums.map((s) => (taxAccount ? natural(taxAccount, s) : ZERO));

  const gross = sub(revenue.totals, cost.totals);
  const operating = sub(gross, expenses.totals);
  const net = sub(operating, tax);
  const margin = gross.map((g, i) => (revenue.totals[i]!.isZero() ? null : g.div(revenue.totals[i]!).mul(100)));
  const estimate = operating.map((op, i) =>
    tax[i]!.isZero() && op.gt(0) && input.taxRate.gt(0) ? op.mul(input.taxRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : null,
  );

  const rows: StatementRowDto[] = [
    row('h-revenue', 'Revenue', 'heading', []),
    ...revenue.lines.map((l) => line(l.account, l.values)),
    row('net-revenue', 'Net revenue', 'subtotal', revenue.totals),
    row('h-cost', 'Cost of sales', 'heading', []),
    ...cost.lines.map((l) => line(l.account, l.values)),
    row('total-cost', 'Total cost of sales', 'subtotal', cost.totals),
    row('gross-profit', 'Gross profit', 'total', gross),
    row('gross-margin', 'Gross margin', 'ratio', margin),
    row('h-expenses', 'Operating expenses', 'heading', []),
    ...expenses.lines.map((l) => line(l.account, l.values)),
    row('total-expenses', 'Total operating expenses', 'subtotal', expenses.totals),
    row('operating-profit', 'Operating profit (loss) before tax', 'total', operating),
    row('income-tax', taxAccount?.name ?? 'Income tax expense', 'line', tax, { accountId: taxAccount?.id ?? null }),
  ];
  if (estimate.some((e) => e !== null)) {
    rows.push(row('tax-estimate', `Estimated corporate tax at ${input.taxRate.toFixed(0)}% (not posted)`, 'estimate', estimate));
  }
  rows.push(row('net-profit', 'Net profit (loss)', 'total', net));

  const columnsDto: StatementColumnDto[] = columns.map((c) => ({ key: c.key, label: c.label, dateFrom: c.dateFrom, dateTo: c.dateTo }));
  const notes = [
    'Amounts are in Ghana cedis (GHS), from posted journal entries only. Drafts and held entries are left out.',
    'Sales are shown without tax. Tax collected on sales is owed to GRA and sits in the Statement of Financial Position.',
  ];
  if (estimate[0]) {
    notes.push(`No corporate tax is posted for this period. The estimate at ${input.taxRate.toFixed(0)}% is not in the books and not deducted from net profit.`);
  }
  return {
    columns: input.change ? [...columnsDto, changeColumn()] : columnsDto,
    rows: input.change ? withChange(rows) : rows,
    notes,
    netProfit: net,
    operatingProfit: operating,
    netRevenue: revenue.totals,
    grossProfit: gross,
    operatingExpenses: expenses.totals,
    margin,
    taxEstimate: estimate[0] ?? null,
  };
}

// ── Statement of Financial Position ────────────────────────────────────────────

export interface PositionColumn {
  key: string;
  label: string;
  asAt: string;
  /** Balances up to and including the date. */
  balances: Sums;
  /** Profit from the start of the financial year to the date. */
  profitThisYear: Decimal;
  /** Profit of every earlier financial year, not yet in Retained earnings. */
  profitEarlierYears: Decimal;
}

export function buildFinancialPosition(input: { accounts: StatementAccount[]; columns: PositionColumn[]; showEmpty: boolean }) {
  const { accounts, columns, showEmpty } = input;
  const balances = columns.map((c) => c.balances);
  const group = (g: string, extra: (a: StatementAccount) => boolean = () => true) =>
    accountLines(accounts.filter((a) => a.group === g && extra(a)), balances, showEmpty, natural);
  const retained = accounts.find((a) => a.systemKey === 'retained_earnings') ?? null;
  const line = (a: StatementAccount, values: Decimal[]) =>
    row(`a-${a.id}`, a.name, 'line', values, {
      accountId: a.id,
      breakdown: a.systemKey === 'receivables' ? 'receivables' : a.systemKey === 'payables' ? 'payables' : null,
      warning: a.systemKey === 'opening_balance_equity' && values.some((v) => !v.isZero()),
    });

  const nonCurrent = group('non_current_asset');
  const current = group('current_asset');
  const cash = group('bank_cash');
  const totalCurrent = add(current.totals, cash.totals);
  const totalAssets = add(nonCurrent.totals, totalCurrent);

  const ncl = group('non_current_liability');
  const cl = group('current_liability');
  const totalLiabilities = add(ncl.totals, cl.totals);
  const equity = group('equity', (a) => a.id !== retained?.id);
  const retainedValues = columns.map((c, i) => (retained ? natural(retained, balances[i]!) : ZERO).plus(c.profitEarlierYears));
  const profitValues = columns.map((c) => c.profitThisYear);
  const totalEquity = add(add(equity.totals, retainedValues), profitValues);
  const totalEquityAndLiabilities = add(totalEquity, totalLiabilities);

  const rows: StatementRowDto[] = [
    row('h-assets', 'Assets', 'heading', []),
    row('h-nca', 'Non-current assets', 'heading', []),
    ...nonCurrent.lines.map((l) => line(l.account, l.values)),
    row('total-nca', 'Total non-current assets', 'subtotal', nonCurrent.totals),
    row('h-ca', 'Current assets', 'heading', []),
    ...current.lines.map((l) => line(l.account, l.values)),
    row('h-cash', 'Cash and cash equivalents', 'heading', []),
    ...cash.lines.map((l) => line(l.account, l.values)),
    row('total-cash', 'Total cash and cash equivalents', 'subtotal', cash.totals),
    row('total-ca', 'Total current assets', 'subtotal', totalCurrent),
    row('total-assets', 'Total assets', 'total', totalAssets),
    row('h-el', 'Equity and liabilities', 'heading', []),
    row('h-ncl', 'Non-current liabilities', 'heading', []),
    ...ncl.lines.map((l) => line(l.account, l.values)),
    row('total-ncl', 'Total non-current liabilities', 'subtotal', ncl.totals),
    row('h-cl', 'Current liabilities', 'heading', []),
    ...cl.lines.map((l) => line(l.account, l.values)),
    row('total-cl', 'Total current liabilities', 'subtotal', cl.totals),
    row('total-liabilities', 'Total liabilities', 'subtotal', totalLiabilities),
    row('h-equity', 'Equity', 'heading', []),
    ...equity.lines.map((l) => line(l.account, l.values)),
    row('retained', 'Retained earnings brought forward', 'line', retainedValues, { accountId: retained?.id ?? null }),
    row('profit-year', 'Profit (loss) for the year', 'line', profitValues),
    row('total-equity', 'Total equity', 'subtotal', totalEquity),
    row('total-el', 'Total equity and liabilities', 'total', totalEquityAndLiabilities),
  ];
  const checks: StatementCheckDto[] = columns.map((c, i) => {
    const diff = totalAssets[i]!.minus(totalEquityAndLiabilities[i]!);
    return {
      label: `Balances as at ${longDate(c.asAt)}`,
      ok: diff.isZero(),
      detail: diff.isZero()
        ? 'Total assets equal total equity and liabilities.'
        : `Total assets differ from equity and liabilities by GHS ${diff.abs().toFixed(2)}.`,
    };
  });
  const obe = accounts.find((a) => a.systemKey === 'opening_balance_equity');
  const obeValue = obe ? natural(obe, balances[0]!) : ZERO;
  const notes = [
    'Amounts are in Ghana cedis (GHS), from posted journal entries only.',
    'Profit for the year runs from the start of the financial year to the date. Profit of earlier years is included in Retained earnings brought forward, so no closing entry is needed.',
  ];
  if (!obeValue.isZero()) {
    notes.push(`Opening balance equity is GHS ${obeValue.toFixed(2)}. It should be zero once the opening balances are complete: move it with a journal to the account it belongs to.`);
  }
  return {
    columns: columns.map((c): StatementColumnDto => ({ key: c.key, label: c.label, dateFrom: null, dateTo: c.asAt })),
    rows,
    checks,
    notes,
    totalAssets,
    totalEquityAndLiabilities,
  };
}

// ── Statement of Cash Flows (direct method) ────────────────────────────────────

export interface CashColumn {
  key: string;
  label: string;
  dateFrom: string;
  dateTo: string;
  /**
   * Credit minus debit, per non-cash account, over the entries in the period that touch a
   * cash or bank account. In a balanced entry these add up to the entry's change in cash,
   * so each line is exactly the cash it brought in (positive) or paid out (negative).
   */
  flows: Sums;
  openingCash: Decimal;
  closingCash: Decimal;
  /** Debit minus credit per account over every posted entry in the period (for the reconciliation). */
  movements: Sums;
}

type FlowLine = { key: string; label: string; accounts: StatementAccount[] };

const OPERATING_LINES: { key: string; label: string; match: (a: StatementAccount) => boolean }[] = [
  { key: 'customers', label: 'Received from customers', match: (a) => a.systemKey === 'receivables' || a.systemKey === 'sales' },
  { key: 'other-income', label: 'Other income received', match: (a) => a.type === 'income' },
  {
    key: 'suppliers',
    label: 'Paid to suppliers',
    match: (a) => ['payables', 'inventory', 'stock_in_transit', 'input_tax'].includes(a.systemKey ?? '') || a.type === 'cost_of_sales',
  },
  { key: 'taxes', label: 'Taxes paid', match: (a) => ['income_tax', 'corporate_tax_payable', 'tax_payable'].includes(a.systemKey ?? '') },
  { key: 'expenses', label: 'Paid for operating expenses', match: (a) => a.type === 'expense' },
];

const flowClass = (a: StatementAccount): CashFlowClass =>
  a.cashFlowClass === 'investing' || a.cashFlowClass === 'financing' ? a.cashFlowClass : 'operating';

export function buildCashFlows(input: { accounts: StatementAccount[]; columns: CashColumn[]; change: boolean }) {
  const { columns } = input;
  const nonCash = input.accounts.filter((a) => a.group !== 'bank_cash');
  const flows = columns.map((c) => c.flows);
  const active = nonCash.filter((a) => flows.some((f) => !(f.get(a.id) ?? ZERO).isZero())).sort(byCode);

  const sections = (['operating', 'investing', 'financing'] as const).map((cls) => {
    const inClass = active.filter((a) => flowClass(a) === cls);
    const lines: FlowLine[] = [];
    const rest = [...inClass];
    if (cls === 'operating') {
      for (const def of OPERATING_LINES) {
        const matched = rest.filter(def.match);
        if (matched.length) lines.push({ key: def.key, label: def.label, accounts: matched });
        for (const m of matched) rest.splice(rest.indexOf(m), 1);
      }
    }
    for (const a of rest) lines.push({ key: `a-${a.id}`, label: a.name, accounts: [a] });
    const lineRows = lines.flatMap((l) => {
      const values = flows.map((f) => l.accounts.reduce((s, a) => s.plus(f.get(a.id) ?? ZERO), ZERO));
      const head = row(l.key, l.label, 'line', values, { accountId: l.accounts.length === 1 ? l.accounts[0]!.id : null });
      if (l.accounts.length === 1) return [head];
      return [
        head,
        ...l.accounts.map((a) => row(`${l.key}-${a.id}`, a.name, 'detail', flows.map((f) => f.get(a.id) ?? ZERO), { accountId: a.id })),
      ];
    });
    const totals = flows.map((f) => inClass.reduce((s, a) => s.plus(f.get(a.id) ?? ZERO), ZERO));
    return { cls, lineRows, totals };
  });

  const LABELS = {
    operating: ['Operating activities', 'Net cash from operating activities'],
    investing: ['Investing activities', 'Net cash from investing activities'],
    financing: ['Financing activities', 'Net cash from financing activities'],
  } as const;
  const net = sections.reduce((acc, s) => add(acc, s.totals), columns.map(() => ZERO));
  const opening = columns.map((c) => c.openingCash);
  const closing = columns.map((c) => c.closingCash);

  const rows: StatementRowDto[] = [
    ...sections.flatMap((s) => [
      row(`h-${s.cls}`, LABELS[s.cls][0], 'heading', []),
      ...s.lineRows,
      row(`total-${s.cls}`, LABELS[s.cls][1], 'subtotal', s.totals),
    ]),
    row('net-change', 'Net change in cash', 'total', net),
    row('opening-cash', 'Cash at the start of the period', 'line', opening),
    row('closing-cash', 'Cash at the end of the period', 'total', closing),
  ];
  const checks: StatementCheckDto[] = columns.map((c, i) => {
    const diff = opening[i]!.plus(net[i]!).minus(closing[i]!);
    return {
      label: `Ties to cash and bank, ${periodLabel(c.dateFrom, c.dateTo)}`,
      ok: diff.isZero(),
      detail: diff.isZero()
        ? 'Opening cash plus the net change equals the cash and bank balances at the end of the period.'
        : `Opening cash plus the net change is GHS ${diff.abs().toFixed(2)} away from the closing cash and bank balances.`,
    };
  });

  // Indirect method, as a check: profit, adjusted for what moved on operating balances.
  const operatingTotals = sections[0]!.totals;
  const profit = columns.map((c) => profitFrom(input.accounts, c.movements));
  const balanceAccounts = nonCash
    .filter((a) => !isIncomeStatement(a.type) && flowClass(a) === 'operating')
    .filter((a) => columns.some((c) => !(c.movements.get(a.id) ?? ZERO).isZero()))
    .sort(byCode);
  const adjustments = balanceAccounts.map((a) => ({ a, values: columns.map((c) => (c.movements.get(a.id) ?? ZERO).neg()) }));
  const explained = adjustments.reduce((acc, x) => add(acc, x.values), profit);
  const unexplained = sub(operatingTotals, explained);
  let reconciliation: StatementRowDto[] = [
    row('r-profit', 'Profit (loss) for the period', 'line', profit),
    ...adjustments.map((x) =>
      row(`r-${x.a.id}`, `${x.a.type === 'asset' ? '(Increase) / decrease' : 'Increase / (decrease)'} in ${x.a.name}`, 'line', x.values, {
        accountId: x.a.id,
      }),
    ),
  ];
  if (unexplained.some((v) => !v.isZero())) {
    reconciliation.push(row('r-noncash', 'Non-cash entries shared with investing or financing accounts', 'line', unexplained));
  }
  reconciliation.push(row('r-total', 'Net cash from operating activities', 'total', operatingTotals));

  const columnsDto: StatementColumnDto[] = columns.map((c) => ({ key: c.key, label: c.label, dateFrom: c.dateFrom, dateTo: c.dateTo }));
  if (input.change) reconciliation = withChange(reconciliation);
  return {
    columns: input.change ? [...columnsDto, changeColumn()] : columnsDto,
    rows: input.change ? withChange(rows) : rows,
    checks,
    reconciliation,
    notes: [
      'Direct method: each amount is money that actually came into or went out of a cash or bank account, grouped by the account on the other side of the entry.',
      'Transfers between the company’s own bank and cash accounts are not cash flows and are left out.',
      'An account’s activity (operating, investing or financing) is set on the account in the Chart of Accounts.',
    ],
  };
}
