import { z } from 'zod';
import { requiredText } from './common';

/**
 * WhatsApp, sent through SMESS (smess.io) from the company's linked WhatsApp number.
 * Messages go out as typed: there are no templates to get approved.
 */

/** Longest WhatsApp text the app sends; also the caption limit when a file goes with it. */
export const WHATSAPP_TEXT_MAX = 1000;
/** Largest file SMESS accepts on its entry plans. */
export const WHATSAPP_FILE_MAX_BYTES = 25 * 1024 * 1024;

/**
 * A phone number in international form (+233241234567), or null when it can't be one.
 * Numbers written the local way (024 123 4567) get the default country code.
 */
export function normalizeWhatsAppNumber(value: string | null | undefined, countryCode = '233'): string | null {
  if (!value) return null;
  let digits = value.trim().replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = countryCode + digits.slice(1);
  else if (digits.length <= 9) digits = countryCode + digits;
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return `+${digits}`;
}

export const whatsappNumber = z
  .string({ required_error: 'Enter the WhatsApp number.' })
  .trim()
  .min(1, 'Enter the WhatsApp number.')
  .transform((v, ctx) => {
    const number = normalizeWhatsAppNumber(v);
    if (!number) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid phone number, e.g. 024 123 4567 or +233 24 123 4567.' });
      return z.NEVER;
    }
    return number;
  });

/** "Send on WhatsApp" for a document: the typed message, with the PDF when asked. */
export const documentWhatsAppSchema = z.object({
  to: whatsappNumber,
  message: requiredText('Message', WHATSAPP_TEXT_MAX),
  attachPdf: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(true),
});
export type DocumentWhatsAppInput = z.input<typeof documentWhatsAppSchema>;

/** Whether WhatsApp sending is set up on the server (never exposes the key). */
export interface WhatsAppConfigDto {
  configured: boolean;
  /** Variables an administrator still needs to set, when not configured. */
  missing: string[];
}
