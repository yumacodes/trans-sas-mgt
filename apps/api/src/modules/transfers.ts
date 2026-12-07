import { Router, type NextFunction, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  canDoTransferStep,
  transferApproveSchema,
  transferAvailabilityQuerySchema,
  transferDispatchSchema,
  transferListQuerySchema,
  transferReasonSchema,
  transferReceiveSchema,
  transferRequestSchema,
  uuid,
  type TransferAvailabilityDto,
  type TransferBranchOptionDto,
  type TransferDto,
  type TransferQueueCountsDto,
} from '@tsm/shared';
import type { z } from 'zod';
import { getAuth, requireAnyPermission, requirePermission, type AuthContext } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, forbidden, invalidState, notFound } from '../lib/errors';
import { orderBy, pageMeta, pageWindow } from '../lib/pagination';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, decimalString, iso, optionalIso, optionalIsoDateOnly } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { canAccessBranch } from '../services/branch-scope';
import { getCompanySettings } from '../services/company-settings';
import { nextDocumentNumber } from '../services/document-numbers';
import { currentUnitCosts, recordMovement } from '../services/inventory';
import { notify, notifyLowStock, notifyPermission, usersWithPermission } from '../services/notifications';
import { pdfCompany } from '../services/pdf-company';
import { stockItemOptions } from '../services/pickers';
import { renderTransferPdf } from '../services/transfer-pdf';

/**
 * Stock transfers between branches (see packages/shared/src/schemas/transfer.ts for the
 * workflow). Stock only moves at two points, each in one transaction with the status change:
 * - dispatch: transfer_out at the source for what was loaded (the approval's reservation is
 *   released at the same time);
 * - receive: transfer_in at the destination for what was counted on arrival.
 * Anything loaded but not received is a discrepancy on the transfer, kept for follow-up.
 *
 * Separation of duties: nobody approves their own request, and the person who dispatched a
 * transfer can't also confirm its receipt.
 */
export const transfersRouter = Router();

const person = { select: { id: true, fullName: true } } as const;
const branch = { select: { id: true, code: true, name: true, managerUserId: true, isActive: true } } as const;

const include = {
  items: { orderBy: { position: 'asc' as const }, include: { stockItem: { select: { sku: true } } } },
  fromBranch: branch,
  toBranch: branch,
  requestedBy: person,
  decidedBy: person,
  dispatchedBy: person,
  receivedBy: person,
  cancelledBy: person,
} satisfies Prisma.StockTransferInclude;

type TransferRow = Prisma.StockTransferGetPayload<{ include: typeof include }>;

const qty = (d: Prisma.Decimal | string | number) => decimalString(new Prisma.Decimal(d), 3);
const optionalQty = (d: Prisma.Decimal | null) => (d === null ? null : qty(d));
/** For messages: 4 rather than 4.000. */
const plain = (d: Prisma.Decimal | string | number) => new Prisma.Decimal(d).toDecimalPlaces(3).toString();
const branchRef = (b: TransferRow['fromBranch']) => ({ id: b.id, code: b.code, name: b.name });

/* ---------- Who may do what ---------- */

const has = (ctx: AuthContext, key: Parameters<AuthContext['permissions']['has']>[0]) => ctx.permissions.has(key);

/** Request, dispatch or receive: never for approvers (see canDoTransferStep). */
const may = (ctx: AuthContext, action: 'request' | 'dispatch' | 'receive') => canDoTransferStep(ctx.permissions, action);

const APPROVER_ONLY_REVIEWS =
  'Administrators review transfers: they approve or reject them, but the help desk requests them, logistics dispatches them and the receiving branch confirms them.';

/** Route guard for the hands-on steps, with a clear message for approvers. */
function requireTransferStep(action: 'request' | 'dispatch' | 'receive') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const ctx = getAuth(req);
    if (has(ctx, 'transfers.approve')) throw new AppError('FORBIDDEN', APPROVER_ONLY_REVIEWS);
    if (!may(ctx, action)) throw forbidden();
    next();
  };
}

/** A receiving-branch representative: holds the receive permission, or manages the branch. Never an approver. */
const mayReceive = (ctx: AuthContext, t: Pick<TransferRow, 'toBranch'>) =>
  !has(ctx, 'transfers.approve') && (may(ctx, 'receive') || t.toBranch.managerUserId === ctx.profileId);

/** A representative of the receiving branch: works there (or everywhere), or manages it. */
function representsDestination(ctx: AuthContext, t: Pick<TransferRow, 'toBranchId' | 'toBranch'>) {
  return canAccessBranch(ctx, t.toBranchId) || t.toBranch.managerUserId === ctx.profileId;
}

