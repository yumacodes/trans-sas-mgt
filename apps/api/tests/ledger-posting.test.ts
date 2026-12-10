import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The automatic ledger postings, against an in-memory stand-in for the transaction. The
 * shared test setup stubs these functions for the other modules; this file uses the real ones.
 */
vi.unmock('../src/services/ledger-posting');
vi.mock('../src/services/document-numbers', () => {
  let n = 0;
  return { nextDocumentNumber: async () => `JNL-2026-${String(++n).padStart(4, '0')}` };
});

const posting = await import('../src/services/ledger-posting');

const SYSTEM = [
  'receivables', 'inventory', 'stock_in_transit', 'input_tax', 'payables', 'tax_payable',
  'opening_balance_equity', 'retained_earnings', 'sales', 'cost_of_sales', 'stock_adjustments', 'unallocated_expense',
];
const GCB = 'acc-gcb';
const PETTY = 'acc-petty';
const FUEL = 'acc-fuel';

type Line = Record<string, unknown> & { accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal };
type Entry = Record<string, unknown> & { id: string; status: string; lines: Line[]; reversedBy?: { id: string } | null };

function fakeTx(opts: { rates?: Record<string, string>; categoryMap?: Record<string, string>; lockedUntil?: string } = {}) {
  const entries: Entry[] = [];
  let id = 0;
  const tx = {
    entries,
    ledgerSettings: {
      findUnique: async () => ({
        booksStartDate: new Date('2026-01-01'),
        methodAccounts: { cash: PETTY, bank_transfer: GCB, cheque: GCB, card: GCB, mobile_money: 'acc-momo', other: GCB },
        expenseCategoryAccounts: opts.categoryMap ?? {},
        lockedUntil: opts.lockedUntil ? new Date(opts.lockedUntil) : null,
      }),
    },
    ledgerAccount: {
      findMany: async ({ where }: { where: { systemKey: { in: string[] } } }) =>
        where.systemKey.in.filter((k) => SYSTEM.includes(k)).map((k) => ({ id: `acc-${k}`, systemKey: k })),
      findFirst: async ({ where }: { where: { id?: string; name?: { equals: string } } }) => {
        if (where.id) return { id: where.id };
        return where.name?.equals.toLowerCase() === 'fuel' ? { id: FUEL } : null;
      },
    },
    fxRate: {
      findFirst: async ({ where }: { where: { currency: string } }) =>
        opts.rates?.[where.currency] ? { rate: new Prisma.Decimal(opts.rates[where.currency]!) } : null,
    },
    stockMovement: {
      findFirst: async () => ({ unitCost: new Prisma.Decimal('40') }),
    },
    journalEntry: {
      findFirst: async ({ where }: { where: Record<string, string> }) =>
        entries.find((e) => e.source === where.source && e.sourceType === where.sourceType && e.sourceId === where.sourceId) ?? null,
      create: async ({ data }: { data: Record<string, unknown> & { lines: { create: Line[] } } }) => {
        const entry: Entry = { ...data, id: `je-${++id}`, lines: data.lines.create, reversedBy: null } as Entry;
        if (data.reversesId) entries.find((e) => e.id === data.reversesId)!.reversedBy = { id: entry.id };
        entries.push(entry);
        return entry;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const entry = entries.find((e) => e.id === where.id)!;
        Object.assign(entry, data);
        return entry;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        entries.splice(entries.findIndex((e) => e.id === where.id), 1);
      },
    },
  };
  return tx;
}

const sum = (lines: Line[], side: 'debit' | 'credit') => lines.reduce((s, l) => s.plus(l[side]), new Prisma.Decimal(0)).toFixed(2);
const amounts = (e: Entry) => e.lines.map((l) => [l.accountId, l.debit.toFixed(2), l.credit.toFixed(2)]);
const asTx = (tx: ReturnType<typeof fakeTx>) => tx as unknown as Parameters<typeof posting.postToLedger>[0];

