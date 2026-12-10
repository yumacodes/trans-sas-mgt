import { Router } from 'express';
import { Prisma } from '@prisma/client';
import {
  AGEING_BUCKETS,
  LEDGER_BASE_CURRENCY,
  PARTY_KINDS,
  SUPPLIER_BILL_OPEN_STATUSES,
  ageingBucket,
  ageingQuerySchema,
  applyCreditSchema,
  partyStatementEmailSchema,
  partyStatementQuerySchema,
  supplierBillInputSchema,
  supplierBillListQuerySchema,
  supplierPaymentInputSchema,
  supplierPaymentListQuerySchema,
  uuid,
  voidReasonSchema,
  type AgeingBucket,
  type AgeingDetailDto,
  type AgeingDocumentDto,
  type AgeingDto,
  type AgeingRowDto,
  type BillableGoodsDto,
  type PartyKind,
  type PartyStatementDto,
  type PartyStatementQuery,
  type SupplierBillDto,
  type SupplierBillStatus,
  type SupplierCreditDto,
  type SupplierPaymentDto,
  type SupplierPaymentStatus,
} from '@tsm/shared';
import { z } from 'zod';
import { getAuth } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, invalidState, notFound, withFriendlyErrors } from '../lib/errors';
import { pageMeta, pageWindow } from '../lib/pagination';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { ok } from '../lib/respond';
import { dateFromIso, decimalString, iso, isoDateOnly, optionalIso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import {
  allocationBase,
  billTotals,
  money,
  postAllocationDifference,
  postBill,
  postSupplierPayment,
  refreshBill,
  requireRate,
  reverseAllocation,
} from '../services/books-posting';
import { nextDocumentNumber } from '../services/document-numbers';
import { emailConfigured, EMAIL_NOT_CONFIGURED, sendEmail } from '../services/email';
import { reverseFromSource } from '../services/ledger-posting';
import { printAmount, renderLedgerPdf, type LedgerPrintable } from '../services/ledger-pdf';
import { longDate } from '../services/ledger-statements';
import { pdfCompany } from '../services/pdf-company';

/**
 * Accounts payable and receivable: supplier bills and payments, ageing, and statements
 * for a client or supplier. Mounted inside the ledger router, so only the Account Officer
 * reaches it.
 */
export const booksPayablesRouter = Router();

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
const today = () => isoDateOnly(new Date());
const DAY = 86_400_000;
const daysBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

const accountLabel = (a: { code: string; name: string } | null | undefined) => (a ? `${a.code} ${a.name}` : null);

// ── Bills ─────────────────────────────────────────────────────────────────────

const billInclude = {
  supplier: { select: { name: true, paymentTermsDays: true } },
  purchase: { select: { number: true } },
  lines: { orderBy: { lineNo: 'asc' }, include: { account: { select: { code: true, name: true } } } },
  allocations: { where: { voidedAt: null }, orderBy: { date: 'asc' }, include: { payment: { select: { number: true } } } },
} satisfies Prisma.SupplierBillInclude;
type BillRow = Prisma.SupplierBillGetPayload<{ include: typeof billInclude }>;

async function entryIdsFor(db: Db, source: 'bill' | 'supplier_payment', ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.journalEntry.findMany({
    where: { source, sourceType: source === 'bill' ? 'bill' : 'supplier_payment', sourceId: { in: ids } },
    select: { id: true, sourceId: true },
  });
  return new Map(rows.map((r) => [r.sourceId!, r.id]));
}

function billDto(b: BillRow, entryId: string | null): SupplierBillDto {
  const balance = D(b.total).minus(D(b.amountPaid));
  const open = (SUPPLIER_BILL_OPEN_STATUSES as readonly string[]).includes(b.status);
  return {
    id: b.id,
    number: b.number,
    supplierId: b.supplierId,
    supplierName: b.supplier.name,
    supplierInvoiceNo: b.supplierInvoiceNo,
    purchaseId: b.purchaseId,
    purchaseNumber: b.purchase?.number ?? null,
    branchId: b.branchId,
    billDate: isoDateOnly(b.billDate),
    dueDate: isoDateOnly(b.dueDate),
    daysOverdue: open ? Math.max(0, daysBetween(b.dueDate, dateFromIso(today()))) : 0,
    currency: b.currency,
    taxRate: decimalString(b.taxRate),
    subtotal: decimalString(b.subtotal),
    taxAmount: decimalString(b.taxAmount),
    total: decimalString(b.total),
    amountPaid: decimalString(b.amountPaid),
    balance: decimalString(b.status === 'void' || b.status === 'draft' ? ZERO : balance),
    baseTotal: decimalString(b.baseTotal),
    status: b.status as SupplierBillStatus,
    notes: b.notes,
    lines: b.lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      kind: l.kind as 'goods' | 'other',
      purchaseItemId: l.purchaseItemId,
      accountId: l.accountId,
      accountLabel: accountLabel(l.account),
      description: l.description,
      quantity: decimalString(l.quantity, 3),
      unitPrice: decimalString(l.unitPrice, 4),
      amount: decimalString(l.amount),
    })),
    allocations: b.allocations.map((a) => ({
      id: a.id,
      paymentId: a.paymentId,
      paymentNumber: a.payment?.number ?? null,
      date: isoDateOnly(a.date),
      amount: decimalString(a.amount),
    })),
    entryId,
    approvedAt: optionalIso(b.approvedAt),
    voidedAt: optionalIso(b.voidedAt),
    voidReason: b.voidReason,
    createdAt: iso(b.createdAt),
  };
}

async function loadBill(db: Db, id: string) {
  const bill = await db.supplierBill.findUnique({ where: { id }, include: billInclude });
  if (!bill) throw notFound('The bill');
  return bill;
}

async function sendBill(res: Parameters<typeof ok>[0], db: Db, id: string, status = 200) {
  const bill = await loadBill(db, id);
  const entries = await entryIdsFor(db, 'bill', [id]);
  ok(res, billDto(bill, entries.get(id) ?? null), undefined, status);
}