function capabilities(ctx: AuthContext, t: TransferRow): TransferDto['can'] {
  const mine = t.requestedById === ctx.profileId;
  return {
    edit: t.status === 'requested' && mine && may(ctx, 'request'),
    approve: t.status === 'requested' && has(ctx, 'transfers.approve') && !mine,
    dispatch: t.status === 'approved' && may(ctx, 'dispatch') && canAccessBranch(ctx, t.fromBranchId),
    receive:
      t.status === 'in_transit' &&
      mayReceive(ctx, t) &&
      representsDestination(ctx, t) &&
      t.dispatchedById !== ctx.profileId,
    cancel:
      (t.status === 'requested' && (mine || has(ctx, 'transfers.approve'))) ||
      (t.status === 'approved' && has(ctx, 'transfers.approve')),
  };
}

/** Transfers the user can see: those of their branches, ones they asked for, or all. */
function visibleWhere(ctx: AuthContext): Prisma.StockTransferWhereInput {
  if (ctx.allBranches) return {};
  const ids = [...ctx.branchIds];
  return {
    OR: [
      { fromBranchId: { in: ids } },
      { toBranchId: { in: ids } },
      { requestedById: ctx.profileId },
      { toBranch: { managerUserId: ctx.profileId } },
    ],
  };
}

function isVisible(ctx: AuthContext, t: TransferRow) {
  return (
    ctx.allBranches ||
    canAccessBranch(ctx, t.fromBranchId) ||
    canAccessBranch(ctx, t.toBranchId) ||
    t.requestedById === ctx.profileId ||
    t.toBranch.managerUserId === ctx.profileId
  );
}

function toDto(t: TransferRow, ctx: AuthContext): TransferDto {
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    priority: t.priority,
    fromBranch: branchRef(t.fromBranch),
    toBranch: branchRef(t.toBranch),
    neededBy: optionalIsoDateOnly(t.neededBy),
    reason: t.reason,
    itemCount: t.items.length,
    items: t.items.map((i) => ({
      id: i.id,
      stockItemId: i.stockItemId,
      sku: i.stockItem.sku,
      name: i.name,
      unit: i.unit,
      requestedQuantity: qty(i.requestedQuantity),
      approvedQuantity: optionalQty(i.approvedQuantity),
      dispatchedQuantity: optionalQty(i.dispatchedQuantity),
      receivedQuantity: optionalQty(i.receivedQuantity),
    })),
    requestedBy: t.requestedBy,
    requestedAt: iso(t.createdAt),
    decidedBy: t.decidedBy,
    decidedAt: optionalIso(t.decidedAt),
    decisionNote: t.decisionNote,
    dispatchedBy: t.dispatchedBy,
    dispatchedAt: optionalIso(t.dispatchedAt),
    carrier: t.carrier,
    vehicleNumber: t.vehicleNumber,
    driverName: t.driverName,
    driverPhone: t.driverPhone,
    expectedArrival: optionalIsoDateOnly(t.expectedArrival),
    dispatchNote: t.dispatchNote,
    receivedBy: t.receivedBy,
    receivedAt: optionalIso(t.receivedAt),
    receiptNote: t.receiptNote,
    hasDiscrepancy: t.hasDiscrepancy,
    cancelledBy: t.cancelledBy,
    cancelledAt: optionalIso(t.cancelledAt),
    cancelReason: t.cancelReason,
    can: capabilities(ctx, t),
    updatedAt: iso(t.updatedAt),
  };
}

async function loadTransfer(db: Db, id: string) {
  const row = await db.stockTransfer.findUnique({ where: { id }, include });
  if (!row) throw notFound('The transfer');
  return row;
}

/** Loads a transfer for a change, locking its row so two people can't act on it at once. */
async function lockTransfer(tx: Tx, ctx: AuthContext, id: string) {
  await tx.$queryRaw`SELECT id FROM stock_transfers WHERE id = ${id}::uuid FOR UPDATE`;
  const row = await loadTransfer(tx, id);
  if (!isVisible(ctx, row)) throw notFound('The transfer');
  return row;
}

const changed = () => invalidState('This transfer was just changed by someone else. Reopen it to see where it stands.');

/* ---------- Stock reservations ---------- */

/** Changes the quantity held back for approved transfers at one branch, never below zero. */
async function reserve(tx: Tx, itemId: string, branchId: string, delta: Prisma.Decimal) {
  if (delta.isZero()) return;
  await tx.$executeRaw`
    INSERT INTO stock_balances (id, "itemId", "branchId", "quantityOnHand", "quantityReserved", "updatedAt")
    VALUES (gen_random_uuid(), ${itemId}::uuid, ${branchId}::uuid, 0, 0, now())
    ON CONFLICT ("itemId", "branchId") DO NOTHING`;
  await tx.$executeRaw`
    UPDATE stock_balances
    SET "quantityReserved" = GREATEST(0, "quantityReserved" + ${delta.toString()}::numeric), "updatedAt" = now()
    WHERE "itemId" = ${itemId}::uuid AND "branchId" = ${branchId}::uuid`;
}

