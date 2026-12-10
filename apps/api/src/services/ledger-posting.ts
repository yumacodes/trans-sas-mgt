import { Prisma, type JournalHeldReason, type JournalSource, type StockMovement } from '@prisma/client';
import { LEDGER_BASE_CURRENCY, type LedgerSystemKey, type PaymentMethod } from '@tsm/shared';
import type { Tx } from '../lib/prisma';
import { nextDocumentNumber } from './document-numbers';

/**
 * Automatic postings to the general ledger.
 *
 * Every function here runs inside the caller's database transaction, so an entry exists
 * exactly when the business event it records does: a sale is never confirmed without its
 * entry, and a failed entry rolls the sale back. The (source, sourceType, sourceId) key is
 * unique, so a retried request finds the entry it already wrote instead of posting twice.
 *
 * Amounts are converted to cedis with the rate for the record's date. Without a rate, or
 * for stock with no cost, the entry is written as "held": kept out of the books and listed
 * under Exceptions until the Account Officer supplies what is missing. Nothing is ever
 * posted with a guessed value.
 */

type Amount = Prisma.Decimal | string | number | null | undefined;
const D = (v: Amount) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** How far back an exchange rate may be used for a later date. */
const RATE_MAX_AGE_DAYS = 31;

export interface PostingLine {
  account: LedgerSystemKey | { id: string };
  debit?: Amount;
  credit?: Amount;
  description?: string | null;
  branchId?: string | null;
  clientId?: string | null;
  supplierId?: string | null;
  /** Stock quantity, kept so a held stock entry can be valued later. */
  quantity?: Amount;
}

export interface PostingInput {
  source: Exclude<JournalSource, 'manual' | 'opening_balance' | 'reversal'>;
  sourceType: string;
  sourceId: string;
  date: Date;
  memo: string;
  reference?: string | null;
  currency: string;
  actorId?: string | null;
  lines: PostingLine[];
  heldReason?: JournalHeldReason;
}

