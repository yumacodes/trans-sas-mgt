import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import type { Message, MessageRecipient, Prisma, UserProfile } from '@prisma/client';
import {
  MESSAGE_ATTACHMENT_MAX_BYTES,
  MESSAGE_MAX_RECIPIENTS,
  MESSAGE_RECIPIENT_PREVIEW_LIMIT,
  messageAudienceRequestSchema,
  messageInputSchema,
  messageListQuerySchema,
  messageFiltersSchema,
  renderTemplate,
  uuid,
  type MessageAttachmentDto,
  type MessageAudiencePreviewDto,
  type MessageDetailDto,
  type MessageDto,
  type MessageRecipientDto,
} from '@tsm/shared';
import { getAuth, requireAnyPermission, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, invalidState, notFound } from '../lib/errors';
import { runAfterResponse } from '../lib/background';
import { orderBy, pageMeta, pageWindow } from '../lib/pagination';
import { prisma } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { iso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { emailConfig, verifyEmailTransport } from '../services/email';
import { whatsappConfig } from '../services/whatsapp';
import {
  assertChannelAvailable,
  contactFor,
  dispatchMessage,
  finaliseMessage,
  isDispatching,
  overRecipientLimit,
  recipientCreateData,
  resolveRecipients,
} from '../services/messaging';
import {
  attachmentDtosWithLinks,
  attachmentsByMessage,
  attachmentsOf,
  claimAttachments,
  removeDraftAttachment,
  storeDraftAttachment,
  toAttachmentDto,
} from '../services/message-attachments';

/**
 * Communication: one composed message delivered by email or WhatsApp to clients, staff users or
 * branch managers. Sending is authorised by `messages.send`; the history needs
 * `messages.read`. Recipients are resolved server-side (see services/messaging.ts).
 */
export const messagesRouter = Router();

function toDto(
  row: Message & { createdBy: Pick<UserProfile, 'id' | 'fullName'> | null },
  attachments: MessageAttachmentDto[] = [],
): MessageDto {
  return {
    id: row.id,
    channel: row.channel,
    audience: row.audience,
    filters: messageFiltersSchema.catch({}).parse(row.filters),
    subject: row.subject,
    body: row.body,
    status: row.status,
    recipientCount: row.recipientCount,
    sentCount: row.sentCount,
    failedCount: row.failedCount,
    skippedCount: row.skippedCount,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
    completedAt: row.completedAt ? iso(row.completedAt) : null,
    attachments,
  };
}

function toRecipientDto(row: MessageRecipient): MessageRecipientDto {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    error: row.error,
    sentAt: row.sentAt ? iso(row.sentAt) : null,
  };
}

const include = { createdBy: { select: { id: true, fullName: true } } } as const;

/** Whether outbound email is set up. Drives the setup notice on the Communication page. */
messagesRouter.get(
  '/email-config',
  requireAnyPermission('messages.read', 'messages.send'),
  (_req, res) => {
    ok(res, emailConfig());
  },
);

/** Whether WhatsApp (SMESS) is set up. Drives the WhatsApp notice on the Communication page. */
messagesRouter.get(
  '/whatsapp-config',
  requireAnyPermission('messages.read', 'messages.send'),
  (_req, res) => {
    ok(res, whatsappConfig());
  },
);

/** Checks the SMTP settings without sending anything. */
messagesRouter.post('/email-config/test', requirePermission('messages.send'), async (_req, res) => {
  await verifyEmailTransport();
  ok(res, { ok: true });
});

/**
 * Count and list the recipients an audience resolves to, and show the message as the
 * first of them would receive it. Read-only; it is a POST because the filters and the
 * message text are a body, not a query string.
 */