booksPayablesRouter.get('/bills', async (req, res) => {
  const q = parse(supplierBillListQuerySchema, req.query);
  const where: Prisma.SupplierBillWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.open || q.overdue ? { status: { in: [...SUPPLIER_BILL_OPEN_STATUSES] } } : {}),
    ...(q.overdue ? { dueDate: { lt: dateFromIso(today()) } } : {}),
    ...(q.q
      ? {
          OR: [
            { number: { contains: q.q, mode: 'insensitive' } },
            { supplierInvoiceNo: { contains: q.q, mode: 'insensitive' } },
            { supplier: { name: { contains: q.q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.supplierBill.findMany({ where, include: billInclude, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }], ...pageWindow(q) }),
    prisma.supplierBill.count({ where }),
  ]);
  const entries = await entryIdsFor(prisma, 'bill', rows.map((r) => r.id));
  ok(res, rows.map((r) => billDto(r, entries.get(r.id) ?? null)), pageMeta(q, total));
});

/** Purchases of a supplier with goods received and not yet billed. */
booksPayablesRouter.get('/bills/billable', async (req, res) => {
  const { supplierId } = parse(z.object({ supplierId: uuid }), req.query);
  const purchases = await prisma.purchase.findMany({
    where: { supplierId, status: { in: ['partially_received', 'received'] } },
    select: { id: true },
    orderBy: { purchaseDate: 'desc' },
    take: 100,
  });
  const goods = await Promise.all(purchases.map((p) => billableGoods(prisma, p.id)));
  ok(res, goods.filter((g) => g.items.some((i) => D(i.unbilled).gt(0))));
});

booksPayablesRouter.get('/bills/billable/:purchaseId', async (req, res) => {
  const id = parse(uuid, req.params.purchaseId);
  ok(res, await billableGoods(prisma, id));
});

/** Received, ordered and already billed per purchase line (drafts and void bills excluded unless named). */
async function billableGoods(db: Db, purchaseId: string, excludeBillId?: string): Promise<BillableGoodsDto> {
  const purchase = await db.purchase.findUnique({ where: { id: purchaseId }, include: { items: { orderBy: { position: 'asc' } } } });
  if (!purchase) throw notFound('The purchase');
  const billed = await db.supplierBillLine.groupBy({
    by: ['purchaseItemId'],
    where: {
      purchaseItemId: { in: purchase.items.map((i) => i.id) },
      bill: { status: { not: 'void' }, ...(excludeBillId ? { id: { not: excludeBillId } } : {}) },
    },
    _sum: { quantity: true },
  });
  const billedBy = new Map(billed.map((b) => [b.purchaseItemId!, D(b._sum.quantity)]));
  return {
    purchaseId: purchase.id,
    number: purchase.number,
    supplierId: purchase.supplierId,
    currency: purchase.currency,
    taxRate: decimalString(purchase.taxRate),
    branchId: purchase.branchId,
    items: purchase.items.map((i) => {
      const b = billedBy.get(i.id) ?? ZERO;
      const unbilled = D(i.receivedQuantity).minus(b);
      return {
        purchaseItemId: i.id,
        name: i.name,
        unit: i.unit,
        ordered: decimalString(i.quantity, 3),
        received: decimalString(i.receivedQuantity, 3),
        billed: decimalString(b, 3),
        unbilled: decimalString(unbilled.gt(0) ? unbilled : ZERO, 3),
        unitCost: decimalString(i.unitCost, 4),
      };
    }),
  };
}

type BillInput = z.output<typeof supplierBillInputSchema>;

/** Check a bill against its supplier and purchase, and work out its lines and totals. */
async function prepareBill(db: Db, input: BillInput, billId?: string) {
  const supplier = await db.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true, paymentTermsDays: true } });
  if (!supplier) throw notFound('The supplier');
  const fail = (field: string, message: string) => new AppError('VALIDATION_FAILED', message, { [field]: message });

  if (input.purchaseId) {
    const goods = await billableGoods(db, input.purchaseId, billId);
    if (goods.supplierId !== input.supplierId) throw fail('purchaseId', 'That purchase is from another supplier.');
    if (goods.currency !== input.currency) throw fail('currency', `The purchase is in ${goods.currency}; bill it in the same currency.`);
    const items = new Map(goods.items.map((i) => [i.purchaseItemId, i]));
    const asked = new Map<string, Prisma.Decimal>();
    for (const l of input.lines.filter((x) => x.kind === 'goods')) {
      const item = items.get(l.purchaseItemId!);
      if (!item) throw fail('lines', 'A goods line is not on the purchase.');
      asked.set(item.purchaseItemId, (asked.get(item.purchaseItemId) ?? ZERO).plus(l.quantity));
    }
    for (const [id, qty] of asked) {
      const item = items.get(id)!;
      if (qty.gt(D(item.unbilled))) {
        throw fail('lines', `Only ${D(item.unbilled).toString()} ${item.unit} of ${item.name} has been received and not billed.`);
      }
    }
  } else if (input.lines.some((l) => l.kind === 'goods')) {
    throw fail('purchaseId', 'Choose the purchase the goods came on.');
  }

  const accounts = input.lines.filter((l) => l.kind === 'other').map((l) => l.accountId!);
  if (accounts.length) {
    const found = await db.ledgerAccount.findMany({ where: { id: { in: accounts }, isPosting: true, isActive: true }, select: { id: true, systemKey: true, group: true } });
    const ok = new Map(found.map((a) => [a.id, a]));
    for (const id of accounts) {
      const a = ok.get(id);
      if (!a) throw fail('lines', 'One of the accounts is not an active posting account.');
      if (a.systemKey === 'payables' || a.systemKey === 'receivables' || a.group === 'bank_cash') {
        throw fail('lines', 'Bill lines go to an expense, asset or stock account, not to Payables, Receivables or a bank.');
      }
    }
  }

  const lines = input.lines.map((l, i) => ({
    lineNo: i + 1,
    kind: l.kind,
    purchaseItemId: l.kind === 'goods' ? l.purchaseItemId! : null,
    accountId: l.kind === 'other' ? l.accountId! : null,
    description: l.description,
    quantity: D(l.quantity),
    unitPrice: D(l.unitPrice),
    amount: money(D(l.quantity).mul(D(l.unitPrice))),
  }));
  const totals = billTotals(lines, input.taxRate);
  const billDate = dateFromIso(input.billDate);
  return {
    data: {
      supplierId: input.supplierId,
      supplierInvoiceNo: input.supplierInvoiceNo,
      purchaseId: input.purchaseId ?? null,
      branchId: input.branchId ?? null,
      billDate,
      dueDate: input.dueDate ? dateFromIso(input.dueDate) : addDays(billDate, supplier.paymentTermsDays),
      currency: input.currency,
      taxRate: D(input.taxRate),
      ...totals,
      notes: input.notes ?? null,
    },
    lines,
  };
}

const DUPLICATE_BILL = { supplierInvoiceNo: 'This supplier invoice number is already on a bill from the same supplier.' };

