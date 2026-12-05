import { createHmac, timingSafeEqual } from 'node:crypto';
import type { WhatsAppConfigDto } from '@tsm/shared';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

/**
 * WhatsApp through SMESS (smess.io). SMESS sends from the company's own WhatsApp number,
 * linked to it as a companion device, so messages go out exactly as typed.
 *
 * A successful call means SMESS accepted and queued the message (HTTP 202), not that it
 * was delivered: a number that isn't on WhatsApp is reported later through the delivery
 * webhook (see modules/whatsapp-webhook.ts).
 */

export const WHATSAPP_NOT_CONFIGURED =
  'WhatsApp isn’t set up yet. An administrator needs to add the SMESS API key (SMESS_API_KEY) to the server.';

export function whatsappConfigured(): boolean {
  return Boolean(env().SMESS_API_KEY);
}

export function whatsappConfig(): WhatsAppConfigDto {
  return { configured: whatsappConfigured(), missing: whatsappConfigured() ? [] : ['SMESS_API_KEY'] };
}

export interface WhatsAppFile {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface WhatsAppMessage {
  /** International form, e.g. +233241234567. */
  to: string;
  text: string;
  /** Sent as a document with `text` as its caption. */
  file?: WhatsAppFile;
  /** A file already uploaded with uploadWhatsAppMedia, for sending one file to many people. */
  mediaId?: string;
  /** Echoed back in delivery reports; we use the recipient row id. */
  clientRef?: string;
  /** SMESS returns the first response for a repeat within five minutes, so a retry can't double-send. */
  idempotencyKey?: string;
}

type Fetch = typeof fetch;
let fetcher: Fetch = (...args) => fetch(...args);

/** Lets tests stand in for SMESS. */
export function setWhatsAppFetchForTests(fake: Fetch | null) {
  fetcher = fake ?? ((...args) => fetch(...args));
}

/** SMESS error codes, in words a business user can act on. */
const REASONS: Record<string, string> = {
  INVALID_RECIPIENT: 'That phone number isn’t valid. Check it includes the full number.',
  RECIPIENT_REQUIRED: 'Enter the WhatsApp number.',
  INVALID_KEY: 'The SMESS API key was refused. An administrator needs to check SMESS_API_KEY.',
  KEY_INACTIVE: 'The SMESS API key has been switched off in SMESS.',
  IP_NOT_ALLOWED: 'SMESS refused this server’s address. Remove the IP restriction on the SMESS API key.',
  IP_BLOCKED: 'SMESS refused this server’s address. Remove the IP restriction on the SMESS API key.',
  QUOTA_EXCEEDED: 'The SMESS message allowance is used up. Top up or upgrade the SMESS plan.',
  TRIAL_QUOTA_EXCEEDED: 'The SMESS free trial is used up. Choose a SMESS plan to keep sending.',
  WALLET_EMPTY: 'The SMESS wallet is empty. Top it up to keep sending.',
  NOT_ACTIVATED: 'No WhatsApp number is linked to SMESS yet. Link the company number in SMESS first.',
  WHATSAPP_DISCONNECTED:
    'The company WhatsApp number has been unlinked from SMESS. Open SMESS and link it again (keep the phone online).',
  FILE_TOO_LARGE: 'The file is too large for WhatsApp on the current SMESS plan.',
  MEDIA_UPLOAD_DISABLED: 'Sending files is switched off on the SMESS account.',
  RECIPIENT_DAILY_LIMIT: 'This person has already had today’s allowance of WhatsApp messages. Try again tomorrow.',
  RATE_LIMITED: 'Too many WhatsApp messages at once. Wait a minute and try again.',
  DUPLICATE_MESSAGE: 'The same message was already sent to this number recently.',
  DUPLICATE_DOCUMENT: 'The same document was already sent to this number recently.',
};

/** The reason SMESS gave, for showing on a failed recipient. */
export function describeWhatsAppFailure(code: string | null | undefined, fallback?: string | null) {
  return (code && REASONS[code]) || fallback || 'WhatsApp could not deliver the message.';
}

const SERVICE_CODES = new Set([
  'INVALID_KEY', 'KEY_INACTIVE', 'IP_NOT_ALLOWED', 'IP_BLOCKED', 'QUOTA_EXCEEDED', 'TRIAL_QUOTA_EXCEEDED',
  'WALLET_EMPTY', 'NOT_ACTIVATED', 'WHATSAPP_DISCONNECTED', 'MEDIA_UPLOAD_DISABLED',
]);

/** True when the problem is with the SMESS account, so every later send would fail too. */
export function isAccountProblem(error: unknown) {
  return error instanceof WhatsAppError && SERVICE_CODES.has(error.providerCode ?? '');
}

const errorCodeFor = (providerCode: string | null) =>
  providerCode === 'INVALID_RECIPIENT' || providerCode === 'RECIPIENT_REQUIRED'
    ? 'VALIDATION_FAILED'
    : providerCode === 'RATE_LIMITED' || providerCode === 'RECIPIENT_DAILY_LIMIT'
      ? 'RATE_LIMITED'
      : 'SERVICE_UNAVAILABLE';

export class WhatsAppError extends AppError {
  constructor(
    message: string,
    readonly providerCode: string | null,
    fields?: Record<string, string>,
  ) {
    super(errorCodeFor(providerCode), message, fields);
  }
}

interface SmessResponse {
  success?: boolean;
  error?: string;
  error_code?: string;
  data?: { queue_id?: number | string; status?: string };
  media_id?: string;
}

/** Queues one WhatsApp message on SMESS and returns its queue id. */
export async function sendWhatsApp(message: WhatsAppMessage): Promise<string | null> {
  const fields: Record<string, string> = { recipient: message.to, text: message.text };
  if (message.clientRef) fields.client_ref = message.clientRef;
  if (message.idempotencyKey) fields.idempotency_key = message.idempotencyKey;
  if (message.mediaId && !message.file) fields.media_id = message.mediaId;

  const build = (): RequestInit => {
    if (!message.file) {
      return { body: JSON.stringify(fields), headers: { 'Content-Type': 'application/json' } };
    }
    // One request: the file goes as multipart and SMESS sends it as a document with the caption.
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('filename', message.file.filename);
    form.append('file', new Blob([new Uint8Array(message.file.content)], { type: message.file.contentType }), message.file.filename);
    return { body: form };
  };

  const body = await callSmess('/api/send', build);
  const id = body.data?.queue_id;
  return id === undefined || id === null ? null : String(id);
}

/** Uploads a file to SMESS once, so it can be sent to many recipients by its media id. */
export async function uploadWhatsAppMedia(file: WhatsAppFile): Promise<string> {
  const body = await callSmess('/api/media', () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.content)], { type: file.contentType }), file.filename);
    return { body: form };
  });
  if (!body.media_id) throw new WhatsAppError('SMESS did not accept the file. Try again shortly.', null);
  return body.media_id;
}