const SALE = {
  id: 'sale-1', number: 'SAL-2026-0001', saleDate: new Date('2026-03-02'), currency: 'GHS', branchId: 'br-1',
  clientId: 'cl-1', customerName: 'Ghana Water', subtotal: '1000.00', taxAmount: '219.00', total: '1219.00',
};

describe('automatic ledger postings', () => {
  let tx: ReturnType<typeof fakeTx>;
  beforeEach(() => {
    tx = fakeTx();
  });

  it('posts a confirmed sale: receivables against sales and tax, and balances', async () => {
    const entry = (await posting.postSale(asTx(tx), SALE, 'u-1')) as unknown as Entry;
    expect(entry.status).toBe('posted');
    expect(amounts(entry)).toEqual([
      ['acc-receivables', '1219.00', '0.00'],
      ['acc-sales', '0.00', '1000.00'],
      ['acc-tax_payable', '0.00', '219.00'],
    ]);
    expect(entry.lines[0]!.clientId).toBe('cl-1');
  });

  it('posts a sale only once, however often it is called', async () => {
    await posting.postSale(asTx(tx), SALE, 'u-1');
    await posting.postSale(asTx(tx), SALE, 'u-1');
    expect(tx.entries).toHaveLength(1);
  });

  it('leaves out a zero tax line', async () => {
    const entry = (await posting.postSale(asTx(tx), { ...SALE, taxAmount: '0', total: '1000.00' }, null)) as unknown as Entry;
    expect(entry.lines).toHaveLength(2);
  });

  it('skips records dated before the books start', async () => {
    expect(await posting.postSale(asTx(tx), { ...SALE, saleDate: new Date('2025-12-31') }, null)).toBeNull();
    expect(tx.entries).toHaveLength(0);
  });

  it('converts foreign currency at the rate for the date, keeping the original amounts', async () => {
    tx = fakeTx({ rates: { USD: '12.3456' } });
    const entry = (await posting.postSale(asTx(tx), { ...SALE, currency: 'USD', subtotal: '100.01', taxAmount: '21.90', total: '121.91' }, null)) as unknown as Entry;
    expect(entry.status).toBe('posted');
    expect(sum(entry.lines, 'debit')).toBe(sum(entry.lines, 'credit'));
    expect(entry.lines[0]!.txnDebit!.toString()).toBe('121.91');
    expect(entry.lines[0]!.debit.toFixed(2)).toBe('1505.05');
  });

  it('holds a foreign entry with no rate rather than guessing one', async () => {
    const entry = (await posting.postSale(asTx(tx), { ...SALE, currency: 'GBP' }, null)) as unknown as Entry;
    expect(entry.status).toBe('held');
    expect(entry.heldReason).toBe('missing_rate');
    expect(sum(entry.lines, 'debit')).toBe('0.00');
  });

  it('posts a payment into the account of its method', async () => {
    const entry = (await posting.postPayment(
      asTx(tx),
      { id: 'pay-1', number: 'PAY-1', paymentDate: new Date('2026-03-05'), amount: '500', currency: 'GHS', method: 'cash', branchId: 'br-1' },
      { number: SALE.number, customerName: SALE.customerName, clientId: 'cl-1' },
      null,
    )) as unknown as Entry;
    expect(amounts(entry)).toEqual([
      [PETTY, '500.00', '0.00'],
      ['acc-receivables', '0.00', '500.00'],
    ]);
  });

  it('posts an expense to the account named like its category, else to Unallocated', async () => {
    const base = { number: 'EXP-1', kind: 'general' as const, transactionDate: new Date('2026-03-05'), amount: '80', currency: 'GHS', paymentMethod: 'bank_transfer' as const, branchId: 'br-1', counterparty: null };
    const fuel = (await posting.postExpense(asTx(tx), { ...base, id: 'e1', category: 'FUEL ' }, null)) as unknown as Entry;
    expect(amounts(fuel)).toEqual([[FUEL, '80.00', '0.00'], [GCB, '0.00', '80.00']]);
    const other = (await posting.postExpense(asTx(tx), { ...base, id: 'e2', category: 'Gifts' }, null)) as unknown as Entry;
    expect(other.lines[0]!.accountId).toBe('acc-unallocated_expense');
  });

  it('uses the account a category was reclassified to', async () => {
    tx = fakeTx({ categoryMap: { gifts: 'acc-welfare' } });
    const entry = (await posting.postExpense(
      asTx(tx),
      { id: 'e3', number: 'EXP-3', kind: 'general', transactionDate: new Date('2026-03-05'), amount: '80', currency: 'GHS', category: 'Gifts', paymentMethod: 'cash', branchId: null, counterparty: null },
      null,
    )) as unknown as Entry;
    expect(entry.lines[0]!.accountId).toBe('acc-welfare');
  });

  it('posts Tender-In as money received, credited to its category', async () => {
    const entry = (await posting.postExpense(
      asTx(tx),
      { id: 'e4', number: 'TIN-1', kind: 'tender_in', transactionDate: new Date('2026-03-05'), amount: '300', currency: 'GHS', category: 'Bid security refund', paymentMethod: 'bank_transfer', branchId: null, counterparty: 'GRA' },
      null,
    )) as unknown as Entry;
    expect(amounts(entry)).toEqual([[GCB, '300.00', '0.00'], ['acc-unallocated_expense', '0.00', '300.00']]);
  });

  it('reverses a posted entry with a mirror entry, once', async () => {
    await posting.postSale(asTx(tx), SALE, null);
    const input = { source: 'sale' as const, sourceType: 'sale', sourceId: SALE.id, date: new Date('2026-03-10'), reason: 'cancelled' };
    const reversal = (await posting.reverseFromSource(asTx(tx), input)) as unknown as Entry;
    expect(reversal.source).toBe('reversal');
    expect(reversal.reversesId).toBe(tx.entries[0]!.id);
    expect(amounts(reversal)).toEqual([
      ['acc-receivables', '0.00', '1219.00'],
      ['acc-sales', '1000.00', '0.00'],
      ['acc-tax_payable', '219.00', '0.00'],
    ]);
    expect(await posting.reverseFromSource(asTx(tx), input)).toBeNull();
    expect(tx.entries).toHaveLength(2);
  });

  it('simply removes a held entry when its record is undone', async () => {
    await posting.postSale(asTx(tx), { ...SALE, currency: 'GBP' }, null);
    await posting.reverseFromSource(asTx(tx), { source: 'sale', sourceType: 'sale', sourceId: SALE.id, date: new Date('2026-03-10'), reason: 'x' });
    expect(tx.entries).toHaveLength(0);
  });

  const movement = (over: Record<string, unknown>) =>
    ({
      id: 'mv-1', itemId: 'it-1', branchId: 'br-1', type: 'sale_issue', quantity: new Prisma.Decimal('-3'),
      unitCost: new Prisma.Decimal('40'), sourceType: 'sale', sourceId: 'sale-1', reference: 'SAL-1', note: null,
      actorId: null, occurredAt: new Date('2026-03-02'), createdAt: new Date(), ...over,
    }) as never;

  it('values stock issued on a sale at cost', async () => {
    const entry = (await posting.postStockMovement(asTx(tx), movement({}))) as unknown as Entry;
    expect(amounts(entry)).toEqual([['acc-cost_of_sales', '120.00', '0.00'], ['acc-inventory', '0.00', '120.00']]);
  });

  it('brings a return back at the cost it went out at', async () => {
    const entry = (await posting.postStockMovement(asTx(tx), movement({ id: 'mv-2', type: 'sale_return', quantity: new Prisma.Decimal('1'), unitCost: null }))) as unknown as Entry;
    expect(amounts(entry)).toEqual([['acc-inventory', '40.00', '0.00'], ['acc-cost_of_sales', '0.00', '40.00']]);
  });

  it('posts goods received with their tax to the supplier', async () => {
    const entry = (await posting.postStockMovement(
      asTx(tx),
      movement({ id: 'mv-3', type: 'purchase_receipt', quantity: new Prisma.Decimal('10'), unitCost: new Prisma.Decimal('25') }),
      { supplierId: 'sup-1', currency: 'GHS', taxRate: '15' },
    )) as unknown as Entry;
    expect(amounts(entry)).toEqual([
      ['acc-inventory', '250.00', '0.00'],
      ['acc-input_tax', '37.50', '0.00'],
      ['acc-payables', '0.00', '287.50'],
    ]);
    expect(entry.lines[2]!.supplierId).toBe('sup-1');
  });

  it('moves transferred stock through Stock in transit', async () => {
    const out = (await posting.postStockMovement(asTx(tx), movement({ id: 'mv-4', type: 'transfer_out', sourceType: 'stock_transfer' }))) as unknown as Entry;
    expect(amounts(out)).toEqual([['acc-stock_in_transit', '120.00', '0.00'], ['acc-inventory', '0.00', '120.00']]);
  });

  it('holds stock with no cost, keeping the signed quantity to value it later', async () => {
    const entry = (await posting.postStockMovement(asTx(tx), movement({ id: 'mv-5', type: 'adjustment_in', quantity: new Prisma.Decimal('4'), unitCost: null }))) as unknown as Entry;
    expect(entry.status).toBe('held');
    expect(entry.heldReason).toBe('missing_cost');
    expect(entry.lines.map((l) => String(l.quantity))).toEqual(['4', '-4']);
  });

  it('puts the rounding pesewa on the largest line so conversions balance', () => {
    const D = (v: string) => new Prisma.Decimal(v);
    const lines = posting.convertLines(
      [
        { txnDebit: D('0.01'), txnCredit: D('0') },
        { txnDebit: D('0.01'), txnCredit: D('0') },
        { txnDebit: D('0'), txnCredit: D('0.02') },
      ],
      D('1.5'),
    );
    expect(sum(lines as unknown as Line[], 'debit')).toBe(sum(lines as unknown as Line[], 'credit'));
  });
});