booksPayablesRouter.post('/bills', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(supplierBillInputSchema, req.body);
  const id = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const { data, lines } = await prepareBill(tx, input);
        const bill = await tx.supplierBill.create({
          data: {
            ...data,
            number: await nextDocumentNumber(tx, 'bill', { date: data.billDate }),
            createdById: ctx.profileId,
            lines: { create: lines },
          },
        });
        await recordAudit(tx, actorFrom(req), { action: 'bill.created', entityType: 'supplier_bill', entityId: bill.id, summary: `Bill ${bill.number} drafted` });
        return bill.id;
      }),
    DUPLICATE_BILL,
  );
  await sendBill(res, prisma, id, 201);
});

booksPayablesRouter.put('/bills/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(supplierBillInputSchema, req.body);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const before = await loadBill(tx, id);
        if (before.status !== 'draft') throw invalidState('Only a draft bill can be changed. Void it and enter it again.');
        const { data, lines } = await prepareBill(tx, input, id);
        await tx.supplierBillLine.deleteMany({ where: { billId: id } });
        await tx.supplierBill.update({ where: { id }, data: { ...data, lines: { create: lines } } });
        await recordAudit(tx, actorFrom(req), { action: 'bill.updated', entityType: 'supplier_bill', entityId: id, summary: `Bill ${before.number} changed` });
      }),
    DUPLICATE_BILL,
  );
  await sendBill(res, prisma, id);
});

booksPayablesRouter.delete('/bills/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const bill = await loadBill(tx, id);
    if (bill.status !== 'draft') throw invalidState('Only a draft bill can be deleted. Void an approved one instead.');
    await tx.supplierBill.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'bill.deleted', entityType: 'supplier_bill', entityId: id, summary: `Draft bill ${bill.number} deleted` });
  });
  ok(res, { id });
});

booksPayablesRouter.post('/bills/:id/approve', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM supplier_bills WHERE id = ${id}::uuid FOR UPDATE`;
    const bill = await tx.supplierBill.findUnique({
      where: { id },
      include: { lines: { include: { purchaseItem: { include: { purchase: { select: { taxRate: true } } } } } }, supplier: { select: { name: true } } },
    });
    if (!bill) throw notFound('The bill');
    if (bill.status !== 'draft') throw invalidState('This bill has already been approved.');
    if (bill.purchaseId) {
      // Recheck: goods may have been billed on another bill since this one was drafted.
      await tx.$queryRaw`SELECT id FROM purchases WHERE id = ${bill.purchaseId}::uuid FOR UPDATE`;
      const goods = await billableGoods(tx, bill.purchaseId, id);
      const left = new Map(goods.items.map((i) => [i.purchaseItemId, D(i.unbilled)]));
      for (const l of bill.lines.filter((x) => x.kind === 'goods')) {
        if (D(l.quantity).gt(left.get(l.purchaseItemId!) ?? ZERO)) {
          throw invalidState(`More ${l.description} is billed than has been received and not billed. Edit the bill first.`);
        }
      }
    }
    const { baseTotal } = await postBill(tx, bill, ctx.profileId);
    await tx.supplierBill.update({ where: { id }, data: { status: 'approved', baseTotal, approvedById: ctx.profileId, approvedAt: new Date() } });
    await recordAudit(tx, actorFrom(req), { action: 'bill.approved', entityType: 'supplier_bill', entityId: id, summary: `Bill ${bill.number} approved` });
  });
  await sendBill(res, prisma, id);
});

booksPayablesRouter.post('/bills/:id/void', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(voidReasonSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const bill = await loadBill(tx, id);
    if (bill.status === 'void') throw invalidState('This bill is already void.');
    if (bill.status === 'draft') throw invalidState('A draft bill is deleted, not voided.');
    if (bill.allocations.length) throw invalidState('Payments are set against this bill. Void those payments first.');
    await reverseFromSource(tx, { source: 'bill', sourceType: 'bill', sourceId: id, date: dateFromIso(today()), reason: `bill voided: ${reason}`, actorId: ctx.profileId });
    await tx.supplierBill.update({ where: { id }, data: { status: 'void', voidedAt: new Date(), voidReason: reason } });
    await recordAudit(tx, actorFrom(req), { action: 'bill.voided', entityType: 'supplier_bill', entityId: id, summary: `Bill ${bill.number} voided: ${reason}` });
  });
  await sendBill(res, prisma, id);
});

/** Credit a supplier has: payments with money left over, and credit in the books with no payment record. */
async function supplierCredit(db: Db, supplierId: string): Promise<SupplierCreditDto> {
  const payments = await db.supplierPayment.findMany({
    where: { supplierId, status: 'posted' },
    include: { allocations: { where: { voidedAt: null }, select: { amount: true } } },
    orderBy: { paymentDate: 'asc' },
  });
  const withCredit = payments
    .map((p) => ({ p, left: D(p.amount).minus(p.allocations.reduce((s, a) => s.plus(D(a.amount)), ZERO)) }))
    .filter((x) => x.left.gt(0));
  const owed = await payablesBySupplier(db, today());
  const bills = await openBillsAsAt(db, today(), supplierId);
  const billed = bills.reduce((s, b) => s.plus(b.baseBalance), ZERO);
  const unallocatedPayments = withCredit.reduce((s, x) => (x.p.currency === LEDGER_BASE_CURRENCY ? s.plus(x.left) : s), ZERO);
  // What the books show owing beyond open bills; below zero, the supplier owes us (credit).
  const other = (owed.get(supplierId) ?? ZERO).minus(billed);
  // Payment records are listed on their own, so they aren't counted twice here.
  const accountCredit = other.lt(0) ? other.neg().minus(unallocatedPayments) : ZERO;
  return {
    payments: withCredit.map(({ p, left }) => ({ id: p.id, number: p.number, date: isoDateOnly(p.paymentDate), currency: p.currency, unallocated: decimalString(left) })),
    accountCredit: decimalString(accountCredit.gt(0) ? accountCredit : ZERO),
  };
}

booksPayablesRouter.get('/suppliers/:id/credit', async (req, res) => {
  ok(res, await supplierCredit(prisma, parse(uuid, req.params.id)));
});

/** Set a supplier's credit (a payment's money left over, or earlier credit in the books) against a bill. */
booksPayablesRouter.post('/bills/:id/apply-credit', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(applyCreditSchema, req.body);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM supplier_bills WHERE id = ${id}::uuid FOR UPDATE`;
    const bill = await loadBill(tx, id);
    if (!(SUPPLIER_BILL_OPEN_STATUSES as readonly string[]).includes(bill.status)) throw invalidState('Only an approved bill with money owing can take credit.');
    const amount = D(input.amount);
    const owing = D(bill.total).minus(D(bill.amountPaid));
    if (amount.gt(owing)) throw invalidState(`Only ${owing.toFixed(2)} ${bill.currency} is owing on this bill.`);
    const date = dateFromIso(input.date);
    if (input.paymentId) {
      await tx.$queryRaw`SELECT id FROM supplier_payments WHERE id = ${input.paymentId}::uuid FOR UPDATE`;
      const credit = await supplierCredit(tx, bill.supplierId);
      const payment = credit.payments.find((p) => p.id === input.paymentId);
      if (!payment) throw invalidState('That payment has no money left to set against bills.');
      if (payment.currency !== bill.currency) throw invalidState(`The payment is in ${payment.currency} and the bill in ${bill.currency}.`);
      if (amount.gt(D(payment.unallocated))) throw invalidState(`Only ${payment.unallocated} is left on payment ${payment.number}.`);
      await allocate(tx, { paymentId: input.paymentId, bill, amount, date, actorId: ctx.profileId });
    } else {
      if (bill.currency !== LEDGER_BASE_CURRENCY) throw invalidState('Earlier credit can only settle a bill in cedis. Record a payment instead.');
      const credit = await supplierCredit(tx, bill.supplierId);
      if (amount.gt(D(credit.accountCredit))) throw invalidState(`The supplier has ${credit.accountCredit} of earlier credit in the books.`);
      await allocate(tx, { paymentId: null, bill, amount, date, actorId: ctx.profileId });
    }
    await recordAudit(tx, actorFrom(req), {
      action: 'bill.credit_applied',
      entityType: 'supplier_bill',
      entityId: id,
      summary: `${amount.toFixed(2)} ${bill.currency} of credit set against bill ${bill.number}`,
    });
  });
  await sendBill(res, prisma, id);
});