messagesRouter.post('/audience', requirePermission('messages.send'), async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(messageAudienceRequestSchema, req.body);
  const resolved = await resolveRecipients(ctx, input.audience, input.filters, input.recipientIds);
  const overLimit = overRecipientLimit(resolved);
  const recipients = resolved.slice(0, MESSAGE_MAX_RECIPIENTS);
  const deliverable = recipients.filter((r) => contactFor(r, input.channel));
  const first = deliverable[0];
  const preview: MessageAudiencePreviewDto = {
    total: recipients.length,
    deliverable: deliverable.length,
    withoutContact: recipients.length - deliverable.length,
    recipients: recipients.slice(0, MESSAGE_RECIPIENT_PREVIEW_LIMIT).map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      contact: contactFor(r, input.channel),
      detail: r.detail,
    })),
    truncated: recipients.length > MESSAGE_RECIPIENT_PREVIEW_LIMIT,
    sample:
      first && (input.subject || input.body)
        ? {
            name: first.name,
            contact: contactFor(first, input.channel)!,
            subject: renderTemplate(input.subject ?? '', first.values),
            body: renderTemplate(input.body ?? '', first.values),
          }
        : null,
    overLimit,
    limit: MESSAGE_MAX_RECIPIENTS,
  };
  ok(res, preview);
});

messagesRouter.get('/', requirePermission('messages.read'), async (req, res) => {
  const query = parse(messageListQuerySchema, req.query);
  const where: Prisma.MessageWhereInput = {
    ...(query.audience ? { audience: query.audience } : {}),
    ...(query.channel ? { channel: query.channel } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.q ? { subject: { contains: query.q, mode: 'insensitive' } } : {}),
  };
  const sort = orderBy<Prisma.MessageOrderByWithRelationInput>(
    query.sort,
    {
      createdAt: (dir) => ({ createdAt: dir }),
      subject: (dir) => ({ subject: dir }),
      recipientCount: (dir) => ({ recipientCount: dir }),
    },
    { createdAt: 'desc' },
  );
  const [rows, total] = await Promise.all([
    prisma.message.findMany({ where, orderBy: sort, include, ...pageWindow(query) }),
    prisma.message.count({ where }),
  ]);
  const files = await attachmentsByMessage(rows.map((r) => r.id));
  ok(res, rows.map((r) => toDto(r, files.get(r.id) ?? [])), pageMeta(query, total));
});

messagesRouter.get('/:id', requirePermission('messages.read'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const row = await prisma.message.findUnique({
    where: { id },
    include: { ...include, recipients: { orderBy: [{ status: 'asc' }, { name: 'asc' }] } },
  });
  if (!row) throw notFound('The message');
  const detail: MessageDetailDto = {
    ...toDto(row, await attachmentDtosWithLinks(id)),
    recipients: row.recipients.map(toRecipientDto),
  };
  ok(res, detail);
});

/* ---------- Attachments ---------- */

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MESSAGE_ATTACHMENT_MAX_BYTES, files: 1 } });
function acceptFile(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const message = `Each file must be ${MESSAGE_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB or smaller.`;
      return next(new AppError('VALIDATION_FAILED', message, { file: message }));
    }
    next(err);
  });
}

const uploadLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError('RATE_LIMITED', 'Too many files have been uploaded from here in the last hour. Wait a while and try again.')),
});

/** Uploads one file while a message is being written. It is sent only if the message is. */
messagesRouter.post('/attachments', requirePermission('messages.send'), uploadLimiter, acceptFile, async (req, res) => {
  const ctx = getAuth(req);
  const file = req.file;
  if (!file) throw new AppError('VALIDATION_FAILED', 'Choose a file to attach.', { file: 'Choose a file to attach.' });
  const row = await storeDraftAttachment(ctx.profileId, file);
  created(res, toAttachmentDto(row));
});

/** Removes a file from the message being written. Files already sent stay with their message. */
messagesRouter.delete('/attachments/:id', requirePermission('messages.send'), async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  if (!(await removeDraftAttachment(id, ctx.profileId))) throw notFound('The file');
  ok(res, { removed: true });
});

/** Sending reaches people outside the company, so it gets its own tighter limit. */
const sendLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(
      new AppError(
        'RATE_LIMITED',
        'Too many messages have been sent from here in the last hour. Wait a while and try again.',
      ),
    ),
});

