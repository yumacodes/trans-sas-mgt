import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  buildCashFlows,
  buildFinancialPosition,
  buildIncomeStatement,
  financialYearStart,
  monthEnd,
  monthsOf,
  periodLabel,
  previousPeriod,
  profitFrom,
  sameTimeLastYear,
  type StatementAccount,
  type Sums,
} from '../src/services/ledger-statements';
import { printAmount, renderLedgerPdf, statementPrintable } from '../src/services/ledger-pdf';

/**
 * The financial statements, from a random mix of entries like the ones the system posts.
 * The data is aggregated here exactly as the API's queries aggregate it, then the statements
 * must agree with each other and with the trial balance.
 */

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);

function acc(code: string, name: string, type: StatementAccount['type'], group: string, extra: Partial<StatementAccount> = {}): StatementAccount {
  const cashFlowClass = group === 'non_current_asset' && code !== '1090' ? 'investing' : group === 'non_current_liability' || ['3010', '3030', '3040'].includes(code) ? 'financing' : 'operating';
  return { id: `a${code}`, code, name, type, group, systemKey: null, cashFlowClass, isPosting: true, isActive: true, ...extra };
}

const ACCOUNTS: StatementAccount[] = [
  acc('1010', 'Office equipment', 'asset', 'non_current_asset'),
  acc('1090', 'Accumulated depreciation', 'asset', 'non_current_asset'),
  acc('1110', 'Inventory', 'asset', 'current_asset', { systemKey: 'inventory' }),
  acc('1120', 'Receivables', 'asset', 'current_asset', { systemKey: 'receivables' }),
  acc('1140', 'Input tax recoverable', 'asset', 'current_asset', { systemKey: 'input_tax' }),
  acc('1210', 'GCB Bank', 'asset', 'bank_cash'),
  acc('1230', 'Petty cash', 'asset', 'bank_cash'),
  acc('2010', 'Long-term loan', 'liability', 'non_current_liability'),
  acc('2110', 'Payables', 'liability', 'current_liability', { systemKey: 'payables' }),
  acc('2130', 'Salaries payable', 'liability', 'current_liability'),
  acc('2140', 'Corporate tax payable', 'liability', 'current_liability', { systemKey: 'corporate_tax_payable' }),
  acc('2150', 'PAYE payable', 'liability', 'current_liability'),
  acc('2170', 'VAT & levies payable', 'liability', 'current_liability', { systemKey: 'tax_payable' }),
  acc('3010', 'Stated capital', 'equity', 'equity'),
  acc('3030', 'Retained earnings', 'equity', 'equity', { systemKey: 'retained_earnings' }),
  acc('3090', 'Opening balance equity', 'equity', 'equity', { systemKey: 'opening_balance_equity' }),
  acc('4010', 'Sales', 'income', 'income', { systemKey: 'sales' }),
  acc('4020', 'Other income', 'income', 'income'),
  acc('5010', 'Cost of goods sold', 'cost_of_sales', 'cost_of_sales', { systemKey: 'cost_of_sales' }),
  acc('6010', 'Fuel', 'expense', 'expense'),
  acc('6080', 'Salaries', 'expense', 'expense'),
  acc('6210', 'Depreciation', 'expense', 'expense'),
  acc('6230', 'Income tax expense', 'expense', 'expense', { systemKey: 'income_tax' }),
];
const CASH = new Set(['a1210', 'a1230']);
const OBE = 'a3090';

type Line = { account: string; debit: Prisma.Decimal; credit: Prisma.Decimal };
type Entry = { date: string; opening: boolean; lines: Line[] };

const dr = (code: string, v: Prisma.Decimal): Line => ({ account: `a${code}`, debit: v, credit: ZERO });
const cr = (code: string, v: Prisma.Decimal): Line => ({ account: `a${code}`, debit: ZERO, credit: v });

