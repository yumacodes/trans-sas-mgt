import { describe, expect, it, vi } from 'vitest';
import { ageingBucket } from '@tsm/shared';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }));

const { allocationBase, billStatusFor, billTotals } = await import('../src/services/books-posting');
const { accumulatedTo, chargeFor, monthFromIndex, monthIndex } = await import('../src/services/depreciation');
const { fingerprints, suggestMatches } = await import('../src/modules/books-bank');

const s = (v: { toFixed: (n: number) => string }) => v.toFixed(2);

describe('supplier bills', () => {
  it('rounds tax line by line so the posting adds up', () => {
    const t = billTotals([{ amount: '10.05' }, { amount: '10.05' }], '15');
    // 1.5075 → 1.51 on each line, not 3.015 → 3.02 on the total.
    expect(s(t.taxAmount)).toBe('3.02');
    expect(s(t.subtotal)).toBe('20.10');
    expect(s(t.total)).toBe('23.12');
  });

  it('works out the status from what has been paid', () => {
    expect(billStatusFor('100', '0')).toBe('approved');
    expect(billStatusFor('100', '40')).toBe('part_paid');
    expect(billStatusFor('100', '100')).toBe('paid');
  });

  it('carries each payment at its share of the bill’s cedi value, the last taking the rest', () => {
    const bill = { total: '300', baseTotal: '3000.01' };
    const first = allocationBase(bill, { amount: '0', baseAmount: '0' }, '100');
    expect(s(first)).toBe('1000.00');
    const second = allocationBase(bill, { amount: '100', baseAmount: first.toFixed(2) }, '100');
    expect(s(second)).toBe('1000.00');
    // The last pays off the bill, so takes whatever cedis are left.
    const last = allocationBase(bill, { amount: '200', baseAmount: '2000.00' }, '100');
    expect(s(last)).toBe('1000.01');
  });
});

describe('ageing buckets', () => {
  it.each([
    [-5, 'current'],
    [0, 'current'],
    [1, 'd1_30'],
    [30, 'd1_30'],
    [31, 'd31_60'],
    [60, 'd31_60'],
    [61, 'd61_90'],
    [90, 'd61_90'],
    [91, 'over_90'],
  ])('%i days overdue is %s', (days, bucket) => {
    expect(ageingBucket(days)).toBe(bucket);
  });
});

describe('bank statement lines', () => {
  it('gives identical lines in one file different fingerprints, and the same ones on re-import', () => {
    const rows = [
      { date: '2026-03-01', description: 'Charge', amount: '-5.00' },
      { date: '2026-03-01', description: 'Charge', amount: '-5.00' },
      { date: '2026-03-02', description: 'Deposit', amount: '100' },
    ];
    const once = fingerprints(rows);
    expect(new Set(once).size).toBe(3);
    expect(fingerprints(rows)).toEqual(once);
    // Case and spacing in the description don't make a line new.
    expect(fingerprints([{ ...rows[2]!, description: ' deposit ' }])[0]).toBe(once[2]);
  });

  it('suggests same-amount lines close in date, preferring a shared reference, each line once', () => {
    const statement = [
      { id: 's1', date: '2026-03-05', amount: '-500.00', description: 'TRANSFER CHQ 1182', reference: null },
      { id: 's2', date: '2026-03-06', amount: '-500.00', description: 'TRANSFER', reference: null },
      { id: 's3', date: '2026-03-06', amount: '-80.00', description: 'Fuel', reference: null },
    ];
    const book = [
      { id: 'b1', date: '2026-03-05', amount: '-500.00', number: 'JE-1', reference: null, memo: 'Rent' },
      { id: 'b2', date: '2026-03-04', amount: '-500.00', number: 'JE-2', reference: '1182', memo: 'Supplier' },
      { id: 'b3', date: '2026-03-20', amount: '-80.00', number: 'JE-3', reference: null, memo: 'Fuel' },
    ];
    const pairs = suggestMatches(statement, book).map((p) => `${p.statementLineId}-${p.journalLineId}`);
    expect(pairs).toContain('s1-b2');
    expect(pairs).toContain('s2-b1');
    // Fourteen days apart: not suggested.
    expect(pairs.some((p) => p.startsWith('s3'))).toBe(false);
  });
});

