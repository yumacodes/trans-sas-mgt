import { Prisma } from '@prisma/client';
import { LEDGER_BASE_CURRENCY, type SupplierBillStatus } from '@tsm/shared';
import { invalidState } from '../lib/errors';
import type { Tx } from '../lib/prisma';
import { postToLedger, rateFor, reverseFromSource, type PostingLine } from './ledger-posting';

/**
 * What supplier bills, supplier payments and the allocations between them post.
 *
 * A goods receipt already owes the supplier for what arrived (phase 1), so a bill for
 * those goods posts only the difference between what it charges and what the goods were
 * received at. Lines for services or equipment on credit post in full. A payment takes the
 * money out of the bank against Payables; setting it against a bill posts nothing more,
 * except a foreign-currency exchange difference when the rate moved.
 */

type Amount = Prisma.Decimal.Value | null | undefined;
const D = (v: Amount) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
export const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Tax on one line at a rate in percent, rounded per line. */
export const lineTax = (amount: Amount, ratePercent: Amount) => money(D(amount).mul(D(ratePercent)).div(100));

/** A bill's totals from its lines; tax is rounded line by line so the posting adds up. */
export function billTotals(lines: { amount: Amount }[], taxRate: Amount) {
  const subtotal = lines.reduce((s, l) => s.plus(money(D(l.amount))), ZERO);
  const taxAmount = lines.reduce((s, l) => s.plus(lineTax(l.amount, taxRate)), ZERO);
  return { subtotal, taxAmount, total: subtotal.plus(taxAmount) };
}

/** Status from what has been paid. */
export function billStatusFor(total: Amount, paid: Amount): SupplierBillStatus {
  if (D(paid).lte(0)) return 'approved';
  return D(paid).gte(D(total)) ? 'paid' : 'part_paid';
}

/**
 * Cedis a payment allocation settles: its share of what the bill is carried at. The last
 * allocation to clear a bill takes whatever is left, so a bill never leaves a pesewa behind.
 */
export function allocationBase(
  bill: { total: Amount; baseTotal: Amount },
  alreadyPaid: { amount: Amount; baseAmount: Amount },
  amount: Amount,
) {
  const remaining = D(bill.total).minus(D(alreadyPaid.amount));
  if (D(amount).gte(remaining)) return money(D(bill.baseTotal).minus(D(alreadyPaid.baseAmount)));
  if (D(bill.total).isZero()) return ZERO;
  return money(D(amount).mul(D(bill.baseTotal)).div(D(bill.total)));
}

/** Refuse a foreign-currency record without a rate: its exchange difference couldn't be worked out. */
export async function requireRate(tx: Tx, currency: string, date: Date, what: string) {
  const rate = await rateFor(tx, currency, date);
  if (!rate) {
    throw invalidState(
      `There is no ${currency} rate for ${date.toISOString().slice(0, 10)} or the month before. Add it in Books › Settings, then ${what} again.`,
    );
  }
  return rate;
}

/** Cedis per unit of currency the purchase's goods receipts were posted at, if any were. */
async function receiptRate(tx: Tx, purchaseId: string) {
  const rows = await tx.$queryRaw<{ base: Prisma.Decimal | null; txn: Prisma.Decimal | null }[]>`
    SELECT SUM(l."credit") AS base, SUM(l."txnCredit") AS txn
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN ledger_accounts a ON a."id" = l."accountId" AND a."systemKey" = 'payables'
    JOIN stock_movements m ON m."id" = e."sourceId"
    JOIN goods_receipts g ON g."id"::text = m."sourceId"
    WHERE e."source" = 'stock' AND e."status" = 'posted' AND m."sourceType" = 'goods_receipt'
      AND g."purchaseId" = ${purchaseId}::uuid`;
  const r = rows[0];
  return r?.txn && D(r.txn).gt(0) ? D(r.base).div(D(r.txn)) : null;
}

type BillForPosting = Prisma.SupplierBillGetPayload<{
  include: { lines: { include: { purchaseItem: { include: { purchase: { select: { taxRate: true } } } } } }; supplier: { select: { name: true } } };
}>;

/**
 * Post an approved bill. Returns the entry (null when there is nothing to post: goods
 * billed exactly as received) and the cedis the bill is carried at in Payables.
 */
