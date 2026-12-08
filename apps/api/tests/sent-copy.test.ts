import { describe, expect, it, vi } from 'vitest';

/**
 * Emails the system sends as sales@ through Marina are also saved in sales@'s Sent folder,
 * so staff see them in the webmail. Saving never turns a delivered email into a failure.
 */
process.env.SMTP_HOST = 'smtp.marinahost.app';
process.env.SMTP_PORT = '465';
process.env.SMTP_USER = 'sales@trans-sas.com';
process.env.SMTP_PASS = 'test-only';
process.env.MAIL_FROM_EMAIL = 'sales@trans-sas.com';
process.env.MAIL_FROM_NAME = 'Trans-SAS Sales';

vi.mock('../src/lib/prisma', () => ({ prisma: { companyProfile: { findFirst: vi.fn(async () => null) } } }));

const { describeSendFailure, sendEmail, setEmailTransportForTests } = await import('../src/services/email');
const { savesSentCopies, setSentCopyForTests } = await import('../src/services/sent-copy');

const sendMail = vi.fn(async (_mail: { messageId: string; from: string }) => ({}));
setEmailTransportForTests({ sendMail } as never);

describe('sent copies', () => {
  it('is on for Marina', () => {
    expect(savesSentCopies()).toBe(true);
  });

  it('saves exactly the message that was sent, from sales@', async () => {
    const append = vi.fn(async (_raw: Buffer) => {});
    setSentCopyForTests(append);
    await sendEmail({ to: 'buyer@example.com', toName: 'Buyer', subject: 'Proforma PRO-2026-00012', text: 'Please find it attached.' });

    const sent = sendMail.mock.calls.at(-1)![0];
    expect(sent.from).toBe('"Trans-SAS Sales" <sales@trans-sas.com>');
    expect(sent.messageId).toMatch(/^<[\w-]+@trans-sas\.com>$/);
    expect(append).toHaveBeenCalledOnce();
    const raw = append.mock.calls[0]![0].toString();
    expect(raw).toContain(`Message-ID: ${sent.messageId}`);
    expect(raw).toContain('Subject: Proforma PRO-2026-00012');
    expect(raw).toContain('To: Buyer <buyer@example.com>');
  });

  it('still reports success when the copy cannot be saved', async () => {
    setSentCopyForTests(async () => {
      throw new Error('imap down');
    });
    await expect(sendEmail({ to: 'buyer@example.com', subject: 'Hi', text: 'Hello' })).resolves.toBeUndefined();
  });

  it('saves nothing when the send fails', async () => {
    const append = vi.fn(async () => {});
    setSentCopyForTests(append);
    sendMail.mockRejectedValueOnce(Object.assign(new Error('certificate has expired'), { code: 'ESOCKET' }));
    await expect(sendEmail({ to: 'buyer@example.com', subject: 'Hi', text: 'Hello' })).rejects.toThrow(/certificate/);
    expect(append).not.toHaveBeenCalled();
  });
});

describe('certificate failures', () => {
  it('says the certificate is the problem, not the network', () => {
    expect(describeSendFailure(Object.assign(new Error('certificate has expired'), { code: 'ESOCKET' }))).toMatch(/certificate.*expired.*nothing was sent/);
    expect(describeSendFailure({ code: 'CERT_HAS_EXPIRED' })).toMatch(/certificate/);
    expect(describeSendFailure({ code: 'ECONNECTION' })).toMatch(/could not reach/);
  });
});