messagesRouter.post(
  '/',
  requirePermission('messages.send'),
  sendLimiter,
  idempotent,
  async (req, res) => {
    const ctx = getAuth(req);
    const input = parse(messageInputSchema, req.body);
    assertChannelAvailable(input.channel);

    const resolved = await resolveRecipients(
      ctx,
      input.audience,
      input.filters,
      input.recipientIds,
    );
    if (overRecipientLimit(resolved)) {
      throw invalidState(
        `This would send to more than ${MESSAGE_MAX_RECIPIENTS} recipients. Narrow the audience with the filters, or send it in smaller groups.`,
      );
    }
    const deliverable = resolved.filter((r) => contactFor(r, input.channel));
    if (deliverable.length === 0) {
      const message =
        resolved.length === 0
          ? 'No one matches this audience. Change the filters and try again.'
          : input.channel === 'whatsapp'
            ? 'None of the selected recipients has a valid phone number on record, so there is no one to send to.'
            : 'None of the selected recipients has an email address on record, so there is no one to send to.';
      throw new AppError('VALIDATION_FAILED', message, { recipientIds: message });
    }

    const message = await prisma.$transaction(async (tx) => {
      const row = await tx.message.create({
        data: {
          channel: input.channel,
          audience: input.audience,
          filters: input.filters as Prisma.InputJsonValue,
          subject: input.subject,
          body: input.body,
          status: 'queued',
          recipientCount: resolved.length,
          skippedCount: resolved.length - deliverable.length,
          createdById: ctx.profileId,
          recipients: { createMany: { data: recipientCreateData(resolved, input.channel) } },
        },
        include,
      });
      const files = await claimAttachments(tx, input.attachmentIds, ctx.profileId, row.id);
      await recordAudit(tx, actorFrom(req), {
        action: 'message.sent',
        entityType: 'message',
        entityId: row.id,
        summary: `${input.channel === 'whatsapp' ? 'WhatsApp message' : 'Message'} "${row.subject}" queued for ${deliverable.length} recipient(s)`,
        changes: {
          channel: input.channel,
          audience: input.audience,
          filters: input.filters,
          recipients: deliverable.length,
          withoutContact: resolved.length - deliverable.length,
          attachments: files.map((f) => f.originalName),
        } as Prisma.InputJsonValue,
      });
      return { row, files };
    });

    // Delivery continues after the response; the page follows the per-recipient progress.
    runAfterResponse('message dispatch', dispatchMessage(message.row.id));
    created(res, toDto(message.row, message.files.map((f) => toAttachmentDto(f))));
  },
);

/**
 * Try the failed recipients of a message again, leaving those already sent alone.
 * This also picks up recipients still waiting, which is how a send that was cut short
 * (a redeployed or timed-out server) is resumed.
 */
messagesRouter.post('/:id/retry', requirePermission('messages.send'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const message = await prisma.message.findUnique({ where: { id } });
  if (!message) throw notFound('The message');
  assertChannelAvailable(message.channel);
  if (isDispatching(id)) {
    throw invalidState('This message is still being sent. Wait for it to finish before retrying.');
  }
  const retried = await prisma.messageRecipient.updateMany({
    where: { messageId: id, status: 'failed' },
    data: { status: 'pending', error: null },
  });
  const waiting = await prisma.messageRecipient.count({
    where: { messageId: id, status: 'pending' },
  });
  if (waiting === 0) {
    throw invalidState('There are no failed deliveries to retry for this message.');
  }
  await prisma.$transaction(async (tx) => {
    await recordAudit(tx, actorFrom(req), {
      action: 'message.retried',
      entityType: 'message',
      entityId: id,
      summary: `Retrying ${waiting} delivery(ies) of "${message.subject}" (${retried.count} had failed)`,
    });
  });
  await finaliseMessage(id);
  runAfterResponse('message dispatch', dispatchMessage(id));
  const row = await prisma.message.findUniqueOrThrow({ where: { id }, include });
  ok(res, toDto(row, (await attachmentsOf(id)).map((f) => toAttachmentDto(f))));
});