/** Record an allocation, post any exchange difference, and update the bill. */
async function allocate(
  tx: Tx,
  { paymentId, bill, amount, date, actorId }: { paymentId: string | null; bill: { id: string; number: string; supplierId: string; total: Prisma.Decimal; baseTotal: Prisma.Decimal; supplier: { name: string } }; amount: Prisma.Decimal; date: Date; actorId: string },
) {
  const paid = await tx.supplierPaymentAllocation.aggregate({ where: { billId: bill.id, voidedAt: null }, _sum: { amount: true, baseAmount: true } });
  const baseAmount = allocationBase(bill, { amount: paid._sum.amount, baseAmount: paid._sum.baseAmount }, amount);
  const allocation = await tx.supplierPaymentAllocation.create({ data: { paymentId, billId: bill.id, date, amount, baseAmount, createdById: actorId } });
  if (paymentId) {
    const entry = await tx.journalEntry.findFirst({ where: { source: 'supplier_payment', sourceType: 'supplier_payment', sourceId: paymentId }, select: { exchangeRate: true, status: true } });
    // A payment before the books start posted nothing; nothing to adjust either.
    if (entry?.status === 'posted') {
      await postAllocationDifference(tx, allocation, entry.exchangeRate, { number: bill.number, supplierId: bill.supplierId, supplierName: bill.supplier.name }, actorId);
    }
  }
  await refreshBill(tx, bill.id);
  return allocation;
}

// ── Supplier payments ─────────────────────────────────────────────────────────

const paymentInclude = {
  supplier: { select: { name: true } },
  account: { select: { code: true, name: true } },
  allocations: { where: { voidedAt: null }, orderBy: { date: 'asc' }, include: { bill: { select: { number: true, supplierInvoiceNo: true } } } },
} satisfies Prisma.SupplierPaymentInclude;
type PaymentRow = Prisma.SupplierPaymentGetPayload<{ include: typeof paymentInclude }>;

function paymentDto(p: PaymentRow, entryId: string | null): SupplierPaymentDto {
  const allocated = p.allocations.reduce((s, a) => s.plus(D(a.amount)), ZERO);
  return {
    id: p.id,
    number: p.number,
    supplierId: p.supplierId,
    supplierName: p.supplier.name,
    paymentDate: isoDateOnly(p.paymentDate),
    accountId: p.accountId,
    accountLabel: accountLabel(p.account)!,
    currency: p.currency,
    amount: decimalString(p.amount),
    allocated: decimalString(allocated),
    unallocated: decimalString(p.status === 'void' ? ZERO : D(p.amount).minus(allocated)),
    reference: p.reference,
    notes: p.notes,
    status: p.status as SupplierPaymentStatus,
    voidReason: p.voidReason,
    allocations: p.allocations.map((a) => ({
      id: a.id,
      billId: a.billId,
      billNumber: a.bill.number,
      supplierInvoiceNo: a.bill.supplierInvoiceNo,
      date: isoDateOnly(a.date),
      amount: decimalString(a.amount),
    })),
    entryId,
    createdAt: iso(p.createdAt),
  };
}

async function sendPayment(res: Parameters<typeof ok>[0], id: string, status = 200) {
  const row = await prisma.supplierPayment.findUnique({ where: { id }, include: paymentInclude });
  if (!row) throw notFound('The payment');
  const entries = await entryIdsFor(prisma, 'supplier_payment', [id]);
  ok(res, paymentDto(row, entries.get(id) ?? null), undefined, status);
}