async function releaseReservations(tx: Tx, t: TransferRow) {
  for (const line of [...t.items].sort((a, b) => a.stockItemId.localeCompare(b.stockItemId))) {
    if (line.approvedQuantity && line.approvedQuantity.gt(0)) {
      await reserve(tx, line.stockItemId, t.fromBranchId, line.approvedQuantity.neg());
    }
  }
}

/** On hand, reserved and available per item at one branch, with the rows locked. */
async function stockAt(tx: Tx | Db, branchId: string, itemIds: string[], lock = false) {
  const result = new Map<string, { onHand: Prisma.Decimal; reserved: Prisma.Decimal }>();
  if (itemIds.length === 0) return result;
  const ids = Prisma.join(itemIds.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await tx.$queryRaw<{ itemId: string; onHand: Prisma.Decimal; reserved: Prisma.Decimal }[]>`
    SELECT "itemId", "quantityOnHand" AS "onHand", "quantityReserved" AS reserved
    FROM stock_balances
    WHERE "branchId" = ${branchId}::uuid AND "itemId" IN (${ids})
    ORDER BY "itemId"
    ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
  for (const r of rows) result.set(r.itemId, { onHand: new Prisma.Decimal(r.onHand), reserved: new Prisma.Decimal(r.reserved) });
  return result;
}

/* ---------- Line quantities ---------- */

type LineInput = { lineId: string; quantity: string }[];

/**
 * Matches the submitted quantities to the transfer's lines. A line left out counts as zero;
 * each must stay within the limit set by the previous step.
 */
function quantitiesFor(
  t: TransferRow,
  input: LineInput,
  limit: (line: TransferRow['items'][number]) => Prisma.Decimal,
  overLimit: (line: TransferRow['items'][number], max: Prisma.Decimal) => string,
) {
  const lines = new Map(t.items.map((l, index) => [l.id, { line: l, index }]));
  const given = new Map<string, Prisma.Decimal>();
  for (const entry of input) {
    const found = lines.get(entry.lineId);
    if (!found) {
      const message = 'One of the lines is not on this transfer. Reopen it and try again.';
      throw new AppError('VALIDATION_FAILED', message, { items: message });
    }
    given.set(entry.lineId, new Prisma.Decimal(entry.quantity));
  }
  return t.items.map((line, index) => {
    const quantity = given.get(line.id) ?? new Prisma.Decimal(0);
    const max = limit(line);
    if (quantity.gt(max)) {
      const message = overLimit(line, max);
      throw new AppError('VALIDATION_FAILED', message, { [`items.${index}.quantity`]: message, items: message });
    }
    return { line, index, quantity };
  });
}

/* ---------- Helpers ---------- */

async function activeBranches(tx: Tx, fromBranchId: string, toBranchId: string) {
  const rows = await tx.branch.findMany({
    where: { id: { in: [fromBranchId, toBranchId] } },
    select: { id: true, name: true, isActive: true },
  });
  const byId = new Map(rows.map((b) => [b.id, b]));
  const from = byId.get(fromBranchId);
  const to = byId.get(toBranchId);
  if (!from?.isActive) {
    const message = 'Choose an active branch to send the stock.';
    throw new AppError('VALIDATION_FAILED', message, { fromBranchId: message });
  }
  if (!to?.isActive) {
    const message = 'Choose an active branch to receive the stock.';
    throw new AppError('VALIDATION_FAILED', message, { toBranchId: message });
  }
  return { from, to };
}

type RequestInput = z.output<typeof transferRequestSchema>;

/** Checks a request's branches and items and returns the lines to store. */
async function prepareRequest(tx: Tx, ctx: AuthContext, input: RequestInput) {
  const branches = await activeBranches(tx, input.fromBranchId, input.toBranchId);
  if (!canAccessBranch(ctx, input.fromBranchId) && !canAccessBranch(ctx, input.toBranchId)) {
    const message = 'You can only request transfers to or from a branch you work in.';
    throw new AppError('VALIDATION_FAILED', message, { toBranchId: message });
  }
  const found = await tx.stockItem.findMany({
    where: { id: { in: input.items.map((i) => i.stockItemId) } },
    select: { id: true, name: true, unit: true, isActive: true, approvalStatus: true },
  });
  const items = new Map(found.map((i) => [i.id, i]));
  const lines = input.items.map((line, position) => {
    const item = items.get(line.stockItemId);
    if (!item || !item.isActive || item.approvalStatus !== 'approved') {
      const message = 'This item no longer exists, is inactive or is awaiting approval. Pick another.';
      throw new AppError('VALIDATION_FAILED', message, { [`items.${position}.stockItemId`]: message });
    }
    return { position, stockItemId: item.id, name: item.name, unit: item.unit, requestedQuantity: line.quantity };
  });
  return { ...branches, lines };
}

const describe = (t: Pick<TransferRow, 'number' | 'fromBranch' | 'toBranch'>) =>
  `${t.number} (${t.fromBranch.name} → ${t.toBranch.name})`;
const link = (id: string) => `/transfers?open=${id}`;

/* ---------- Routes ---------- */

transfersRouter.use(
  requireAnyPermission('transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive'),
);

/** Every active branch, since stock may be asked of a branch the requester doesn't work in. */
transfersRouter.get('/branches', async (req, res) => {
  const ctx = getAuth(req);
  const rows = await prisma.branch.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true },
    orderBy: { name: 'asc' },
  });
  ok<TransferBranchOptionDto[]>(res, rows.map((b) => ({ ...b, mine: !ctx.allBranches && ctx.branchIds.includes(b.id) })));
});

/** Approved, active items for the request form. */
transfersRouter.get('/items', requireAnyPermission('transfers.request', 'transfers.approve'), async (req, res) => {
  ok(res, await stockItemOptions(req));
});

/** What a branch holds of some items, so a request can ask for what is actually there. */
transfersRouter.get(
  '/availability',
  requireAnyPermission('transfers.request', 'transfers.approve', 'transfers.dispatch'),
  async (req, res) => {
    const { branchId, itemIds } = parse(transferAvailabilityQuerySchema, req.query);
    const stock = await stockAt(prisma, branchId, itemIds);
    ok<TransferAvailabilityDto[]>(
      res,
      itemIds.map((id) => {
        const s = stock.get(id) ?? { onHand: new Prisma.Decimal(0), reserved: new Prisma.Decimal(0) };
        const available = Prisma.Decimal.max(0, s.onHand.minus(s.reserved));
        return { stockItemId: id, onHand: qty(s.onHand), reserved: qty(s.reserved), available: qty(available) };
      }),
    );
  },
);

function queueWhere(ctx: AuthContext, queue: string | undefined): Prisma.StockTransferWhereInput | null {
  const mineBranches = ctx.allBranches ? {} : { in: [...ctx.branchIds] };
  switch (queue) {
    case 'approve':
      return has(ctx, 'transfers.approve') ? { status: 'requested', requestedById: { not: ctx.profileId } } : null;
    case 'dispatch':
      return may(ctx, 'dispatch') ? { status: 'approved', fromBranchId: mineBranches } : null;
    case 'receive':
      if (has(ctx, 'transfers.approve')) return null;
      return {
        status: 'in_transit',
        OR: [
          ...(may(ctx, 'receive') ? [{ toBranchId: mineBranches }] : []),
          { toBranch: { managerUserId: ctx.profileId } },
        ],
        NOT: { dispatchedById: ctx.profileId },
      };
    case 'mine':
      return { requestedById: ctx.profileId };
    default:
      return {};
  }
}

/** How many transfers wait on the signed-in user, for the tab counts and the menu. */
transfersRouter.get('/queue-counts', async (req, res) => {
  const ctx = getAuth(req);
  const count = async (queue: 'approve' | 'dispatch' | 'receive') => {
    const where = queueWhere(ctx, queue);
    return where ? prisma.stockTransfer.count({ where: { AND: [visibleWhere(ctx), where] } }) : 0;
  };
  const [approve, dispatch, receive] = await Promise.all([count('approve'), count('dispatch'), count('receive')]);
  ok<TransferQueueCountsDto>(res, { approve, dispatch, receive });
});

transfersRouter.get('/', async (req, res) => {
  const ctx = getAuth(req);
  const query = parse(transferListQuerySchema, req.query);
  const queue = queueWhere(ctx, query.queue);
  if (!queue) {
    ok(res, [], pageMeta(query, 0));
    return;
  }
  const and: Prisma.StockTransferWhereInput[] = [visibleWhere(ctx), queue];
  if (query.status) and.push({ status: query.status });
  if (query.branchId) {
    and.push(
      query.direction === 'in'
        ? { toBranchId: query.branchId }
        : query.direction === 'out'
          ? { fromBranchId: query.branchId }
          : { OR: [{ fromBranchId: query.branchId }, { toBranchId: query.branchId }] },
    );
  }
  if (query.q) {
    and.push({
      OR: [
        { number: { contains: query.q, mode: 'insensitive' } },
        { reason: { contains: query.q, mode: 'insensitive' } },
        { items: { some: { name: { contains: query.q, mode: 'insensitive' } } } },
        { requestedBy: { fullName: { contains: query.q, mode: 'insensitive' } } },
      ],
    });
  }
  const where: Prisma.StockTransferWhereInput = { AND: and };
  const sort = orderBy<Prisma.StockTransferOrderByWithRelationInput[]>(
    query.sort,
    {
      number: (dir) => [{ number: dir }],
      requestedAt: (dir) => [{ createdAt: dir }],
      neededBy: (dir) => [{ neededBy: { sort: dir, nulls: 'last' } }, { createdAt: 'desc' }],
      status: (dir) => [{ status: dir }, { createdAt: 'desc' }],
    },
    // Urgent first, then the newest.
    [{ priority: 'desc' }, { createdAt: 'desc' }],
  );
  const [rows, total] = await Promise.all([
    prisma.stockTransfer.findMany({ where, orderBy: sort, include, ...pageWindow(query) }),
    prisma.stockTransfer.count({ where }),
  ]);
  ok(res, rows.map((r) => toDto(r, ctx)), pageMeta(query, total));
});

transfersRouter.get('/:id', async (req, res) => {
  const ctx = getAuth(req);
  const row = await loadTransfer(prisma, parse(uuid, req.params.id));
  if (!isVisible(ctx, row)) throw notFound('The transfer');
  ok(res, toDto(row, ctx));
});

transfersRouter.get('/:id/pdf', async (req, res) => {
  const ctx = getAuth(req);
  const row = await loadTransfer(prisma, parse(uuid, req.params.id));
  if (!isVisible(ctx, row)) throw notFound('The transfer');
  const pdf = await renderTransferPdf(toDto(row, ctx), await pdfCompany('Stock Transfer Note'));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${row.number}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

/** A new request, waiting for an administrator. */
transfersRouter.post('/', requireTransferStep('request'), idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(transferRequestSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const { from, to, lines } = await prepareRequest(tx, ctx, input);
    const transfer = await tx.stockTransfer.create({
      data: {
        number: await nextDocumentNumber(tx, 'transfer'),
        fromBranchId: from.id,
        toBranchId: to.id,
        priority: input.priority,
        neededBy: input.neededBy ? dateFromIso(input.neededBy) : null,
        reason: input.reason,
        requestedById: ctx.profileId,
        items: { create: lines },
      },
      include,
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.requested',
      entityType: 'stock_transfer',
      entityId: transfer.id,
      summary: `Transfer ${describe(transfer)} requested: ${lines.length} item(s)${input.priority === 'urgent' ? ', urgent' : ''}`,
    });
    await notifyPermission(tx, 'transfers.approve', null, ctx.profileId, {
      type: 'transfer',
      title: `${input.priority === 'urgent' ? 'Urgent: ' : ''}transfer ${transfer.number} needs approval`,
      body: `${ctx.fullName} asked for ${lines.length} item(s) from ${from.name} to ${to.name}.`,
      link: link(transfer.id),
      dedupeKey: `transfer-requested:${transfer.id}`,
    });
    return transfer;
  });
  created(res, toDto(row, ctx));
});

/** The requester changes a request nobody has decided on yet. */
transfersRouter.put('/:id', requireTransferStep('request'), async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(transferRequestSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.requestedById !== ctx.profileId) throw forbidden();
    if (before.status !== 'requested') throw invalidState('This request has already been decided, so it can’t be changed.');
    const { from, to, lines } = await prepareRequest(tx, ctx, input);
    await tx.stockTransfer.update({
      where: { id },
      data: {
        fromBranchId: from.id,
        toBranchId: to.id,
        priority: input.priority,
        neededBy: input.neededBy ? dateFromIso(input.neededBy) : null,
        reason: input.reason,
      },
    });
    await tx.stockTransferItem.deleteMany({ where: { transferId: id } });
    await tx.stockTransferItem.createMany({ data: lines.map((l) => ({ ...l, transferId: id })) });
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.updated',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer request ${before.number} changed`,
    });
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

