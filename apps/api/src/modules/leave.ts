import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import {
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  leaveDays,
  leaveDecisionSchema,
  leaveListQuerySchema,
  leaveRequestInputSchema,
  uuid,
  type LeaveRequestDto,
} from '@tsm/shared';
import { getAuth } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, forbidden, invalidState, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { pageMeta, pageWindow } from '../lib/pagination';
import { prisma, type Db } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, iso, isoDateOnly, optionalIso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { emailConfigured, sendEmail } from '../services/email';
import { notify, notifyPermission } from '../services/notifications';

/**
 * Leave requests. Every signed-in member of staff can request leave and withdraw their own
 * pending request; only holders of leave.approve (administrators) see everyone's requests
 * and approve or reject them. The requester hears about the decision in the app and by email.
 */
export const leaveRouter = Router();

const include = {
  user: { select: { id: true, fullName: true, email: true } },
  decidedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.LeaveRequestInclude;
type LeaveRow = Prisma.LeaveRequestGetPayload<{ include: typeof include }>;

function toDto(r: LeaveRow): LeaveRequestDto {
  const startDate = isoDateOnly(r.startDate);
  const endDate = isoDateOnly(r.endDate);
  return {
    id: r.id,
    type: r.type,
    startDate,
    endDate,
    days: leaveDays(startDate, endDate),
    reason: r.reason,
    status: r.status,
    requestedBy: r.user,
    decidedBy: r.decidedBy,
    decidedAt: optionalIso(r.decidedAt),
    decisionNote: r.decisionNote,
    createdAt: iso(r.createdAt),
  };
}

async function loadLeave(db: Db, id: string) {
  const row = await db.leaveRequest.findUnique({ where: { id }, include });
  if (!row) throw notFound('The leave request');
  return row;
}

const period = (r: { startDate: string; endDate: string }) =>
  r.startDate === r.endDate ? r.startDate : `${r.startDate} to ${r.endDate}`;

leaveRouter.get('/', async (req, res) => {
  const ctx = getAuth(req);
  const query = parse(leaveListQuerySchema, req.query);
  if (query.scope === 'all' && !ctx.permissions.has('leave.approve')) throw forbidden();
  const where: Prisma.LeaveRequestWhereInput = {
    ...(query.scope === 'mine' ? { userId: ctx.profileId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.q ? { OR: [{ reason: { contains: query.q, mode: 'insensitive' } }, { user: { fullName: { contains: query.q, mode: 'insensitive' } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.leaveRequest.findMany({
      where,
      include,
      // Pending requests first, then the most recent leave.
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }, { createdAt: 'desc' }],
      ...pageWindow(query),
    }),
    prisma.leaveRequest.count({ where }),
  ]);
  ok(res, rows.map(toDto), pageMeta(query, total));
});

leaveRouter.get('/:id', async (req, res) => {
  const ctx = getAuth(req);
  const row = await loadLeave(prisma, parse(uuid, req.params.id));
  if (row.userId !== ctx.profileId && !ctx.permissions.has('leave.approve')) throw notFound('The leave request');
  ok(res, toDto(row));
});

leaveRouter.post('/', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(leaveRequestInputSchema, req.body);
  const startDate = dateFromIso(input.startDate);
  const endDate = dateFromIso(input.endDate);
  const row = await prisma.$transaction(async (tx) => {
    const overlap = await tx.leaveRequest.findFirst({
      where: {
        userId: ctx.profileId,
        status: { in: ['pending', 'approved'] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });
    if (overlap) {
      const message = `You already have ${overlap.status === 'approved' ? 'approved' : 'a pending request for'} leave from ${isoDateOnly(overlap.startDate)} to ${isoDateOnly(overlap.endDate)}.`;
      throw new AppError('VALIDATION_FAILED', message, { startDate: message });
    }
    const leave = await tx.leaveRequest.create({
      data: { userId: ctx.profileId, type: input.type, startDate, endDate, reason: input.reason },
      include,
    });
    const days = leaveDays(input.startDate, input.endDate);
    await recordAudit(tx, actorFrom(req), {
      action: 'leave.requested',
      entityType: 'leave_request',
      entityId: leave.id,
      summary: `${ctx.fullName} requested ${LEAVE_TYPE_LABELS[input.type].toLowerCase()} for ${days} day(s), ${period(input)}`,
    });
    await notifyPermission(tx, 'leave.approve', null, ctx.profileId, {
      type: 'leave',
      title: `${ctx.fullName} requested leave`,
      body: `${LEAVE_TYPE_LABELS[input.type]}, ${days} day(s): ${period(input)}`,
      link: `/leave?scope=all&open=${leave.id}`,
      dedupeKey: `leave-requested:${leave.id}`,
    });
    return leave;
  });
  created(res, toDto(row));
});

/** The requester withdraws a request nobody has decided on yet. */
leaveRouter.post('/:id/cancel', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const row = await prisma.$transaction(async (tx) => {
    const before = await loadLeave(tx, id);
    if (before.userId !== ctx.profileId) throw notFound('The leave request');
    if (before.status === 'cancelled') return before;
    if (before.status !== 'pending') throw invalidState('This request has already been decided, so it can’t be withdrawn.');
    const claimed = await tx.leaveRequest.updateMany({ where: { id, status: 'pending' }, data: { status: 'cancelled' } });
    if (claimed.count === 0) throw invalidState('This request was just decided. Reopen it to see the outcome.');
    await recordAudit(tx, actorFrom(req), {
      action: 'leave.withdrawn',
      entityType: 'leave_request',
      entityId: id,
      summary: `${ctx.fullName} withdrew their leave request for ${period(toDto(before))}`,
    });
    return loadLeave(tx, id);
  });
  ok(res, toDto(row));
});

leaveRouter.post('/:id/decision', async (req, res) => {
  const ctx = getAuth(req);
  if (!ctx.permissions.has('leave.approve')) throw forbidden();
  const id = parse(uuid, req.params.id);
  const { status, note } = parse(leaveDecisionSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await loadLeave(tx, id);
    if (before.status !== 'pending') {
      throw invalidState(`This request is already ${LEAVE_STATUS_LABELS[before.status].toLowerCase()}.`);
    }
    if (before.userId === ctx.profileId) throw invalidState('Another administrator has to decide on your own leave.');
    const claimed = await tx.leaveRequest.updateMany({
      where: { id, status: 'pending' },
      data: { status, decidedById: ctx.profileId, decidedAt: new Date(), decisionNote: note ?? null },
    });
    if (claimed.count === 0) throw invalidState('This request was just changed. Reopen it and try again.');
    const leave = toDto(before);
    await recordAudit(tx, actorFrom(req), {
      action: `leave.${status}`,
      entityType: 'leave_request',
      entityId: id,
      summary: `${status === 'approved' ? 'Approved' : 'Rejected'} ${before.user.fullName}'s leave for ${period(leave)}${note ? `: ${note}` : ''}`,
    });
    await notify(tx, [before.userId], {
      type: 'leave',
      title: `Your leave request was ${status}`,
      body: `${period(leave)}${note ? ` · ${note}` : ''}`,
      link: `/leave?open=${id}`,
      dedupeKey: `leave-decided:${id}`,
    });
    return loadLeave(tx, id);
  });
  const dto = toDto(row);
  ok(res, dto);

  // Best effort, after the decision is saved: the in-app notification is the record.
  if (emailConfigured()) {
    const lines = [
      `Hello ${dto.requestedBy.fullName},`,
      '',
      `Your request for ${LEAVE_TYPE_LABELS[dto.type].toLowerCase()} from ${dto.startDate} to ${dto.endDate} (${dto.days} day(s)) has been ${status}.`,
      ...(note ? ['', `Note from ${ctx.fullName}: ${note}`] : []),
    ];
    sendEmail({
      to: dto.requestedBy.email,
      toName: dto.requestedBy.fullName,
      subject: `Leave request ${status}`,
      text: lines.join('\n'),
    }).catch((error: unknown) => logger.warn({ err: error, leaveId: id }, 'Leave decision email failed'));
  }
});