booksPayablesRouter.get('/supplier-payments', async (req, res) => {
  const q = parse(supplierPaymentListQuerySchema, req.query);
  const where: Prisma.SupplierPaymentWhereInput = {
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.q
      ? {
          OR: [
            { number: { contains: q.q, mode: 'insensitive' } },
            { reference: { contains: q.q, mode: 'insensitive' } },
            { supplier: { name: { contains: q.q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.supplierPayment.findMany({ where, include: paymentInclude, orderBy: [{ paymentDate: 'desc' }, { number: 'desc' }], ...pageWindow(q) }),
    prisma.supplierPayment.count({ where }),
  ]);
  const entries = await entryIdsFor(prisma, 'supplier_payment', rows.map((r) => r.id));
  ok(res, rows.map((r) => paymentDto(r, entries.get(r.id) ?? null)), pageMeta(q, total));
});

booksPayablesRouter.get('/supplier-payments/:id', async (req, res) => {
  await sendPayment(res, parse(uuid, req.params.id));
});

booksPayablesRouter.post('/supplier-payments', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(supplierPaymentInputSchema, req.body);
  const id = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true, name: true } });
    if (!supplier) throw notFound('The supplier');
    const account = await tx.ledgerAccount.findUnique({ where: { id: input.accountId }, select: { group: true, isPosting: true, isActive: true } });
    if (!account || account.group !== 'bank_cash' || !account.isPosting || !account.isActive) {
      throw new AppError('VALIDATION_FAILED', 'Choose the bank or cash account the money left.', { accountId: 'Choose a bank or cash account.' });
    }
    const date = dateFromIso(input.paymentDate);
    await requireRate(tx, input.currency, date, 'record the payment');
    const payment = await tx.supplierPayment.create({
      data: {
        number: await nextDocumentNumber(tx, 'supplier_payment', { date }),
        supplierId: supplier.id,
        paymentDate: date,
        accountId: input.accountId,
        currency: input.currency,
        amount: D(input.amount),
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        createdById: ctx.profileId,
      },
    });
    await postSupplierPayment(tx, payment, supplier.name, ctx.profileId);
    for (const a of input.allocations) {
      await tx.$queryRaw`SELECT id FROM supplier_bills WHERE id = ${a.billId}::uuid FOR UPDATE`;
      const bill = await loadBill(tx, a.billId);
      if (bill.supplierId !== supplier.id) throw invalidState(`Bill ${bill.number} is from another supplier.`);
      if (!(SUPPLIER_BILL_OPEN_STATUSES as readonly string[]).includes(bill.status)) throw invalidState(`Bill ${bill.number} has nothing owing.`);
      if (bill.currency !== input.currency) throw invalidState(`Bill ${bill.number} is in ${bill.currency}; pay it in the same currency.`);
      const owing = D(bill.total).minus(D(bill.amountPaid));
      if (D(a.amount).gt(owing)) throw invalidState(`Only ${owing.toFixed(2)} is owing on bill ${bill.number}.`);
      await allocate(tx, { paymentId: payment.id, bill, amount: D(a.amount), date, actorId: ctx.profileId });
    }
    await recordAudit(tx, actorFrom(req), {
      action: 'supplier_payment.created',
      entityType: 'supplier_payment',
      entityId: payment.id,
      summary: `Payment ${payment.number} of ${D(input.amount).toFixed(2)} ${input.currency} to ${supplier.name}`,
    });
    return payment.id;
  });
  await sendPayment(res, id, 201);
});