/**
 * An administrator approves, possibly fewer than asked. The approved stock must be free at
 * the source (on hand less what other approved transfers hold) and is reserved for this one.
 */
transfersRouter.post('/:id/approve', requirePermission('transfers.approve'), async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(transferApproveSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.status !== 'requested') throw invalidState('This request has already been decided.');
    if (before.requestedById === ctx.profileId) {
      throw invalidState('Another administrator has to approve a transfer you requested yourself.');
    }
    await activeBranches(tx, before.fromBranchId, before.toBranchId);
    const lines = quantitiesFor(
      before,
      input.items,
      (l) => l.requestedQuantity,
      (l, max) => `Approve at most the ${plain(max)} ${l.unit} of ${l.name} that was asked for.`,
    );

    const stock = await stockAt(tx, before.fromBranchId, lines.map((l) => l.line.stockItemId), true);
    const { allowNegativeStock } = await getCompanySettings(tx);
    for (const { line, index, quantity } of lines) {
      if (quantity.isZero() || allowNegativeStock) continue;
      const s = stock.get(line.stockItemId);
      const available = s ? Prisma.Decimal.max(0, s.onHand.minus(s.reserved)) : new Prisma.Decimal(0);
      if (quantity.gt(available)) {
        const message = `${before.fromBranch.name} has only ${plain(available)} ${line.unit} of ${line.name} free to send. Approve less, or reject the request.`;
        throw new AppError('VALIDATION_FAILED', message, { [`items.${index}.quantity`]: message, items: message });
      }
    }

    const claimed = await tx.stockTransfer.updateMany({
      where: { id, status: 'requested' },
      data: { status: 'approved', decidedById: ctx.profileId, decidedAt: new Date(), decisionNote: input.note ?? null },
    });
    if (claimed.count === 0) throw changed();
    for (const { line, quantity } of [...lines].sort((a, b) => a.line.stockItemId.localeCompare(b.line.stockItemId))) {
      await tx.stockTransferItem.update({ where: { id: line.id }, data: { approvedQuantity: quantity } });
      await reserve(tx, line.stockItemId, before.fromBranchId, quantity);
    }
    const reduced = lines.filter((l) => l.quantity.lt(l.line.requestedQuantity)).length;
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.approved',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer ${describe(before)} approved${reduced ? ` with ${reduced} line(s) reduced` : ''}${input.note ? `: ${input.note}` : ''}`,
    });
    await notify(tx, [before.requestedById], {
      type: 'transfer',
      title: `Transfer ${before.number} was approved`,
      body: reduced ? `${reduced} line(s) were approved for less than you asked.` : 'Logistics will dispatch it.',
      link: link(id),
      dedupeKey: `transfer-approved:${id}`,
    });
    await notifyPermission(tx, 'transfers.dispatch', before.fromBranchId, ctx.profileId, {
      type: 'transfer',
      title: `${before.priority === 'urgent' ? 'Urgent: ' : ''}dispatch transfer ${before.number}`,
      body: `Approved: ${before.fromBranch.name} → ${before.toBranch.name}. Load it and record the dispatch.`,
      link: link(id),
      dedupeKey: `transfer-to-dispatch:${id}`,
    });
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