describe('depreciation', () => {
  const laptop = {
    purchaseDate: '2026-01-15',
    cost: '3600',
    residualValue: '0',
    lifeMonths: 36,
    method: 'straight_line',
    ratePercent: null as unknown as string,
    openingAccumulated: '0',
  };
  const start = '2026-01-01';

  it('counts months', () => {
    expect(monthFromIndex(monthIndex('2026-12-31'))).toBe('2026-12');
    expect(monthIndex('2027-01') - monthIndex('2026-12')).toBe(1);
  });

  it('charges straight line from the month after purchase', () => {
    expect(s(chargeFor(laptop, '2026-01', start, '0'))).toBe('0.00');
    expect(s(chargeFor(laptop, '2026-02', start, '0'))).toBe('100.00');
  });

  it('catches up months that were missed', () => {
    expect(s(chargeFor(laptop, '2026-04', start, '100'))).toBe('200.00');
  });

  it('stops at the residual value', () => {
    const car = { ...laptop, cost: '1000', residualValue: '100', lifeMonths: 3 };
    expect(s(accumulatedTo(car, '2026-04', start))).toBe('900.00');
    expect(s(accumulatedTo(car, '2027-06', start))).toBe('900.00');
    expect(s(chargeFor(car, '2026-05', start, '900'))).toBe('0.00');
  });

  it('spreads what is left of an older asset over its remaining life', () => {
    // Bought Jan 2025: charged Feb to Dec 2025 (11 months) in the old books, 1200 of 3600.
    // 25 of its 36 months are left, so the remaining 2400 goes at 96 a month to Jan 2028.
    const old = { ...laptop, purchaseDate: '2025-01-10', openingAccumulated: '1200' };
    expect(s(chargeFor(old, '2026-01', start, '0'))).toBe('96.00');
    expect(s(accumulatedTo(old, '2027-12', start))).toBe('3504.00');
    expect(s(accumulatedTo(old, '2028-01', start))).toBe('3600.00');
  });

  it('charges reducing balance on what is left each month', () => {
    const van = { ...laptop, method: 'reducing_balance', ratePercent: '12', cost: '10000' };
    expect(s(chargeFor(van, '2026-02', start, '0'))).toBe('100.00');
    expect(s(chargeFor(van, '2026-03', start, '100'))).toBe('99.00');
  });
});