/** Deterministic pseudo-random numbers, so a failure can be replayed. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function randomBooks(seed: number) {
  const rand = rng(seed);
  const money = (max: number) => D(Math.round((10 + rand() * max) * 100) / 100);
  const entries: Entry[] = [];
  // Opening balances on the books start date, against Opening balance equity.
  entries.push({
    date: '2025-01-01',
    opening: true,
    lines: [dr('1210', D(50000)), dr('1110', D(20000)), dr('1010', D(15000)), cr('2010', D(30000)), cr('3090', D(55000))],
  });
  for (let i = 0; i < 400; i++) {
    const day = Math.floor(rand() * 700);
    const date = addDays('2025-01-02', day);
    const k = Math.floor(rand() * 11);
    const v = money(5000);
    const tax = v.mul('0.219').toDecimalPlaces(2);
    const lines: Line[] =
      k === 0 ? [dr('1120', v.plus(tax)), cr('4010', v), cr('2170', tax)] // sale
      : k === 1 ? [dr('1210', v), cr('1120', v)] // payment received
      : k === 2 ? [dr('1110', v), dr('1140', tax), cr('2110', v.plus(tax))] // goods received
      : k === 3 ? [dr('5010', v), cr('1110', v)] // stock issued
      : k === 4 ? [dr('6010', v), cr('1230', v)] // expense from petty cash
      : k === 5 ? [dr('1230', v), cr('1210', v)] // bank to petty cash
      : k === 6 ? [dr('6080', v), cr('2130', v.mul('0.8').toDecimalPlaces(2)), cr('2150', v.minus(v.mul('0.8').toDecimalPlaces(2)))] // salaries
      : k === 7 ? [dr('2130', v.div(2).toDecimalPlaces(2)), cr('1210', v.div(2).toDecimalPlaces(2))] // salaries paid
      : k === 8 ? [dr('6210', v.div(10).toDecimalPlaces(2)), cr('1090', v.div(10).toDecimalPlaces(2))] // depreciation
      : k === 9 ? [dr('1010', v), cr('1210', v)] // equipment bought
      : [dr('2110', v.div(2).toDecimalPlaces(2)), cr('1210', v.div(2).toDecimalPlaces(2))]; // supplier paid
    entries.push({ date, opening: false, lines });
  }
  entries.push({ date: '2025-12-31', opening: false, lines: [dr('6230', D(4000)), cr('2140', D(4000))] });
  entries.push({ date: '2026-02-10', opening: false, lines: [dr('2140', D(4000)), cr('1210', D(4000))] });
  entries.push({ date: '2025-06-01', opening: false, lines: [dr('1210', D(25000)), cr('3010', D(25000))] });
  entries.push({ date: '2025-07-15', opening: false, lines: [dr('1210', D(700)), cr('4020', D(700))] });
  // Stock counted in later, against Opening balance equity: an opening adjustment.
  entries.push({ date: '2025-03-03', opening: false, lines: [dr('1110', D(1200)), cr('3090', D(1200))] });
  for (const e of entries) {
    const debit = e.lines.reduce((s, l) => s.plus(l.debit), ZERO);
    const credit = e.lines.reduce((s, l) => s.plus(l.credit), ZERO);
    if (!debit.eq(credit)) throw new Error('unbalanced test entry');
  }
  return entries;
}

// The API's queries, in memory.
const isOpening = (e: Entry) => e.opening || e.lines.some((l) => l.account === OBE);

function sums(entries: Entry[], from?: string, to?: string): Sums {
  const out = new Map<string, Prisma.Decimal>();
  for (const e of entries) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    for (const l of e.lines) out.set(l.account, (out.get(l.account) ?? ZERO).plus(l.debit).minus(l.credit));
  }
  return out;
}

function cashColumn(entries: Entry[], from: string, to: string) {
  const flows = new Map<string, Prisma.Decimal>();
  const movements = new Map<string, Prisma.Decimal>();
  let openingCash = ZERO;
  let closingCash = ZERO;
  for (const e of entries) {
    if (e.date > to) continue;
    const cash = e.lines.filter((l) => CASH.has(l.account)).reduce((s, l) => s.plus(l.debit).minus(l.credit), ZERO);
    closingCash = closingCash.plus(cash);
    if (e.date < from || isOpening(e)) openingCash = openingCash.plus(cash);
    if (e.date < from || isOpening(e)) continue;
    const touchesCash = e.lines.some((l) => CASH.has(l.account));
    for (const l of e.lines) {
      movements.set(l.account, (movements.get(l.account) ?? ZERO).plus(l.debit).minus(l.credit));
      if (touchesCash && !CASH.has(l.account)) flows.set(l.account, (flows.get(l.account) ?? ZERO).plus(l.credit).minus(l.debit));
    }
  }
  return { key: 'c', label: periodLabel(from, to), dateFrom: from, dateTo: to, flows, movements, openingCash, closingCash };
}

const value = (rows: { key: string; values: (string | null)[] }[], key: string, i = 0) => {
  const r = rows.find((x) => x.key === key);
  if (!r) throw new Error(`row ${key} missing`);
  return D(r.values[i] ?? 0);
};

function position(entries: Entry[], asAt: string, startMonth: number) {
  const yearStart = financialYearStart(asAt, startMonth);
  return buildFinancialPosition({
    accounts: ACCOUNTS,
    showEmpty: false,
    columns: [
      {
        key: 'current',
        label: asAt,
        asAt,
        balances: sums(entries, undefined, asAt),
        profitThisYear: profitFrom(ACCOUNTS, sums(entries, yearStart, asAt)),
        profitEarlierYears: profitFrom(ACCOUNTS, sums(entries, undefined, addDays(yearStart, -1))),
      },
    ],
  });
}

describe('financial statements from a random mix of entries', () => {
  for (const seed of [1, 7, 42, 2026]) {
    for (const startMonth of [1, 4]) {
      it(`agree with each other at every month end (seed ${seed}, year starting in month ${startMonth})`, () => {
        const entries = randomBooks(seed);
        for (const { dateTo: asAt } of monthsOf('2025-01-01', '2026-11-30')) {
          // Trial balance: debits equal credits.
          const all = sums(entries, undefined, asAt);
          expect([...all.values()].reduce((s, v) => s.plus(v), ZERO).toFixed(2)).toBe('0.00');

          // Statement of Financial Position balances.
          const fp = position(entries, asAt, startMonth);
          expect(fp.checks[0]!.ok, `${asAt}: ${fp.checks[0]!.detail}`).toBe(true);

          // Its profit for the year is the Income Statement's net profit for the same dates.
          const yearStart = financialYearStart(asAt, startMonth);
          const from = yearStart < '2025-01-01' ? '2025-01-01' : yearStart;
          const is = buildIncomeStatement({
            accounts: ACCOUNTS,
            columns: [{ key: 'current', label: '', dateFrom: from, dateTo: asAt, sums: sums(entries, from, asAt) }],
            change: false,
            showEmpty: false,
            taxRate: D(25),
          });
          expect(value(is.rows, 'net-profit').toFixed(2)).toBe(value(fp.rows, 'profit-year').toFixed(2));

          // Cash flows tie to the cash and bank balances, by both methods.
          const cf = buildCashFlows({ accounts: ACCOUNTS, columns: [cashColumn(entries, from, asAt)], change: false });
          expect(cf.checks[0]!.ok, `${asAt}: ${cf.checks[0]!.detail}`).toBe(true);
          expect(value(cf.rows, 'closing-cash').toFixed(2)).toBe(value(fp.rows, 'total-cash').toFixed(2));
          expect(value(cf.reconciliation, 'r-total').toFixed(2)).toBe(value(cf.rows, 'total-operating').toFixed(2));
          const explained = cf.reconciliation.filter((r) => r.key !== 'r-total').reduce((s, r) => s.plus(D(r.values[0] ?? 0)), ZERO);
          expect(explained.toFixed(2)).toBe(value(cf.rows, 'total-operating').toFixed(2));
        }
      });
    }
  }

  it('moves an earlier year’s profit into Retained earnings brought forward', () => {
    const entries = randomBooks(3);
    const fp = position(entries, '2026-06-30', 1);
    const profit2025 = profitFrom(ACCOUNTS, sums(entries, '2025-01-01', '2025-12-31'));
    expect(value(fp.rows, 'retained').toFixed(2)).toBe(profit2025.toFixed(2));
  });

  it('leaves transfers between the company’s own accounts out of the cash flows', () => {
    const entries: Entry[] = [
      { date: '2026-01-01', opening: true, lines: [dr('1210', D(1000)), cr('3090', D(1000))] },
      { date: '2026-02-01', opening: false, lines: [dr('1230', D(300)), cr('1210', D(300))] },
    ];
    const cf = buildCashFlows({ accounts: ACCOUNTS, columns: [cashColumn(entries, '2026-01-01', '2026-12-31')], change: false });
    expect(value(cf.rows, 'net-change').toFixed(2)).toBe('0.00');
    expect(value(cf.rows, 'opening-cash').toFixed(2)).toBe('1000.00');
    expect(cf.rows.filter((r) => r.kind === 'line' && r.key !== 'opening-cash')).toHaveLength(0);
  });

  it('groups operating cash by who was paid, and lists each account under a group', () => {
    const entries: Entry[] = [
      { date: '2026-03-01', opening: false, lines: [dr('1210', D(500)), cr('1120', D(500))] },
      { date: '2026-03-02', opening: false, lines: [dr('2110', D(200)), cr('1210', D(200))] },
      { date: '2026-03-03', opening: false, lines: [dr('6010', D(50)), dr('6080', D(70)), cr('1230', D(120))] },
    ];
    const cf = buildCashFlows({ accounts: ACCOUNTS, columns: [cashColumn(entries, '2026-03-01', '2026-03-31')], change: false });
    expect(value(cf.rows, 'customers').toFixed(2)).toBe('500.00');
    expect(value(cf.rows, 'suppliers').toFixed(2)).toBe('-200.00');
    expect(value(cf.rows, 'expenses').toFixed(2)).toBe('-120.00');
    expect(cf.rows.filter((r) => r.kind === 'detail').map((r) => r.label)).toEqual(['Fuel', 'Salaries']);
  });
});

describe('the Income Statement', () => {
  const entries: Entry[] = [
    { date: '2026-03-01', opening: false, lines: [dr('1120', D(1219)), cr('4010', D(1000)), cr('2170', D(219))] },
    { date: '2026-03-02', opening: false, lines: [dr('5010', D(400)), cr('1110', D(400))] },
    { date: '2026-03-03', opening: false, lines: [dr('6010', D(100)), cr('1230', D(100))] },
  ];
  const build = (list: Entry[]) =>
    buildIncomeStatement({
      accounts: ACCOUNTS,
      columns: [{ key: 'current', label: '', dateFrom: '2026-03-01', dateTo: '2026-03-31', sums: sums(list, '2026-03-01', '2026-03-31') }],
      change: false,
      showEmpty: false,
      taxRate: D(25),
    });

  it('works down from revenue to net profit, with tax below operating profit', () => {
    const is = build(entries);
    expect(value(is.rows, 'net-revenue').toFixed(2)).toBe('1000.00');
    expect(value(is.rows, 'gross-profit').toFixed(2)).toBe('600.00');
    expect(value(is.rows, 'gross-margin').toFixed(1)).toBe('60.0');
    expect(value(is.rows, 'operating-profit').toFixed(2)).toBe('500.00');
    const keys = is.rows.map((r) => r.key);
    expect(keys.indexOf('income-tax')).toBeGreaterThan(keys.indexOf('operating-profit'));
    expect(is.rows.some((r) => r.label === 'Income tax expense' && keys.indexOf(r.key) < keys.indexOf('operating-profit'))).toBe(false);
  });

  it('estimates corporate tax only while none is posted, and never deducts the estimate', () => {
    const open = build(entries);
    expect(value(open.rows, 'tax-estimate').toFixed(2)).toBe('125.00');
    expect(value(open.rows, 'net-profit').toFixed(2)).toBe('500.00');
    const provided = build([...entries, { date: '2026-03-31', opening: false, lines: [dr('6230', D(125)), cr('2140', D(125))] }]);
    expect(provided.rows.some((r) => r.key === 'tax-estimate')).toBe(false);
    expect(value(provided.rows, 'net-profit').toFixed(2)).toBe('375.00');
  });

  it('adds a change column against the comparison period', () => {
    const is = buildIncomeStatement({
      accounts: ACCOUNTS,
      columns: [
        { key: 'current', label: 'Mar 2026', dateFrom: '2026-03-01', dateTo: '2026-03-31', sums: sums(entries, '2026-03-01', '2026-03-31') },
        { key: 'comparison', label: 'Feb 2026', dateFrom: '2026-02-01', dateTo: '2026-02-28', sums: new Map() },
      ],
      change: true,
      showEmpty: false,
      taxRate: D(25),
    });
    expect(is.columns.map((c) => c.key)).toEqual(['current', 'comparison', 'change']);
    expect(value(is.rows, 'net-revenue', 2).toFixed(2)).toBe('1000.00');
  });
});

describe('statement periods', () => {
  it('compares whole months with the same number of months before', () => {
    expect(previousPeriod('2026-04-01', '2026-06-30')).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-03-31' });
    expect(previousPeriod('2026-03-01', '2026-03-31')).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
  });

  it('compares other periods with the same number of days before', () => {
    expect(previousPeriod('2026-03-10', '2026-03-19')).toEqual({ dateFrom: '2026-02-28', dateTo: '2026-03-09' });
  });

  it('finds the same time last year, keeping month ends', () => {
    expect(sameTimeLastYear('2024-02-01', '2024-02-29')).toEqual({ dateFrom: '2023-02-01', dateTo: '2023-02-28' });
    expect(sameTimeLastYear('2026-01-01', '2026-06-30')).toEqual({ dateFrom: '2025-01-01', dateTo: '2025-06-30' });
  });

  it('finds the start of the financial year', () => {
    expect(financialYearStart('2026-03-15', 1)).toBe('2026-01-01');
    expect(financialYearStart('2026-03-15', 4)).toBe('2025-04-01');
    expect(financialYearStart('2026-04-01', 4)).toBe('2026-04-01');
  });

  it('labels periods the way they are spoken', () => {
    expect(periodLabel('2026-01-01', '2026-12-31')).toBe('2026');
    expect(periodLabel('2026-03-01', '2026-03-31')).toBe('Mar 2026');
    expect(periodLabel('2026-01-01', '2026-03-31')).toBe('Jan–Mar 2026');
    expect(periodLabel('2026-03-05', '2026-03-20')).toBe('5 Mar 2026 – 20 Mar 2026');
    expect(monthEnd('2028-02-10')).toBe('2028-02-29');
  });
});

describe('printed statements', () => {
  it('prints negatives in brackets and zero as a dash', () => {
    expect(printAmount('-1234.5')).toBe('(1,234.50)');
    expect(printAmount('0.00')).toBe('-');
    expect(printAmount(null)).toBe('');
  });

  it('renders a statement as a PDF', async () => {
    const entries = randomBooks(9);
    const fp = position(entries, '2026-06-30', 1);
    const pdf = await renderLedgerPdf(
      statementPrintable({
        kind: 'financial_position',
        title: 'Statement of Financial Position',
        period: 'As at 30 June 2026',
        branchName: null,
        columns: fp.columns,
        rows: fp.rows,
        checks: fp.checks,
        notes: fp.notes,
        taxEstimate: null,
        reconciliation: null,
        generatedAt: '2026-07-01T09:00:00.000Z',
      }),
      { name: 'Test Company', lines: ['Accra'] },
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