transfersRouter.post('/:id/reject', requirePermission('transfers.approve'), async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(transferReasonSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.status !== 'requested') throw invalidState('This request has already been decided.');
    if (before.requestedById === ctx.profileId) {
      throw invalidState('Another administrator has to decide on a transfer you requested. You can cancel it instead.');
    }
    const claimed = await tx.stockTransfer.updateMany({
      where: { id, status: 'requested' },
      data: { status: 'rejected', decidedById: ctx.profileId, decidedAt: new Date(), decisionNote: reason },
    });
    if (claimed.count === 0) throw changed();
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.rejected',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer ${describe(before)} rejected: ${reason}`,
    });
    await notify(tx, [before.requestedById], {
      type: 'transfer',
      title: `Transfer ${before.number} was rejected`,
      body: reason,
      link: link(id),
      dedupeKey: `transfer-rejected:${id}`,
    });
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

/**
 * Logistics loads the goods. What is loaded leaves the source branch now; the reservation
 * from approval is released, so anything approved but not loaded is free again.
 */
transfersRouter.post('/:id/dispatch', requireTransferStep('dispatch'), idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(transferDispatchSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.status !== 'approved') {
      throw invalidState(before.status === 'requested' ? 'This transfer hasn’t been approved yet.' : 'This transfer has already left or been closed.');
    }
    if (!canAccessBranch(ctx, before.fromBranchId)) {
      throw new AppError('FORBIDDEN', `Only logistics staff of ${before.fromBranch.name} can dispatch this transfer.`);
    }
    await activeBranches(tx, before.fromBranchId, before.toBranchId);
    const lines = quantitiesFor(
      before,
      input.items,
      (l) => l.approvedQuantity ?? new Prisma.Decimal(0),
      (l, max) => `Only ${plain(max)} ${l.unit} of ${l.name} was approved.`,
    );
    const short = lines.filter((l) => l.quantity.lt(l.line.approvedQuantity ?? 0));
    if (short.length && !input.note) {
      const message = 'Say why less than the approved quantity is being sent.';
      throw new AppError('VALIDATION_FAILED', message, { note: message });
    }

    const claimed = await tx.stockTransfer.updateMany({
      where: { id, status: 'approved' },
      data: {
        status: 'in_transit',
        dispatchedById: ctx.profileId,
        dispatchedAt: new Date(),
        carrier: input.carrier ?? null,
        vehicleNumber: input.vehicleNumber ?? null,
        driverName: input.driverName ?? null,
        driverPhone: input.driverPhone ?? null,
        expectedArrival: input.expectedArrival ? dateFromIso(input.expectedArrival) : null,
        dispatchNote: input.note ?? null,
      },
    });
    if (claimed.count === 0) throw changed();

    await releaseReservations(tx, before);
    const costs = await currentUnitCosts(
      tx,
      await tx.stockItem.findMany({
        where: { id: { in: lines.map((l) => l.line.stockItemId) } },
        select: { id: true, purchaseCost: true },
      }),
    );
    // Lock order: item id, as everywhere else stock moves.
    for (const { line, index, quantity } of [...lines].sort((a, b) => a.line.stockItemId.localeCompare(b.line.stockItemId))) {
      await tx.stockTransferItem.update({ where: { id: line.id }, data: { dispatchedQuantity: quantity } });
      if (quantity.isZero()) continue;
      await recordMovement(tx, {
        itemId: line.stockItemId,
        branchId: before.fromBranchId,
        type: 'transfer_out',
        quantity,
        unitCost: costs.get(line.stockItemId) ?? null,
        sourceType: 'stock_transfer',
        sourceId: id,
        reference: before.number,
        note: `Dispatched to ${before.toBranch.name}`,
        actorId: ctx.profileId,
        onShortage: (available) => {
          const message = `${before.fromBranch.name} has only ${plain(available)} ${line.unit} of ${line.name} on hand. Send less, or correct the stock first.`;
          return new AppError('VALIDATION_FAILED', message, { [`items.${index}.quantity`]: message, items: message });
        },
      });
    }
    await notifyLowStock(tx, before.fromBranchId, lines.map((l) => l.line.stockItemId));

    const sent = lines.filter((l) => l.quantity.gt(0)).length;
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.dispatched',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer ${describe(before)} dispatched: ${sent} item(s)${short.length ? `, ${short.length} short of approval` : ''}${input.vehicleNumber ? `, vehicle ${input.vehicleNumber}` : ''}`,
    });
    const receivers = await usersWithPermission(tx, 'transfers.receive', before.toBranchId);
    await notify(
      tx,
      [...receivers, ...(before.toBranch.managerUserId ? [before.toBranch.managerUserId] : [])].filter((u) => u !== ctx.profileId),
      {
        type: 'transfer',
        title: `Transfer ${before.number} is on its way to ${before.toBranch.name}`,
        body: `${sent} item(s) from ${before.fromBranch.name}${input.expectedArrival ? `, expected ${input.expectedArrival}` : ''}. Count them on arrival and confirm receipt.`,
        link: link(id),
        dedupeKey: `transfer-dispatched:${id}`,
      },
    );
    await notify(tx, [before.requestedById].filter((u) => u !== ctx.profileId), {
      type: 'transfer',
      title: `Transfer ${before.number} has been dispatched`,
      link: link(id),
      dedupeKey: `transfer-dispatched-requester:${id}`,
    });
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

