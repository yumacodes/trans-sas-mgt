import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { documentWhatsAppSchema, uuid } from '@tsm/shared';
import { requirePermission } from '../middleware/auth';
import { AppError } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { ok } from '../lib/respond';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from './audit';
import type { DocumentSendOptions, EmailableDocument } from './document-email';
import { WHATSAPP_NOT_CONFIGURED, sendWhatsApp, whatsappConfigured } from './whatsapp';

/**
 * "Send on WhatsApp" for any record with a PDF: the user writes the message and it goes to
 * the number given, from the company's WhatsApp number, with the PDF attached when asked.
 * "Sent" means SMESS accepted it; a number that isn't on WhatsApp is reported afterwards.
 */

export const documentWhatsAppLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError('RATE_LIMITED', 'Too many WhatsApp messages have been sent from here in the last hour. Wait a while and try again.')),
});

export interface WhatsAppSendResult {
  sent: true;
  to: string;
}

/** Sends a document on WhatsApp and records it in the audit log. */
export async function sendDocumentOnWhatsApp(
  req: Parameters<typeof actorFrom>[0],
  entityType: string,
  id: string,
  doc: EmailableDocument,
): Promise<WhatsAppSendResult> {
  const input = parse(documentWhatsAppSchema, req.body);
  if (!whatsappConfigured()) throw new AppError('SERVICE_UNAVAILABLE', WHATSAPP_NOT_CONFIGURED);
  await sendWhatsApp({
    to: input.to,
    text: input.message,
    file: input.attachPdf
      ? { filename: `${doc.number}.pdf`, content: await doc.pdf(), contentType: 'application/pdf' }
      : undefined,
  });
  await recordAudit(prisma, actorFrom(req), {
    action: `${entityType}.whatsapp_sent`,
    entityType,
    entityId: id,
    summary: `${doc.number} sent on WhatsApp to ${input.to}${input.attachPdf ? ' with the PDF' : ''}`,
  });
  return { sent: true, to: input.to };
}

/** Route handlers for `POST /:id/whatsapp` on a document router. */
export function documentWhatsAppRoute(opts: DocumentSendOptions): RequestHandler[] {
  return [
    requirePermission(opts.permission),
    documentWhatsAppLimiter,
    async (req, res) => {
      const id = parse(uuid, req.params.id);
      const doc = await opts.load(id);
      ok(res, await sendDocumentOnWhatsApp(req, opts.entityType, id, doc));
    },
  ];
}