booksPayablesRouter.post('/supplier-payments/:id/void', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(voidReasonSchema, req.body);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM supplier_payments WHERE id = ${id}::uuid FOR UPDATE`;
    const payment = await tx.supplierPayment.findUnique({ where: { id }, include: { allocations: { where: { voidedAt: null } } } });
    if (!payment) throw notFound('The payment');
    if (payment.status === 'void') throw invalidState('This payment is already void.');
    const on = dateFromIso(today());
    for (const a of payment.allocations) {
      await reverseAllocation(tx, a.id, on, `payment ${payment.number} voided`, ctx.profileId);
      await tx.supplierPaymentAllocation.update({ where: { id: a.id }, data: { voidedAt: new Date() } });
    }
    await reverseFromSource(tx, { source: 'supplier_payment', sourceType: 'supplier_payment', sourceId: id, date: on, reason: `payment voided: ${reason}`, actorId: ctx.profileId });
    await tx.supplierPayment.update({ where: { id }, data: { status: 'void', voidedAt: new Date(), voidReason: reason } });
    for (const billId of new Set(payment.allocations.map((a) => a.billId))) await refreshBill(tx, billId);
    await recordAudit(tx, actorFrom(req), { action: 'supplier_payment.voided', entityType: 'supplier_payment', entityId: id, summary: `Payment ${payment.number} voided: ${reason}` });
  });
  await sendPayment(res, id);
});

// ── Payment terms ─────────────────────────────────────────────────────────────

booksPayablesRouter.put('/terms/:kind/:id', async (req, res) => {
  const kind = parse(z.enum(PARTY_KINDS), req.params.kind);
  const id = parse(uuid, req.params.id);
  const { days } = parse(z.object({ days: z.coerce.number().int('Whole days only.').min(0).max(365, 'At most 365 days.') }), req.body);
  await prisma.$transaction(async (tx) => {
    const name =
      kind === 'client'
        ? (await tx.client.update({ where: { id }, data: { paymentTermsDays: days }, select: { name: true } })).name
        : (await tx.supplier.update({ where: { id }, data: { paymentTermsDays: days }, select: { name: true } })).name;
    await recordAudit(tx, actorFrom(req), { action: `${kind}.payment_terms`, entityType: kind, entityId: id, summary: `Payment terms for ${name} set to ${days} days` });
  });
  ok(res, { id, days });
});

booksPayablesRouter.get('/terms/:kind/:id', async (req, res) => {
  const kind = parse(z.enum(PARTY_KINDS), req.params.kind);
  const id = parse(uuid, req.params.id);
  const row =
    kind === 'client'
      ? await prisma.client.findUnique({ where: { id }, select: { paymentTermsDays: true } })
      : await prisma.supplier.findUnique({ where: { id }, select: { paymentTermsDays: true } });
  if (!row) throw notFound(kind === 'client' ? 'The client' : 'The supplier');
  ok(res, { id, days: row.paymentTermsDays });
});

// ── Ageing ────────────────────────────────────────────────────────────────────

const emptyBuckets = () => Object.fromEntries(AGEING_BUCKETS.map((b) => [b, ZERO])) as Record<AgeingBucket, Prisma.Decimal>;
const bucketStrings = (b: Record<AgeingBucket, Prisma.Decimal>) =>
  Object.fromEntries(AGEING_BUCKETS.map((k) => [k, decimalString(b[k])])) as Record<AgeingBucket, string>;

/** What the books show owing to each supplier (credit balance positive) as at a date. Key '' for lines with no supplier. */
async function payablesBySupplier(db: Db, asAt: string) {
  const rows = await db.$queryRaw<{ partyId: string | null; amount: Prisma.Decimal }[]>`
    SELECT l."supplierId" AS "partyId", SUM(l."credit" - l."debit") AS amount
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN ledger_accounts a ON a."id" = l."accountId" AND a."systemKey" = 'payables'
    WHERE e."status" = 'posted' AND e."date" <= ${asAt}::date
    GROUP BY l."supplierId"`;
  return new Map(rows.map((r) => [r.partyId ?? '', D(r.amount)]));
}

interface OpenDoc extends Omit<AgeingDocumentDto, 'balance' | 'baseBalance' | 'total'> {
  partyId: string;
  partyName: string;
  total: Prisma.Decimal;
  balance: Prisma.Decimal;
  baseBalance: Prisma.Decimal;
}

/** Bills with money owing as at a date (payments dated after it don't count yet). */
async function openBillsAsAt(db: Db, asAt: string, supplierId?: string): Promise<OpenDoc[]> {
  const at = dateFromIso(asAt);
  const endOfDay = addDays(at, 1);
  const bills = await db.supplierBill.findMany({
    where: { status: { in: ['approved', 'part_paid', 'paid'] }, billDate: { lte: at }, ...(supplierId ? { supplierId } : {}) },
    include: {
      supplier: { select: { name: true } },
      allocations: { where: { date: { lte: at }, OR: [{ voidedAt: null }, { voidedAt: { gte: endOfDay } }] }, select: { amount: true, baseAmount: true } },
    },
  });
  const out: OpenDoc[] = [];
  for (const b of bills) {
    const paid = b.allocations.reduce((s, a) => s.plus(D(a.amount)), ZERO);
    const paidBase = b.allocations.reduce((s, a) => s.plus(D(a.baseAmount)), ZERO);
    const balance = D(b.total).minus(paid);
    if (balance.lte(0)) continue;
    const days = daysBetween(b.dueDate, at);
    out.push({
      id: b.id,
      partyId: b.supplierId,
      partyName: b.supplier.name,
      number: b.number,
      reference: b.supplierInvoiceNo,
      date: isoDateOnly(b.billDate),
      dueDate: isoDateOnly(b.dueDate),
      daysOverdue: Math.max(0, days),
      bucket: ageingBucket(days),
      currency: b.currency,
      total: D(b.total),
      balance,
      baseBalance: D(b.baseTotal).minus(paidBase),
    });
  }
  return out;
}

/** What each client owes in the books as at a date, split by the sale it belongs to (null: no sale). */
async function receivablesBySale(db: Db, asAt: string, clientId?: string) {
  return db.$queryRaw<{ partyId: string | null; saleId: string | null; amount: Prisma.Decimal; txn: Prisma.Decimal }[]>`
    WITH lines AS (
      SELECT l."clientId", l."debit" - l."credit" AS amount, l."txnDebit" - l."txnCredit" AS txn,
        CASE e."source"
          WHEN 'sale' THEN e."sourceId"
          WHEN 'payment' THEN p."saleId"
          WHEN 'reversal' THEN CASE o."source" WHEN 'sale' THEN o."sourceId" WHEN 'payment' THEN po."saleId" END
        END AS "saleId"
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      JOIN ledger_accounts a ON a."id" = l."accountId" AND a."systemKey" = 'receivables'
      LEFT JOIN payments p ON e."source" = 'payment' AND p."id" = e."sourceId"
      LEFT JOIN journal_entries o ON e."source" = 'reversal' AND o."id" = e."reversesId"
      LEFT JOIN payments po ON o."source" = 'payment' AND po."id" = o."sourceId"
      WHERE e."status" = 'posted' AND e."date" <= ${asAt}::date
        ${clientId ? Prisma.sql`AND l."clientId" = ${clientId}::uuid` : Prisma.empty}
    )
    SELECT "clientId" AS "partyId", "saleId", SUM(amount) AS amount, SUM(txn) AS txn FROM lines GROUP BY "clientId", "saleId"`;
}

async function openSalesAsAt(db: Db, asAt: string, clientId?: string) {
  const at = dateFromIso(asAt);
  const rows = await receivablesBySale(db, asAt, clientId);
  const saleIds = rows.filter((r) => r.saleId && D(r.amount).gt(0)).map((r) => r.saleId!);
  const sales = saleIds.length
    ? await db.sale.findMany({
        where: { id: { in: saleIds } },
        select: { id: true, number: true, saleDate: true, dueDate: true, currency: true, total: true, customerName: true, client: { select: { name: true, paymentTermsDays: true } } },
      })
    : [];
  const byId = new Map(sales.map((s) => [s.id, s]));
  const docs: OpenDoc[] = [];
  const ledger = new Map<string, Prisma.Decimal>();
  for (const r of rows) {
    const party = r.partyId ?? '';
    ledger.set(party, (ledger.get(party) ?? ZERO).plus(D(r.amount)));
    const sale = r.saleId ? byId.get(r.saleId) : undefined;
    if (!sale || D(r.amount).lte(0)) continue;
    const due = sale.dueDate ?? addDays(sale.saleDate, sale.client?.paymentTermsDays ?? 30);
    const days = daysBetween(due, at);
    docs.push({
      id: sale.id,
      partyId: party,
      partyName: sale.client?.name ?? sale.customerName,
      number: sale.number,
      reference: null,
      date: isoDateOnly(sale.saleDate),
      dueDate: isoDateOnly(due),
      daysOverdue: Math.max(0, days),
      bucket: ageingBucket(days),
      currency: sale.currency,
      total: D(sale.total),
      balance: D(r.txn),
      baseBalance: D(r.amount),
    });
  }
  return { docs, ledger };
}

async function partyNames(db: Db, kind: PartyKind, ids: string[]) {
  const real = ids.filter(Boolean);
  const rows =
    kind === 'client'
      ? await db.client.findMany({ where: { id: { in: real } }, select: { id: true, name: true } })
      : await db.supplier.findMany({ where: { id: { in: real } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function ageing(db: Db, kind: PartyKind, asAt: string): Promise<AgeingDto> {
  let docs: OpenDoc[];
  let ledger: Map<string, Prisma.Decimal>;
  if (kind === 'supplier') {
    [docs, ledger] = await Promise.all([openBillsAsAt(db, asAt), payablesBySupplier(db, asAt)]);
  } else {
    ({ docs, ledger } = await openSalesAsAt(db, asAt));
  }
  const parties = new Set([...ledger.keys(), ...docs.map((d) => d.partyId)]);
  const names = await partyNames(db, kind, [...parties]);
  const totals = emptyBuckets();
  let totalOther = ZERO;
  let grand = ZERO;
  const rows: AgeingRowDto[] = [];
  for (const party of parties) {
    const buckets = emptyBuckets();
    for (const d of docs.filter((x) => x.partyId === party)) buckets[d.bucket] = buckets[d.bucket].plus(d.baseBalance);
    const total = ledger.get(party) ?? ZERO;
    const inDocs = AGEING_BUCKETS.reduce((s, b) => s.plus(buckets[b]), ZERO);
    const other = total.minus(inDocs);
    if (total.isZero() && inDocs.isZero()) continue;
    for (const b of AGEING_BUCKETS) totals[b] = totals[b].plus(buckets[b]);
    totalOther = totalOther.plus(other);
    grand = grand.plus(total);
    rows.push({
      partyId: party,
      partyName: party ? (names.get(party) ?? 'Unknown') : kind === 'client' ? 'No client named' : 'No supplier named',
      buckets: bucketStrings(buckets),
      other: decimalString(other),
      total: decimalString(total),
    });
  }
  rows.sort((a, b) => Number(b.total) - Number(a.total));
  const ledgerTotal = [...ledger.values()].reduce((s, v) => s.plus(v), ZERO);
  const account = kind === 'client' ? 'Receivables' : 'Payables';
  return {
    kind,
    asAt,
    rows,
    totals: { buckets: bucketStrings(totals), other: decimalString(totalOther), total: decimalString(grand) },
    otherLabel: kind === 'client' ? 'Opening & other' : 'Not billed & other',
    checks: [
      {
        label: `Total equals ${account} on the Statement of Financial Position`,
        ok: grand.eq(ledgerTotal),
        detail: `${account} in the books: ${ledgerTotal.toFixed(2)}`,
      },
    ],
    notes: [
      `Amounts in Ghana cedis, as carried in the books on ${longDate(asAt)}. Days are counted past each ${kind === 'client' ? 'sale' : 'bill'}’s due date.`,
      kind === 'client'
        ? 'A sale with no due date of its own falls due after the client’s payment terms (30 days unless set). "Opening & other" is what clients owe from the opening balances and journals, not tied to a sale.'
        : '"Not billed & other" is goods received with no bill yet, journals, and payments or credit not yet set against a bill (negative). Bills fall due after the supplier’s payment terms (30 days unless set).',
    ],
  };
}

booksPayablesRouter.get('/ageing/:kind', async (req, res) => {
  const kind = parse(z.enum(PARTY_KINDS), req.params.kind);
  const q = parse(ageingQuerySchema, req.query);
  ok(res, await ageing(prisma, kind, q.asAt ?? today()));
});

booksPayablesRouter.get('/ageing/:kind/pdf', async (req, res) => {
  const kind = parse(z.enum(PARTY_KINDS), req.params.kind);
  const q = parse(ageingQuerySchema, req.query);
  const a = await ageing(prisma, kind, q.asAt ?? today());
  const title = kind === 'client' ? 'Aged Receivables' : 'Aged Payables';
  const printable: LedgerPrintable = {
    title,
    subtitle: `As at ${longDate(a.asAt)}`,
    meta: [['As at', longDate(a.asAt)], ['Currency', 'GHS']],
    landscape: true,
    columns: [
      { label: kind === 'client' ? 'Client' : 'Supplier', align: 'left', weight: 4 },
      ...AGEING_BUCKETS.map((b) => ({ label: AGEING_LABELS[b], align: 'right' as const, weight: 2 })),
      { label: a.otherLabel, align: 'right', weight: 2 },
      { label: 'Total', align: 'right', weight: 2 },
    ],
    rows: [
      ...a.rows.map((r) => ({ cells: [r.partyName, ...AGEING_BUCKETS.map((b) => printAmount(r.buckets[b])), printAmount(r.other), printAmount(r.total)], style: 'line' as const })),
      { cells: ['Total', ...AGEING_BUCKETS.map((b) => printAmount(a.totals.buckets[b])), printAmount(a.totals.other), printAmount(a.totals.total)], style: 'total' },
    ],
    notes: [...a.notes, ...a.checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.label}. ${c.detail}`)],
  };
  const pdf = await renderLedgerPdf(printable, await pdfCompany(title));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/ /g, '-')}-${a.asAt}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

