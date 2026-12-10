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
