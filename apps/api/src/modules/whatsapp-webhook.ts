import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { finaliseMessage } from '../services/messaging';
import { describeWhatsAppFailure, verifyWebhookSignature } from '../services/whatsapp';
import { env } from '../config/env';

/**
 * Delivery reports from SMESS (POST /api/v1/public/whatsapp/status). SMESS accepts a
 * message before WhatsApp delivers it, so a number that isn't on WhatsApp is only known
 * here: the recipient's row turns from sent to failed, with the reason, and Retry is offered.
 * Every report is signed with SMESS_WEBHOOK_SECRET; unsigned ones are refused.
 */
export const whatsappWebhookRouter = Router();

const statusEvent = z.object({
  event: z.literal('message.status'),
  queue_id: z.union([z.string(), z.number()]).optional(),
  status: z.string(),
  client_ref: z.string().nullish(),
  error: z.string().nullish(),
  error_code: z.string().nullish(),
  failure_reason: z.string().nullish(),
});

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

whatsappWebhookRouter.post('/status', async (req: Request & { rawBody?: Buffer }, res) => {
  if (!env().SMESS_WEBHOOK_SECRET) throw new AppError('SERVICE_UNAVAILABLE', 'WhatsApp delivery reports are not set up.');
  if (!req.rawBody || !verifyWebhookSignature(req.rawBody, req.header('X-SMESS-Signature'))) {
    throw new AppError('UNAUTHENTICATED', 'The delivery report signature is not valid.');
  }
  const parsed = statusEvent.safeParse(req.body);
  // Other events (incoming replies, test pings) are acknowledged and ignored.
  if (!parsed.success) {
    res.status(200).json({ received: true });
    return;
  }
  const event = parsed.data;
  if (event.status === 'failed' || event.status === 'skipped') {
    const byRef = event.client_ref && uuidPattern.test(event.client_ref) ? { id: event.client_ref } : null;
    const byQueue = event.queue_id !== undefined ? { providerRef: String(event.queue_id) } : null;
    const where = byRef ?? byQueue;
    if (where) {
      const recipient = await prisma.messageRecipient.findFirst({ where: { ...where, status: { in: ['sent', 'pending'] } } });
      if (recipient) {
        await prisma.messageRecipient.update({
          where: { id: recipient.id },
          data: {
            status: 'failed',
            sentAt: null,
            error: describeWhatsAppFailure(event.error_code, event.failure_reason ?? event.error),
          },
        });
        await finaliseMessage(recipient.messageId);
      }
    }
  }
  logger.info({ queueId: event.queue_id, status: event.status }, 'WhatsApp delivery report');
  res.status(200).json({ received: true });
});