async function callSmess(path: string, build: () => RequestInit): Promise<SmessResponse> {
  const { SMESS_API_KEY, SMESS_BASE_URL } = env();
  if (!SMESS_API_KEY) throw new AppError('SERVICE_UNAVAILABLE', WHATSAPP_NOT_CONFIGURED);
  for (let attempt = 1; ; attempt++) {
    const init = build();
    let res: Response;
    try {
      res = await fetcher(new URL(path, SMESS_BASE_URL), {
        method: 'POST',
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), 'X-API-Key': SMESS_API_KEY, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      logger.warn({ err }, 'SMESS request failed');
      throw new WhatsAppError('WhatsApp (SMESS) could not be reached. Try again shortly.', null);
    }
    const body = (await res.json().catch(() => ({}))) as SmessResponse;
    if (res.ok && body.success !== false) return body;
    const code = body.error_code ?? null;
    // A burst over the per-minute limit clears quickly: wait once and try again.
    if (code === 'RATE_LIMITED' && attempt === 1) {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      continue;
    }
    logger.warn({ status: res.status, code, error: body.error, path }, 'SMESS refused a request');
    const reason = describeWhatsAppFailure(code, body.error);
    throw new WhatsAppError(reason, code, code === 'INVALID_RECIPIENT' ? { to: reason } : undefined);
  }
}

/** Checks SMESS's signature on a delivery report: HMAC-SHA256 of the raw body. */
export function verifyWebhookSignature(rawBody: Buffer, header: string | undefined): boolean {
  const secret = env().SMESS_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const given = header.replace(/^sha256=/i, '').trim();
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}