describe('expense categories and prepaid expenses', async () => {
  const { checkExpenseDetails, monthsCovered, fieldKeyFor } = await import('@tsm/shared');
  const { monthsBetween, spread } = await import('../src/services/prepayments');
  const { isPrepayment } = await import('../src/services/ledger-posting');
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

  it('checks a category’s details and keeps only its own fields', () => {
    const fields = [
      { key: 'vehicle', label: 'Vehicle', type: 'text' as const, required: true },
      { key: 'litres', label: 'Litres', type: 'number' as const, required: false },
      { key: 'month', label: 'Bill month', type: 'month' as const, required: false },
    ];
    expect(checkExpenseDetails(fields, { litres: 'ten' }).errors).toEqual({ vehicle: 'Enter the vehicle.', litres: 'Enter a number.' });
    const ok = checkExpenseDetails(fields, { vehicle: ' GT 123-24 ', litres: '40.5', month: '2026-13', other: 'x' });
    expect(ok.errors).toEqual({ month: 'Enter a month.' });
    expect(checkExpenseDetails(fields, { vehicle: 'GT 123-24', litres: '', other: 'x' })).toEqual({ clean: { vehicle: 'GT 123-24' }, errors: {} });
    expect(fieldKeyFor('Bill month')).toBe('bill_month');
    expect(fieldKeyFor('2nd meter')).toBe('f_2nd_meter');
  });

  it('counts and lists the months a period covers', () => {
    expect(monthsCovered('2026-01-15', '2026-03-01')).toBe(3);
    expect(monthsCovered('2026-11-01', '2027-10-31')).toBe(12);
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('spreads equally, the last month taking the pesewas left over', () => {
    const parts = spread('1000', monthsBetween('2026-01', '2026-03'));
    expect(parts.map((p) => p.amount)).toEqual(['333.33', '333.33', '333.34']);
    expect(spread('12000', monthsBetween('2026-01', '2026-12')).every((p) => p.amount === '1000.00')).toBe(true);
  });

  it('treats only a payment for later months as prepaid', () => {
    // A year's rent paid in January.
    expect(isPrepayment({ transactionDate: d('2026-01-05'), periodFrom: d('2026-01-01'), periodTo: d('2026-12-31') }, true)).toBe(true);
    // One month, or a period already over, is charged straight away.
    expect(isPrepayment({ transactionDate: d('2026-01-05'), periodFrom: d('2026-01-01'), periodTo: d('2026-01-31') }, true)).toBe(false);
    expect(isPrepayment({ transactionDate: d('2026-06-05'), periodFrom: d('2026-01-01'), periodTo: d('2026-05-31') }, true)).toBe(false);
    expect(isPrepayment({ transactionDate: d('2026-01-05'), periodFrom: d('2026-01-01'), periodTo: d('2026-12-31') }, false)).toBe(false);
  });
});

describe('payroll journal', async () => {
  const { calculatePay, payrollRatesSchema } = await import('@tsm/shared');
  const { payrollJournalLines } = await import('../src/modules/books-payroll');
  const rates = payrollRatesSchema.parse({
    payeBands: [
      { width: '588', rate: '0' },
      { width: '80', rate: '5' },
      { width: '100', rate: '10' },
      { width: '2900', rate: '17.5' },
      { width: '16000', rate: '25' },
      { width: '30332', rate: '30' },
      { width: null, rate: '35' },
    ],
    ssnitEmployeeRate: '5.5',
    ssnitEmployerRate: '13',
    tier2Rate: '5',
    ssnitFloor: '587.79',
    ssnitCeiling: '69000',
    bonusCapPercent: '15',
    bonusRate: '5',
    overtimeThresholdPercent: '50',
    overtimeLowRate: '5',
    overtimeHighRate: '10',
    nonResidentRate: '25',
  });
  const base = { unpaidDays: '0', workingDays: 22, resident: true, ssnitExempt: false, juniorStaff: false, bonusFlatThisYear: '0' };

  it('balances, splits by branch and credits each payable', () => {
    const a = calculatePay({ ...base, basicSalary: '5000', allowances: [{ name: 'Transport', amount: '500', taxable: true }], items: [{ kind: 'loan', amount: '200', taxable: false }] }, rates);
    const b = calculatePay({ ...base, basicSalary: '500', allowances: [], items: [{ kind: 'deduction', amount: '25', taxable: false }, { kind: 'bonus', amount: '300', taxable: true }] }, rates);
    const c = calculatePay({ ...base, basicSalary: '3333.33', unpaidDays: '1', allowances: [{ name: 'Rent', amount: '400', taxable: false }], items: [] }, rates);
    const lines = payrollJournalLines(
      [
        { branchId: 'accra', calc: a },
        { branchId: 'kumasi', calc: b },
        { branchId: 'accra', calc: c },
      ],
      '2026-12',
    );
    const dr = lines.reduce((t, l) => t + Number(l.debit ?? 0), 0);
    const cr = lines.reduce((t, l) => t + Number(l.credit ?? 0), 0);
    expect(dr.toFixed(2)).toBe(cr.toFixed(2));
    const total = (key: string, branchId?: string) =>
      lines.filter((l) => l.account === key && (!branchId || l.branchId === branchId)).reduce((t, l) => t + Number(l.debit ?? 0) + Number(l.credit ?? 0), 0).toFixed(2);
    expect(total('salaries_payable')).toBe((Number(a.net) + Number(b.net) + Number(c.net)).toFixed(2));
    expect(total('staff_loans')).toBe('200.00');
    expect(total('payroll_deductions', 'kumasi')).toBe('25.00');
    expect(total('salaries_expense', 'accra')).toBe((Number(a.gross) + Number(c.gross)).toFixed(2));
    expect(total('tier2_payable')).toBe((Number(a.tier2) + Number(b.tier2) + Number(c.tier2)).toFixed(2));
  });
});