export async function postBill(tx: Tx, bill: BillForPosting, actorId: string | null) {
  const billRate = await requireRate(tx, bill.currency, bill.billDate, 'approve the bill');
  const lines: PostingLine[] = [];
  const branchId = bill.branchId;
  let payables = ZERO;
  /** The part of the total a goods receipt already put in Payables, in the bill's currency. */
  let received = ZERO;

  const add = (account: PostingLine['account'], amount: Prisma.Decimal, description: string, debitWhenPositive = true) => {
    if (amount.isZero()) return;
    const debit = debitWhenPositive ? amount.gt(0) : amount.lt(0);
    lines.push({ account, [debit ? 'debit' : 'credit']: amount.abs(), description, branchId });
  };

  for (const l of bill.lines) {
    const billedNet = money(D(l.amount));
    const billedTax = lineTax(l.amount, bill.taxRate);
    if (l.kind === 'goods' && l.purchaseItem) {
      const receivedNet = money(D(l.quantity).mul(D(l.purchaseItem.unitCost)));
      const receivedTax = lineTax(receivedNet, l.purchaseItem.purchase.taxRate);
      received = received.plus(receivedNet).plus(receivedTax);
      const netDiff = billedNet.minus(receivedNet);
      const taxDiff = billedTax.minus(receivedTax);
      add('price_differences', netDiff, `${l.description}: billed ${netDiff.gt(0) ? 'above' : 'below'} the received cost`);
      add('input_tax', taxDiff, `Tax difference on ${l.description}`);
      payables = payables.plus(netDiff).plus(taxDiff);
    } else if (l.accountId) {
      add({ id: l.accountId }, billedNet, l.description);
      add('input_tax', billedTax, `Tax on ${l.description}`);
      payables = payables.plus(billedNet).plus(billedTax);
    }
  }
  if (!payables.isZero()) {
    lines.push({
      account: 'payables',
      [payables.gt(0) ? 'credit' : 'debit']: payables.abs(),
      supplierId: bill.supplierId,
      description: bill.supplier.name,
      branchId,
    });
  }

  let baseTotal = money(D(bill.total).mul(billRate));
  if (!received.isZero() && bill.currency !== LEDGER_BASE_CURRENCY && bill.purchaseId) {
    // Goods were put in Payables at the receipt's rate; only the rest is at the bill's.
    const atReceipt = (await receiptRate(tx, bill.purchaseId)) ?? billRate;
    baseTotal = money(received.mul(atReceipt).plus(D(bill.total).minus(received).mul(billRate)));
  }

  const entry = lines.length
    ? await postToLedger(tx, {
        source: 'bill',
        sourceType: 'bill',
        sourceId: bill.id,
        date: bill.billDate,
        currency: bill.currency,
        actorId,
        memo: `Bill ${bill.number} from ${bill.supplier.name} (invoice ${bill.supplierInvoiceNo})`,
        reference: bill.supplierInvoiceNo,
        lines,
      })
    : null;
  return { entry, baseTotal };
}

/** Money paid to a supplier: out of the bank against Payables. */
export async function postSupplierPayment(
  tx: Tx,
  payment: { id: string; number: string; supplierId: string; paymentDate: Date; accountId: string; currency: string; amount: Amount; reference: string | null },
  supplierName: string,
  actorId: string | null,
) {
  return postToLedger(tx, {
    source: 'supplier_payment',
    sourceType: 'supplier_payment',
    sourceId: payment.id,
    date: payment.paymentDate,
    currency: payment.currency,
    actorId,
    memo: `Payment ${payment.number} to ${supplierName}`,
    reference: payment.reference ?? payment.number,
    lines: [
      { account: 'payables', debit: payment.amount, supplierId: payment.supplierId, description: supplierName },
      { account: { id: payment.accountId }, credit: payment.amount, description: supplierName },
    ],
  });
}

/**
 * The exchange difference when part of a payment settles a bill: the payment took cedis
 * out of Payables at its own rate, the bill put them in at its rate. Posted in cedis.
 */
export async function postAllocationDifference(
  tx: Tx,
  allocation: { id: string; date: Date; amount: Amount; baseAmount: Amount },
  paymentRate: Amount,
  bill: { number: string; supplierId: string; supplierName: string },
  actorId: string | null,
) {
  const paid = money(D(allocation.amount).mul(D(paymentRate)));
  const diff = paid.minus(D(allocation.baseAmount));
  if (diff.isZero()) return null;
  const loss = diff.gt(0);
  return postToLedger(tx, {
    source: 'supplier_payment',
    sourceType: 'allocation',
    sourceId: allocation.id,
    date: allocation.date,
    currency: LEDGER_BASE_CURRENCY,
    actorId,
    memo: `Exchange ${loss ? 'loss' : 'gain'} settling bill ${bill.number} (${bill.supplierName})`,
    reference: bill.number,
    lines: [
      { account: 'fx_differences', [loss ? 'debit' : 'credit']: diff.abs(), description: bill.supplierName },
      { account: 'payables', [loss ? 'credit' : 'debit']: diff.abs(), supplierId: bill.supplierId, description: bill.supplierName },
    ],
  });
}

/** Recount what a bill has been paid from its live allocations and set its status. */
export async function refreshBill(tx: Tx, billId: string) {
  const bill = await tx.supplierBill.findUniqueOrThrow({ where: { id: billId } });
  if (bill.status === 'draft' || bill.status === 'void') return bill;
  const sum = await tx.supplierPaymentAllocation.aggregate({ where: { billId, voidedAt: null }, _sum: { amount: true } });
  const paid = D(sum._sum.amount);
  return tx.supplierBill.update({ where: { id: billId }, data: { amountPaid: paid, status: billStatusFor(bill.total, paid) } });
}

/** Undo everything an allocation posted. */
export async function reverseAllocation(tx: Tx, allocationId: string, date: Date, reason: string, actorId: string | null) {
  await reverseFromSource(tx, { source: 'supplier_payment', sourceType: 'allocation', sourceId: allocationId, date, reason, actorId });
}
