import { ImapFlow } from 'imapflow';
import { createTransport, type SendMailOptions } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../lib/logger';

/**
 * A copy of every email the system sends, saved in the sending mailbox's Sent folder.
 *
 * SMTP only delivers a message; the mail client is expected to keep the copy. The
 * webmail (mail.trans-sas.com) does that for what staff send by hand, so without this
 * nothing the system sends as sales@ would appear in sales@'s Sent folder, and a
 * customer's reply would arrive with no trace of what it answers.
 *
 * Saving is best effort: the email has already gone out, so a failure is logged and
 * never reported as a failed send.
 */

const builder = createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

/** On for Marina's SMTP server unless MAIL_SAVE_SENT says otherwise; needs the mailbox sign-in. */
export function savesSentCopies(): boolean {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_SAVE_SENT } = env();
  if (!SMTP_USER || !SMTP_PASS) return false;
  if (MAIL_SAVE_SENT) return MAIL_SAVE_SENT === 'true';
  return /(^|\.)marinahost\.app$/i.test(SMTP_HOST ?? '');
}

const SENT_NAMES = ['sent', 'sent messages', 'sent items', 'sent mail'];

async function appendOverImap(raw: Buffer): Promise<void> {
  const { MARINA_IMAP_HOST, MARINA_IMAP_PORT, SMTP_USER, SMTP_PASS } = env();
  const client = new ImapFlow({
    host: MARINA_IMAP_HOST,
    port: MARINA_IMAP_PORT,
    secure: true,
    auth: { user: SMTP_USER!, pass: SMTP_PASS! },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 8000,
    greetingTimeout: 5000,
    socketTimeout: 15000,
  });
  client.on('error', () => {});
  try {
    await client.connect();
    const folders = await client.list();
    const sent =
      folders.find((f) => f.specialUse === '\\Sent') ??
      folders.find((f) => SENT_NAMES.includes(f.name.toLowerCase()));
    const path = sent?.path ?? 'Sent';
    if (!sent) await client.mailboxCreate(path);
    await client.append(path, raw, ['\\Seen']);
    await client.logout();
  } finally {
    client.close();
  }
}

let append: (raw: Buffer) => Promise<void> = appendOverImap;

/** Test hook: replace the IMAP append (and restore it with `undefined`). */
export function setSentCopyForTests(fn: ((raw: Buffer) => Promise<void>) | undefined) {
  append = fn ?? appendOverImap;
}

/** Save the message, exactly as it was sent, in the Sent folder. Never throws. */
export async function saveSentCopy(options: SendMailOptions): Promise<void> {
  if (!savesSentCopies()) return;
  try {
    const built = (await builder.sendMail(options)) as unknown as { message: Buffer };
    await append(built.message);
  } catch (err) {
    logger.warn({ err }, 'could not save sent copy');
  }
}