const AGEING_LABELS: Record<AgeingBucket, string> = {
  current: 'Not due',
  d1_30: '1-30',
  d31_60: '31-60',
  d61_90: '61-90',
  over_90: '90+',
};

booksPayablesRouter.get('/ageing/:kind/:partyId', async (req, res) => {
  const kind = parse(z.enum(PARTY_KINDS), req.params.kind);
  const partyId = parse(uuid, req.params.partyId);
  const asAt = parse(ageingQuerySchema, req.query).asAt ?? today();
  let docs: OpenDoc[];
  let total: Prisma.Decimal;
  if (kind === 'supplier') {
    docs = await openBillsAsAt(prisma, asAt, partyId);
    total = (await payablesBySupplier(prisma, asAt)).get(partyId) ?? ZERO;
  } else {
    const r = await openSalesAsAt(prisma, asAt, partyId);
    docs = r.docs;
    total = r.ledger.get(partyId) ?? ZERO;
  }
  const names = await partyNames(prisma, kind, [partyId]);
  const inDocs = docs.reduce((s, d) => s.plus(d.baseBalance), ZERO);
  const dto: AgeingDetailDto = {
    kind,
    partyId,
    partyName: names.get(partyId) ?? 'Unknown',
    asAt,
    documents: docs
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .map((d) => ({
        id: d.id,
        number: d.number,
        reference: d.reference,
        date: d.date,
        dueDate: d.dueDate,
        daysOverdue: d.daysOverdue,
        bucket: d.bucket,
        currency: d.currency,
        total: decimalString(d.total),
        balance: decimalString(d.balance),
        baseBalance: decimalString(d.baseBalance),
      })),
    other: decimalString(total.minus(inDocs)),
    total: decimalString(total),
  };
  ok(res, dto);
});

// ── Statements for a client or supplier ───────────────────────────────────────