export async function ledgerSettings(tx: Tx) {
  const row = await tx.ledgerSettings.findUnique({ where: { id: 1 } });
  if (!row) return null;
  return {
    booksStartDate: row.booksStartDate,
    methodAccounts: row.methodAccounts as Record<PaymentMethod, string>,
    expenseCategoryAccounts: (row.expenseCategoryAccounts ?? {}) as Record<string, string>,
    lockedUntil: row.lockedUntil ?? null,
    corporateTaxRate: new Prisma.Decimal(row.corporateTaxRate ?? 25),
    financialYearStartMonth: row.financialYearStartMonth ?? 1,
  };
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The date an entry goes into the books on. Nothing can be posted on or before the lock
 * date, so a record dated in a locked period is posted on the first open day; the business
 * record keeps its own date and the memo says what it was.
 */
export function accountingDate(date: Date, lockedUntil: Date | null | undefined): { date: Date; moved: boolean } {
  if (!lockedUntil || dayOf(date) > dayOf(lockedUntil)) return { date, moved: false };
  const next = new Date(`${dayOf(lockedUntil)}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { date: next, moved: true };
}

/** Memo for an entry moved out of a locked period. */
export const movedMemo = (memo: string, original: Date) => `${memo} (dated ${dayOf(original)}, posted after the lock date)`;

/** Cedis for one unit of the currency on the date, or null when none is recorded. */
export async function rateFor(tx: Tx, currency: string, date: Date): Promise<Prisma.Decimal | null> {
  if (currency === LEDGER_BASE_CURRENCY) return new Prisma.Decimal(1);
  const earliest = new Date(date.getTime() - RATE_MAX_AGE_DAYS * 86_400_000);
  const row = await tx.fxRate.findFirst({
    where: { currency, date: { lte: date, gte: earliest } },
    orderBy: { date: 'desc' },
  });
  return row ? new Prisma.Decimal(row.rate) : null;
}

async function systemAccounts(tx: Tx, keys: LedgerSystemKey[]) {
  if (!keys.length) return new Map<string, string>();
  const rows = await tx.ledgerAccount.findMany({ where: { systemKey: { in: keys } }, select: { id: true, systemKey: true } });
  const map = new Map(rows.map((r) => [r.systemKey!, r.id]));
  for (const key of keys) {
    if (!map.has(key)) throw new Error(`ledger system account "${key}" is missing`);
  }
  return map;
}

/**
 * Convert transaction amounts to cedis. Rounding each line can leave the entry a pesewa
 * out of balance; that difference goes on the largest line of the heavier side.
 */
export function convertLines<T extends { txnDebit: Prisma.Decimal; txnCredit: Prisma.Decimal }>(lines: T[], rate: Prisma.Decimal) {
  const out = lines.map((l) => ({ ...l, debit: money(l.txnDebit.mul(rate)), credit: money(l.txnCredit.mul(rate)) }));
  const diff = out.reduce((s, l) => s.plus(l.debit).minus(l.credit), new Prisma.Decimal(0));
  if (!diff.isZero()) {
    const side = diff.gt(0) ? 'debit' : 'credit';
    const target = out.filter((l) => l[side].gt(0)).sort((a, b) => b[side].comparedTo(a[side]))[0];
    if (target) target[side] = target[side].minus(diff.abs());
  }
  return out;
}

/** Write a system entry. Returns the entry, or null when there is nothing to post. */
export async function postToLedger(tx: Tx, input: PostingInput) {
  const settings = await ledgerSettings(tx);
  // Before the books start, the opening balances already account for it.
  if (!settings || input.date < settings.booksStartDate) return null;

  const key = { source: input.source, sourceType: input.sourceType, sourceId: input.sourceId };
  const existing = await tx.journalEntry.findFirst({ where: key });
  if (existing) return existing;
  const posting = accountingDate(input.date, settings.lockedUntil);

  const keys = [...new Set(input.lines.map((l) => l.account).filter((a): a is LedgerSystemKey => typeof a === 'string'))];
  const accounts = await systemAccounts(tx, keys);
  const lines = input.lines
    .map((l) => ({
      accountId: typeof l.account === 'string' ? accounts.get(l.account)! : l.account.id,
      txnDebit: money(D(l.debit)),
      txnCredit: money(D(l.credit)),
      description: l.description ?? null,
      branchId: l.branchId ?? null,
      clientId: l.clientId ?? null,
      supplierId: l.supplierId ?? null,
      quantity: l.quantity === undefined || l.quantity === null ? null : D(l.quantity),
    }))
    .filter((l) => input.heldReason === 'missing_cost' || !l.txnDebit.isZero() || !l.txnCredit.isZero());
  if (lines.length < 2) return null;

  const rate = await rateFor(tx, input.currency, input.date);
  const heldReason: JournalHeldReason | null = input.heldReason ?? (rate ? null : 'missing_rate');
  const converted = heldReason
    ? lines.map((l) => ({ ...l, debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) }))
    : convertLines(lines, rate!);

  const entry = await tx.journalEntry.create({
    data: {
      number: await nextDocumentNumber(tx, 'journal', { date: posting.date }),
      date: posting.date,
      memo: (posting.moved ? movedMemo(input.memo, input.date) : input.memo).slice(0, 300),
      reference: input.reference ?? null,
      ...key,
      // Written as a draft and posted once its lines exist: lines can't be added to a posted entry.
      status: heldReason ? 'held' : 'draft',
      heldReason,
      currency: input.currency,
      exchangeRate: rate ?? new Prisma.Decimal(1),
      createdById: input.actorId ?? null,
      lines: { create: converted.map((l, i) => ({ ...l, lineNo: i + 1 })) },
    },
  });
  if (heldReason) return entry;
  return tx.journalEntry.update({
    where: { id: entry.id },
    data: { status: 'posted', postedAt: new Date(), postedById: input.actorId ?? null },
  });
}

/**
 * Undo the entry a record posted: a held entry is simply removed (it never counted); a
 * posted one gets a reversing entry, linked to it, dated `date`.
 */
export async function reverseFromSource(
  tx: Tx,
  input: { source: PostingInput['source']; sourceType: string; sourceId: string; date: Date; reason: string; actorId?: string | null },
) {
  const entry = await tx.journalEntry.findFirst({
    where: { source: input.source, sourceType: input.sourceType, sourceId: input.sourceId },
    include: { lines: { orderBy: { lineNo: 'asc' } }, reversedBy: { select: { id: true } } },
  });
  if (!entry) return null;
  if (entry.status !== 'posted') {
    await tx.journalEntry.delete({ where: { id: entry.id } });
    return null;
  }
  return reverseEntry(tx, entry, { date: input.date, reason: input.reason, actorId: input.actorId });
}

type EntryWithLines = Prisma.JournalEntryGetPayload<{ include: { lines: true; reversedBy: { select: { id: true } } } }>;

export async function reverseEntry(
  tx: Tx,
  entry: EntryWithLines,
  { date, reason, actorId }: { date: Date; reason: string; actorId?: string | null },
) {
  if (entry.reversedBy) return null;
  // Never dated before the entry it reverses, nor in a locked period.
  const wanted = date < entry.date ? entry.date : date;
  const posting = accountingDate(wanted, (await ledgerSettings(tx))?.lockedUntil);
  const memo = `Reversal of ${entry.number}: ${reason}`;
  const reversal = await tx.journalEntry.create({
    data: {
      number: await nextDocumentNumber(tx, 'journal', { date: posting.date }),
      date: posting.date,
      memo: (posting.moved ? movedMemo(memo, wanted) : memo).slice(0, 300),
      reference: entry.reference,
      source: 'reversal',
      sourceType: 'journal',
      sourceId: entry.id,
      status: 'draft',
      currency: entry.currency,
      exchangeRate: entry.exchangeRate,
      reversesId: entry.id,
      createdById: actorId ?? null,
      lines: {
        create: entry.lines.map((l) => ({
          lineNo: l.lineNo,
          accountId: l.accountId,
          debit: l.credit,
          credit: l.debit,
          txnDebit: l.txnCredit,
          txnCredit: l.txnDebit,
          quantity: l.quantity,
          description: l.description,
          branchId: l.branchId,
          clientId: l.clientId,
          supplierId: l.supplierId,
        })),
      },
    },
  });
  return tx.journalEntry.update({
    where: { id: reversal.id },
    data: { status: 'posted', postedAt: new Date(), postedById: actorId ?? null },
  });
}

// ── Rules: what each business event posts ───────────────────────────────────────

/** Confirmed sale: the client owes the total; sales and the tax collected are recognised. */
export async function postSale(
  tx: Tx,
  sale: {
    id: string; number: string; saleDate: Date; currency: string; branchId: string; clientId: string | null;
    customerName: string; subtotal: Amount; taxAmount: Amount; total: Amount;
  },
  actorId: string | null,
) {
  const line = { branchId: sale.branchId, clientId: sale.clientId };
  return postToLedger(tx, {
    source: 'sale', sourceType: 'sale', sourceId: sale.id, date: sale.saleDate, currency: sale.currency, actorId,
    memo: `Sale ${sale.number} to ${sale.customerName}`, reference: sale.number,
    lines: [
      { account: 'receivables', debit: sale.total, description: sale.customerName, ...line },
      { account: 'sales', credit: sale.subtotal, ...line },
      { account: 'tax_payable', credit: sale.taxAmount, description: 'Tax on sale', ...line },
    ],
  });
}

/** Money received against a sale: into the bank or cash account of its method. */
export async function postPayment(
  tx: Tx,
  payment: { id: string; number: string; paymentDate: Date; amount: Amount; currency: string; method: PaymentMethod; branchId: string },
  sale: { number: string; customerName: string; clientId: string | null },
  actorId: string | null,
) {
  const settings = await ledgerSettings(tx);
  if (!settings) return null;
  return postToLedger(tx, {
    source: 'payment', sourceType: 'payment', sourceId: payment.id, date: payment.paymentDate,
    currency: payment.currency, actorId,
    memo: `Payment ${payment.number} from ${sale.customerName} for ${sale.number}`, reference: payment.number,
    lines: [
      { account: { id: settings.methodAccounts[payment.method] }, debit: payment.amount, branchId: payment.branchId },
      { account: 'receivables', credit: payment.amount, branchId: payment.branchId, clientId: sale.clientId, description: sale.customerName },
    ],
  });
}

export const categoryKey = (category: string) => category.trim().toLowerCase();

/**
 * The expense account an approved expense posts to: the account its category was mapped
 * to, else the active expense account with the same name, else Unallocated expenses
 * (listed under Exceptions for reclassifying).
 */
export async function expenseAccountFor(tx: Tx, category: string, types: ('expense' | 'income')[] = ['expense']) {
  const mapped = (await ledgerSettings(tx))?.expenseCategoryAccounts[categoryKey(category)];
  if (mapped) {
    const account = await tx.ledgerAccount.findFirst({ where: { id: mapped, isActive: true, isPosting: true }, select: { id: true } });
    if (account) return { id: account.id };
  }
  const match = await tx.ledgerAccount.findFirst({
    where: { type: { in: types }, isPosting: true, isActive: true, name: { equals: category.trim(), mode: 'insensitive' } },
    select: { id: true },
  });
  return match ? { id: match.id } : ('unallocated_expense' as const);
}

/** Whether a record is paid in advance for later months, and so goes to Prepaid expenses first. */
export function isPrepayment(expense: { transactionDate: Date; periodFrom: Date | null; periodTo: Date | null }, prepaidCategory: boolean) {
  if (!prepaidCategory || !expense.periodFrom || !expense.periodTo) return false;
  const from = dayOf(expense.periodFrom).slice(0, 7);
  const to = dayOf(expense.periodTo).slice(0, 7);
  return from !== to && to > dayOf(expense.transactionDate).slice(0, 7);
}

/**
 * Approved expense record. General and Tender-Out are money paid out of the method's
 * account; Tender-In is money received into it (a bid security returned, say), credited to
 * the account its category names. Rent, insurance and the like paid for several months
 * ahead go to Prepaid expenses; the month-end run charges them month by month.
 */
export async function postExpense(
  tx: Tx,
  expense: {
    id: string; number: string; kind: 'general' | 'tender_in' | 'tender_out'; transactionDate: Date; amount: Amount;
    currency: string; category: string; paymentMethod: PaymentMethod; branchId: string | null; counterparty: string | null;
    categoryId?: string | null; periodFrom?: Date | null; periodTo?: Date | null;
  },
  actorId: string | null,
) {
  const settings = await ledgerSettings(tx);
  if (!settings) return null;
  const moneyIn = expense.kind === 'tender_in';
  const fixed = expense.categoryId
    ? await tx.expenseCategory.findUnique({ where: { id: expense.categoryId }, select: { accountId: true, prepaid: true } })
    : null;
  const prepaid = Boolean(fixed) && !moneyIn && isPrepayment({ transactionDate: expense.transactionDate, periodFrom: expense.periodFrom ?? null, periodTo: expense.periodTo ?? null }, fixed!.prepaid);
  const account: PostingLine['account'] = prepaid
    ? 'prepaid_expenses'
    : fixed
      ? { id: fixed.accountId }
      : await expenseAccountFor(tx, expense.category, moneyIn ? ['income', 'expense'] : ['expense']);
  const period = prepaid ? ` for ${dayOf(expense.periodFrom!)} to ${dayOf(expense.periodTo!)}` : '';
  const category = { account, description: `${expense.category}${period}`, branchId: expense.branchId };
  const bank = { account: { id: settings.methodAccounts[expense.paymentMethod] }, branchId: expense.branchId };
  return postToLedger(tx, {
    source: 'expense', sourceType: 'expense', sourceId: expense.id, date: expense.transactionDate,
    currency: expense.currency, actorId,
    memo: `${moneyIn ? 'Tender-In' : expense.kind === 'tender_out' ? 'Tender-Out' : 'Expense'} ${expense.number}: ${expense.category}${period}${expense.counterparty ? ` (${expense.counterparty})` : ''}`,
    reference: expense.number,
    lines: moneyIn
      ? [{ ...bank, debit: expense.amount }, { ...category, credit: expense.amount }]
      : [{ ...category, debit: expense.amount }, { ...bank, credit: expense.amount }],
  });
}

/** What a purchase receipt needs beyond the movement itself. */
export interface ReceiptContext {
  supplierId: string;
  currency: string;
  taxRate: Amount;
}

const STOCK_MEMO: Record<StockMovement['type'], string> = {
  opening_balance: 'Opening stock',
  purchase_receipt: 'Goods received',
  sale_issue: 'Stock issued',
  sale_return: 'Stock returned',
  adjustment_in: 'Stock adjusted up',
  adjustment_out: 'Stock adjusted down',
  transfer_in: 'Transfer received',
  transfer_out: 'Transfer dispatched',
};

/**
 * Value a stock movement into the books. Inventory is kept per branch (the line's branch),
 * so a transfer moves value from one branch to the other through Stock in transit.
 */
export async function postStockMovement(tx: Tx, movement: StockMovement, receipt?: ReceiptContext) {
  const quantity = D(movement.quantity).abs();
  let unitCost: Prisma.Decimal | null = movement.unitCost === null ? null : D(movement.unitCost);
  if (movement.type === 'sale_return' && unitCost === null && movement.sourceId) {
    // A return comes back at the cost it went out at.
    const issue = await tx.stockMovement.findFirst({
      where: { type: 'sale_issue', itemId: movement.itemId, sourceType: movement.sourceType, sourceId: movement.sourceId },
      orderBy: { createdAt: 'desc' },
      select: { unitCost: true },
    });
    unitCost = issue?.unitCost === null || issue?.unitCost === undefined ? null : D(issue.unitCost);
  }
  const value = unitCost === null ? new Prisma.Decimal(0) : quantity.mul(unitCost);
  const branchId = movement.branchId;
  const at = (account: LedgerSystemKey, side: 'debit' | 'credit', amount: Prisma.Decimal = value, extra: Partial<PostingLine> = {}): PostingLine => ({
    account,
    [side]: amount,
    branchId,
    // Signed by side (credit lines negative), so a held entry can be valued later.
    quantity: side === 'debit' ? quantity : quantity.neg(),
    ...extra,
  });

  let lines: PostingLine[];
  let currency = LEDGER_BASE_CURRENCY;
  switch (movement.type) {
    case 'opening_balance':
      lines = [at('inventory', 'debit'), at('opening_balance_equity', 'credit')];
      break;
    case 'purchase_receipt': {
      const tax = money(value.mul(D(receipt?.taxRate)).div(100));
      currency = receipt?.currency ?? LEDGER_BASE_CURRENCY;
      lines = [
        at('inventory', 'debit'),
        at('input_tax', 'debit', tax, { quantity: null }),
        at('payables', 'credit', value.plus(tax), { supplierId: receipt?.supplierId ?? null }),
      ];
      break;
    }
    case 'sale_issue':
      lines = [at('cost_of_sales', 'debit'), at('inventory', 'credit')];
      break;
    case 'sale_return':
      lines = [at('inventory', 'debit'), at('cost_of_sales', 'credit')];
      break;
    case 'adjustment_in':
      lines = [at('inventory', 'debit'), at('stock_adjustments', 'credit')];
      break;
    case 'adjustment_out':
      lines = [at('stock_adjustments', 'debit'), at('inventory', 'credit')];
      break;
    case 'transfer_out':
      lines = [at('stock_in_transit', 'debit'), at('inventory', 'credit')];
      break;
    case 'transfer_in':
      lines = [at('inventory', 'debit'), at('stock_in_transit', 'credit')];
      break;
  }
  return postToLedger(tx, {
    source: 'stock', sourceType: 'stock_movement', sourceId: movement.id,
    date: movement.occurredAt, currency, actorId: movement.actorId,
    memo: `${STOCK_MEMO[movement.type]}${movement.reference ? ` (${movement.reference})` : ''}`,
    reference: movement.reference,
    lines,
    ...(unitCost === null ? { heldReason: 'missing_cost' as const } : {}),
  });
}