describe('the lock date', () => {
  it('posts a record dated in a locked period on the first open day, saying so', async () => {
    const tx = fakeTx({ lockedUntil: '2026-03-31' });
    const entry = (await posting.postSale(asTx(tx), SALE, 'u-1')) as unknown as Entry & { date: Date; memo: string };
    expect(entry.status).toBe('posted');
    expect(entry.date.toISOString().slice(0, 10)).toBe('2026-04-01');
    expect(entry.memo).toMatch(/dated 2026-03-02, posted after the lock date/);
  });

  it('leaves a record after the lock date on its own date', async () => {
    const tx = fakeTx({ lockedUntil: '2026-02-28' });
    const entry = (await posting.postSale(asTx(tx), SALE, 'u-1')) as unknown as Entry & { date: Date; memo: string };
    expect(entry.date.toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(entry.memo).not.toMatch(/lock date/);
  });

  it('moves a reversal out of a locked period too', async () => {
    const tx = fakeTx();
    await posting.postSale(asTx(tx), SALE, 'u-1');
    const locked = fakeTx({ lockedUntil: '2026-04-30' });
    locked.entries.push(...tx.entries);
    await posting.reverseFromSource(asTx(locked), {
      source: 'sale', sourceType: 'sale', sourceId: SALE.id, date: new Date('2026-04-10'), reason: 'Cancelled',
    });
    // The fakes number entries from 1 each, so find the reversal by what it reverses.
    const reversal = locked.entries.find((e) => e.reversesId) as unknown as Entry & { date: Date; memo: string };
    expect(reversal.date.toISOString().slice(0, 10)).toBe('2026-05-01');
    expect(reversal.memo).toMatch(/dated 2026-04-10/);
  });

  it('works out the first open day across a month end', () => {
    expect(posting.accountingDate(new Date('2026-01-31'), new Date('2026-01-31')).date.toISOString().slice(0, 10)).toBe('2026-02-01');
    expect(posting.accountingDate(new Date('2026-02-01'), new Date('2026-01-31')).moved).toBe(false);
    expect(posting.accountingDate(new Date('2026-02-01'), null).moved).toBe(false);
  });
});