export async function partyStatement(db: Db, q: PartyStatementQuery): Promise<PartyStatementDto> {
  const isClient = q.kind === 'client';
  const party = isClient
    ? await db.client.findUnique({ where: { id: q.partyId }, select: { id: true, code: true, name: true, email: true, billingAddress: true } })
    : await db.supplier.findUnique({ where: { id: q.partyId }, select: { id: true, code: true, name: true, email: true, address: true } });
  if (!party) throw notFound(isClient ? 'The client' : 'The supplier');
  const key = isClient ? 'receivables' : 'payables';
  const partyCol = isClient ? Prisma.sql`l."clientId"` : Prisma.sql`l."supplierId"`;
  const lines = await db.$queryRaw<
    { date: Date; entryId: string; number: string; reference: string | null; memo: string; currency: string; debit: Prisma.Decimal; credit: Prisma.Decimal; txnDebit: Prisma.Decimal; txnCredit: Prisma.Decimal }[]
  >`
    SELECT e."date", e."id" AS "entryId", e."number", e."reference", e."memo", e."currency",
      l."debit", l."credit", l."txnDebit", l."txnCredit"
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN ledger_accounts a ON a."id" = l."accountId" AND a."systemKey" = ${key}
    WHERE e."status" = 'posted' AND ${partyCol} = ${q.partyId}::uuid AND e."date" <= ${q.dateTo}::date
    ORDER BY e."date", e."number", l."lineNo"`;
  const currencies = new Set(lines.map((l) => l.currency));
  const own = currencies.size === 1 ? [...currencies][0]! : LEDGER_BASE_CURRENCY;
  const useTxn = own !== LEDGER_BASE_CURRENCY;
  // Positive raises the balance: what the client owes us, or what we owe the supplier.
  const signed = (l: (typeof lines)[number]) => {
    const dr = useTxn ? D(l.txnDebit) : D(l.debit);
    const cr = useTxn ? D(l.txnCredit) : D(l.credit);
    return isClient ? dr.minus(cr) : cr.minus(dr);
  };
  let balance = ZERO;
  const shown: PartyStatementDto['lines'] = [];
  for (const l of lines) {
    const amount = signed(l);
    const day = isoDateOnly(l.date);
    balance = balance.plus(amount);
    if (day < q.dateFrom) continue;
    shown.push({
      date: day,
      entryId: l.entryId,
      number: l.number,
      reference: l.reference,
      memo: l.memo,
      charge: decimalString(amount.gt(0) ? amount : ZERO),
      credit: decimalString(amount.lt(0) ? amount.neg() : ZERO),
      balance: decimalString(balance),
    });
  }
  const movement = shown.reduce((s, l) => s.plus(D(l.charge)).minus(D(l.credit)), ZERO);
  const opening = balance.minus(movement);

  // Ageing at the statement's end date, in the statement's currency where it has one.
  const docs = isClient ? (await openSalesAsAt(db, q.dateTo, q.partyId)).docs : await openBillsAsAt(db, q.dateTo, q.partyId);
  const buckets = emptyBuckets();
  for (const d of docs) buckets[d.bucket] = buckets[d.bucket].plus(useTxn ? d.balance : d.baseBalance);
  const inDocs = AGEING_BUCKETS.reduce((s, b) => s.plus(buckets[b]), ZERO);
  return {
    kind: q.kind,
    party: {
      id: party.id,
      code: party.code,
      name: party.name,
      email: party.email,
      address: 'billingAddress' in party ? party.billingAddress : 'address' in party ? party.address : null,
    },
    dateFrom: q.dateFrom,
    dateTo: q.dateTo,
    currency: own,
    opening: decimalString(opening),
    lines: shown,
    closing: decimalString(balance),
    ageing: { ...bucketStrings(buckets), other: decimalString(balance.minus(inDocs)) },
  };
}

function statementPrintable(s: PartyStatementDto): LedgerPrintable {
  const isClient = s.kind === 'client';
  return {
    title: `Statement of account: ${s.party.name}`,
    subtitle: `${longDate(s.dateFrom)} to ${longDate(s.dateTo)}`,
    meta: [
      [isClient ? 'Client' : 'Supplier', `${s.party.name} (${s.party.code})`],
      ['Period', `${s.dateFrom} to ${s.dateTo}`],
      ['Currency', s.currency],
    ],
    columns: [
      { label: 'Date', align: 'left', weight: 1.4 },
      { label: 'Number', align: 'left', weight: 1.6 },
      { label: 'Details', align: 'left', weight: 4.5 },
      { label: isClient ? 'Charges' : 'Billed', align: 'right', weight: 1.8 },
      { label: isClient ? 'Payments' : 'Paid', align: 'right', weight: 1.8 },
      { label: 'Balance', align: 'right', weight: 1.9 },
    ],
    rows: [
      { cells: [s.dateFrom, '', 'Balance brought forward', '', '', printAmount(s.opening)], style: 'subtotal' },
      ...s.lines.map((l) => ({
        cells: [l.date, l.number, l.reference && !l.memo.includes(l.reference) ? `${l.memo} (${l.reference})` : l.memo, printAmount(l.charge === '0.00' ? '' : l.charge), printAmount(l.credit === '0.00' ? '' : l.credit), printAmount(l.balance)],
        style: 'line' as const,
      })),
      { cells: [s.dateTo, '', isClient ? 'Amount due' : 'Balance owed', '', '', printAmount(s.closing)], style: 'total' },
      { cells: ['', '', '', '', '', ''], style: 'muted' },
      { cells: ['', '', 'How long it has been owing', '', '', ''], style: 'heading' },
      ...AGEING_BUCKETS.map((b) => ({ cells: ['', '', AGEING_TEXT[b], '', '', printAmount(s.ageing[b])], style: 'detail' as const })),
      ...(Number(s.ageing.other) !== 0
        ? [{ cells: ['', '', isClient ? 'Opening balance and other' : 'Not yet billed and other', '', '', printAmount(s.ageing.other)], style: 'detail' as const }]
        : []),
    ],
    notes: [
      `Amounts in ${s.currency}. Brackets mean ${isClient ? 'a credit in your favour' : 'the supplier owes us'}.`,
      ...(isClient ? ['Please contact us if anything on this statement does not agree with your records.'] : []),
    ],
  };
}

const AGEING_TEXT: Record<AgeingBucket, string> = {
  current: 'Not yet due',
  d1_30: '1 to 30 days overdue',
  d31_60: '31 to 60 days overdue',
  d61_90: '61 to 90 days overdue',
  over_90: 'More than 90 days overdue',
};

async function statementPdf(s: PartyStatementDto) {
  const printable = statementPrintable(s);
  return renderLedgerPdf(printable, await pdfCompany(printable.title));
}

booksPayablesRouter.get('/party-statement', async (req, res) => {
  ok(res, await partyStatement(prisma, parse(partyStatementQuerySchema, req.query)));
});

booksPayablesRouter.get('/party-statement/pdf', async (req, res) => {
  const s = await partyStatement(prisma, parse(partyStatementQuerySchema, req.query));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Statement-${s.party.code}-${s.dateTo}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(await statementPdf(s));
});

booksPayablesRouter.post('/party-statement/email', idempotent, async (req, res) => {
  const input = parse(partyStatementEmailSchema, req.body);
  if (!emailConfigured()) throw new AppError('SERVICE_UNAVAILABLE', EMAIL_NOT_CONFIGURED);
  const s = await partyStatement(prisma, input);
  const company = await pdfCompany('Statement');
  const intro = input.message?.trim() || `Dear ${s.party.name},\n\nPlease find attached your statement of account for ${longDate(s.dateFrom)} to ${longDate(s.dateTo)}. The balance on ${longDate(s.dateTo)} is ${s.currency} ${printAmount(s.closing)}.`;
  await sendEmail({
    to: input.to,
    toName: s.party.name,
    subject: `Statement of account from ${company.name}: ${s.dateTo}`,
    text: `${intro}\n\nKind regards,\n${company.name}`,
    attachments: [{ filename: `Statement-${s.party.code}-${s.dateTo}.pdf`, content: await statementPdf(s), contentType: 'application/pdf' }],
  });
  await recordAudit(prisma, actorFrom(req), {
    action: `${s.kind}.statement_emailed`,
    entityType: s.kind,
    entityId: s.party.id,
    summary: `Statement of account (${s.dateFrom} to ${s.dateTo}) emailed to ${input.to}`,
  });
  ok(res, { sent: true });
});