/**
 * A representative of the receiving branch counts what arrived. Only that enters stock; a
 * shortfall needs a note and is flagged as a discrepancy for the administrators.
 */
transfersRouter.post('/:id/receive', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(transferReceiveSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.status !== 'in_transit') {
      throw invalidState(before.status === 'received' ? 'This transfer has already been received.' : 'This transfer hasn’t been dispatched yet.');
    }
    if (has(ctx, 'transfers.approve')) throw new AppError('FORBIDDEN', APPROVER_ONLY_REVIEWS);
    if (!mayReceive(ctx, before) || !representsDestination(ctx, before)) {
      throw new AppError('FORBIDDEN', `Only a representative of ${before.toBranch.name} can confirm this delivery.`);
    }
    if (before.dispatchedById === ctx.profileId) {
      throw invalidState('Someone other than the person who dispatched it has to confirm what arrived.');
    }
    const lines = quantitiesFor(
      before,
      input.items,
      (l) => l.dispatchedQuantity ?? new Prisma.Decimal(0),
      (l, max) => `Only ${plain(max)} ${l.unit} of ${l.name} was sent. Count again, or report the extra separately.`,
    );
    const short = lines.filter((l) => l.quantity.lt(l.line.dispatchedQuantity ?? 0));
    if (short.length && !input.note) {
      const message = 'Describe what was missing or damaged.';
      throw new AppError('VALIDATION_FAILED', message, { note: message });
    }

    const claimed = await tx.stockTransfer.updateMany({
      where: { id, status: 'in_transit' },
      data: {
        status: 'received',
        receivedById: ctx.profileId,
        receivedAt: new Date(),
        receiptNote: input.note ?? null,
        hasDiscrepancy: short.length > 0,
      },
    });
    if (claimed.count === 0) throw changed();

    const costs = await currentUnitCosts(
      tx,
      await tx.stockItem.findMany({
        where: { id: { in: lines.map((l) => l.line.stockItemId) } },
        select: { id: true, purchaseCost: true },
      }),
    );
    for (const { line, quantity } of [...lines].sort((a, b) => a.line.stockItemId.localeCompare(b.line.stockItemId))) {
      await tx.stockTransferItem.update({ where: { id: line.id }, data: { receivedQuantity: quantity } });
      if (quantity.isZero()) continue;
      await recordMovement(tx, {
        itemId: line.stockItemId,
        branchId: before.toBranchId,
        type: 'transfer_in',
        quantity,
        unitCost: costs.get(line.stockItemId) ?? null,
        sourceType: 'stock_transfer',
        sourceId: id,
        reference: before.number,
        note: `Received from ${before.fromBranch.name}`,
        actorId: ctx.profileId,
      });
    }

    const shortSummary = short
      .map((l) => `${l.line.name}: ${plain(l.quantity)} of ${plain(l.line.dispatchedQuantity ?? 0)} ${l.line.unit}`)
      .join('; ');
    await recordAudit(tx, actorFrom(req), {
      action: short.length ? 'transfer.received_short' : 'transfer.received',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer ${describe(before)} received${short.length ? ` with a shortfall (${shortSummary})` : ' in full'}`,
    });
    const involved = [before.requestedById, before.decidedById, before.dispatchedById].filter(
      (u): u is string => Boolean(u) && u !== ctx.profileId,
    );
    await notify(tx, involved, {
      type: 'transfer',
      title: short.length
        ? `Transfer ${before.number} arrived short`
        : `Transfer ${before.number} was received at ${before.toBranch.name}`,
      body: short.length ? `${shortSummary}. ${input.note ?? ''}`.trim() : undefined,
      link: link(id),
      dedupeKey: `transfer-received:${id}`,
    });
    if (short.length) {
      await notifyPermission(tx, 'transfers.approve', null, ctx.profileId, {
        type: 'transfer',
        title: `Discrepancy on transfer ${before.number}`,
        body: `${shortSummary}. ${input.note ?? ''}`.trim(),
        link: link(id),
        dedupeKey: `transfer-discrepancy:${id}`,
      });
    }
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

/**
 * Stops a transfer before it leaves: the requester while it awaits approval, an administrator
 * until dispatch. Reserved stock is freed.
 */
transfersRouter.post('/:id/cancel', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(transferReasonSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await lockTransfer(tx, ctx, id);
    if (before.status === 'cancelled') return before;
    if (before.status === 'in_transit' || before.status === 'received') {
      throw invalidState('This transfer has already left the branch, so it can’t be cancelled. Confirm what arrives instead.');
    }
    if (before.status === 'rejected') throw invalidState('This request was rejected, so there is nothing to cancel.');
    if (!capabilities(ctx, before).cancel) throw forbidden();
    const claimed = await tx.stockTransfer.updateMany({
      where: { id, status: before.status },
      data: { status: 'cancelled', cancelledById: ctx.profileId, cancelledAt: new Date(), cancelReason: reason },
    });
    if (claimed.count === 0) throw changed();
    if (before.status === 'approved') await releaseReservations(tx, before);
    await recordAudit(tx, actorFrom(req), {
      action: 'transfer.cancelled',
      entityType: 'stock_transfer',
      entityId: id,
      summary: `Transfer ${describe(before)} cancelled: ${reason}`,
    });
    const told = [before.requestedById, ...(before.status === 'approved' ? await usersWithPermission(tx, 'transfers.dispatch', before.fromBranchId) : [])];
    await notify(
      tx,
      told.filter((u) => u !== ctx.profileId),
      { type: 'transfer', title: `Transfer ${before.number} was cancelled`, body: reason, link: link(id), dedupeKey: `transfer-cancelled:${id}` },
    );
    return loadTransfer(tx, id);
  });
  ok(res, toDto(row, ctx));
});

