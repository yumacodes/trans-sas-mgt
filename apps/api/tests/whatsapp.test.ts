import { createHmac } from 'node:crypto';
import { SignJWT } from 'jose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeWhatsAppNumber } from '@tsm/shared';

/**
 * WhatsApp through SMESS: documents sent from their WhatsApp tab, Communication messages
 * sent to many people, and SMESS's signed delivery reports. SMESS itself is faked.
 */
process.env.SMESS_API_KEY = 'SM-TEST-0000000000000000000000000000';
process.env.SMESS_WEBHOOK_SECRET = 'whsec-test';

const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn() },
  message: { findUnique: vi.fn(), update: vi.fn() },
  messageRecipient: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), groupBy: vi.fn() },
  fileRecord: { findMany: vi.fn() },
  sale: { findUnique: vi.fn() },
  notification: { createMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }));
const storage = vi.hoisted(() => ({ downloadObject: vi.fn() }));
vi.mock('../src/services/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof StorageModule>()),
  ...storage,
}));
import type * as StorageModule from '../src/services/storage';

const { createApp } = await import('../src/app');
const { setWhatsAppFetchForTests } = await import('../src/services/whatsapp');
const { sendDocumentOnWhatsApp } = await import('../src/services/document-whatsapp');
const { dispatchMessage } = await import('../src/services/messaging');
const app = createApp();

/** Records what was sent to SMESS and answers like SMESS does. */
const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
let answer: (url: string) => { status: number; body: unknown } = () => ({
  status: 202,
  body: { success: true, data: { queue_id: 42, status: 'queued' } },
});
setWhatsAppFetchForTests((async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(String(init?.body ?? '{}'));
  calls.push({ url, headers: init?.headers as Record<string, string>, body });
  const { status, body: out } = answer(url);
  return new Response(JSON.stringify(out), { status, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch);

async function auth() {
  const token = await new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('00000000-0000-4000-8000-000000000001')
    .setIssuer(`${process.env.SUPABASE_URL}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
  return `Bearer ${token}`;
}

const fakeReq = (body: unknown) => ({ body, auth: { profileId: '00000000-0000-4000-8000-0000000000aa' }, id: 'req-1' }) as never;
const doc = { number: 'PF-2026-00012', recipientName: 'Ridge Hospital', pdf: async () => Buffer.from('%PDF-1.7') };

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  answer = () => ({ status: 202, body: { success: true, data: { queue_id: 42, status: 'queued' } } });
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.messageRecipient.groupBy.mockResolvedValue([]);
  db.fileRecord.findMany.mockResolvedValue([]);
});

describe('phone numbers', () => {
  it('turns local Ghana numbers into international form', () => {
    expect(normalizeWhatsAppNumber('024 123 4567')).toBe('+233241234567');
    expect(normalizeWhatsAppNumber('+233 (24) 123-4567')).toBe('+233241234567');
    expect(normalizeWhatsAppNumber('00447700900123')).toBe('+447700900123');
    expect(normalizeWhatsAppNumber('241234567')).toBe('+233241234567');
  });

  it('refuses things that cannot be a phone number', () => {
    expect(normalizeWhatsAppNumber('')).toBeNull();
    expect(normalizeWhatsAppNumber('+233')).toBeNull();
    expect(normalizeWhatsAppNumber('call me')).toBeNull();
  });
});

describe('sending a document on WhatsApp', () => {
  it('sends the typed message with the PDF to the number given', async () => {
    const result = await sendDocumentOnWhatsApp(fakeReq({ to: '024 123 4567', message: 'Your proforma is attached.' }), 'proforma', 'p1', doc);

    expect(result).toEqual({ sent: true, to: '+233241234567' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://smess.io/api/send');
    expect(calls[0]!.headers['X-API-Key']).toBe(process.env.SMESS_API_KEY);
    expect(calls[0]!.body).toMatchObject({ recipient: '+233241234567', text: 'Your proforma is attached.', filename: 'PF-2026-00012.pdf' });
    expect((calls[0]!.body as { file: File }).file).toBeInstanceOf(Blob);
    expect(db.auditLog.create.mock.calls[0]![0].data.summary).toBe('PF-2026-00012 sent on WhatsApp to +233241234567 with the PDF');
  });

  it('sends only the text when the PDF is left off', async () => {
    await sendDocumentOnWhatsApp(fakeReq({ to: '+233241234567', message: 'Hello', attachPdf: false }), 'sale', 's1', doc);
    expect(calls[0]!.body).toEqual({ recipient: '+233241234567', text: 'Hello' });
  });

  it('refuses a number that cannot be one, without calling SMESS', async () => {
    await expect(sendDocumentOnWhatsApp(fakeReq({ to: '12', message: 'Hi' }), 'sale', 's1', doc)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(calls).toHaveLength(0);
  });

  it('explains an unlinked WhatsApp number in plain words', async () => {
    answer = () => ({ status: 503, body: { success: false, error_code: 'WHATSAPP_DISCONNECTED', error: 'disconnected' } });
    await expect(sendDocumentOnWhatsApp(fakeReq({ to: '0241234567', message: 'Hi' }), 'sale', 's1', doc)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: expect.stringContaining('link it again'),
    });
  });

  it('needs the document’s manage permission', async () => {
    db.userProfile.findUnique.mockResolvedValue({
      id: '00000000-0000-4000-8000-0000000000aa',
      authUserId: '00000000-0000-4000-8000-000000000001',
      email: 'u@example.com',
      fullName: 'U',
      isActive: true,
      roles: [{ role: { permissions: [{ permissionKey: 'sales.read' }, { permissionKey: 'branches.all_access' }] } }],
      branches: [],
    });
    db.sale.findUnique.mockResolvedValue({ branchId: '00000000-0000-4000-8000-0000000000b1' });
    const res = await request(app)
      .post('/api/v1/sales/00000000-0000-4000-8000-0000000000f1/whatsapp')
      .set('Authorization', await auth())
      .send({ to: '0241234567', message: 'Hi' });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe('Communication messages on WhatsApp', () => {
  const recipient = (id: string, phone: string | null) => ({ id, name: id, email: null, phone, values: { first_name: id } });

  it('sends each person their own text and skips those with no number', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm1', channel: 'whatsapp', subject: 'Holiday hours', body: 'Hi {{first_name}}, we close at 3pm.', createdById: 'u', failedCount: 0 });
    db.messageRecipient.findMany.mockResolvedValue([recipient('Ama', '+233241234567'), recipient('Kofi', null)]);

    await dispatchMessage('m1');

    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ recipient: '+233241234567', text: 'Hi Ama, we close at 3pm.', client_ref: 'Ama' });
    expect(db.messageRecipient.update).toHaveBeenCalledWith({
      where: { id: 'Ama' },
      data: { status: 'sent', sentAt: expect.any(Date), error: null, providerRef: '42' },
    });
    expect(db.messageRecipient.update).toHaveBeenCalledWith({
      where: { id: 'Kofi' },
      data: { status: 'skipped', error: 'No valid WhatsApp number on record.' },
    });
  });

  it('uploads an attached file once and sends it to everyone by its id', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm2', channel: 'whatsapp', subject: 's', body: 'Price list attached.', createdById: 'u', failedCount: 0 });
    db.messageRecipient.findMany.mockResolvedValue([recipient('a', '+233241111111'), recipient('b', '+233242222222')]);
    db.fileRecord.findMany.mockResolvedValue([
      { id: 'f1', bucket: 'b', path: 'p', originalName: 'Prices.pdf', mimeType: 'application/pdf', sizeBytes: 9 },
    ]);
    storage.downloadObject.mockResolvedValue(Buffer.from('%PDF-1.7'));
    answer = (url) =>
      url.endsWith('/api/media')
        ? { status: 200, body: { success: true, media_id: 'med_1' } }
        : { status: 202, body: { success: true, data: { queue_id: 7 } } };

    await dispatchMessage('m2');

    expect(calls.map((c) => c.url.replace('https://smess.io', ''))).toEqual(['/api/media', '/api/send', '/api/send']);
    expect(calls[1]!.body).toMatchObject({ media_id: 'med_1' });
    expect(calls[2]!.body).toMatchObject({ media_id: 'med_1', recipient: '+233242222222' });
  });

  it('stops calling SMESS once the account itself is the problem', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm3', channel: 'whatsapp', subject: 's', body: 'b', createdById: 'u', failedCount: 0 });
    db.messageRecipient.findMany.mockResolvedValue([recipient('a', '+233241111111'), recipient('b', '+233242222222')]);
    answer = () => ({ status: 402, body: { success: false, error_code: 'WALLET_EMPTY' } });

    await dispatchMessage('m3');

    expect(calls).toHaveLength(1);
    expect(db.messageRecipient.update).toHaveBeenCalledWith({
      where: { id: 'b' },
      data: { status: 'failed', error: expect.stringContaining('wallet is empty') },
    });
  });
});

describe('delivery reports', () => {
  const RECIPIENT = '00000000-0000-4000-8000-0000000000e1';
  const sign = (body: string) => `sha256=${createHmac('sha256', 'whsec-test').update(body).digest('hex')}`;
  const report = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return request(app)
      .post('/api/v1/public/whatsapp/status')
      .set('Content-Type', 'application/json')
      .set('X-SMESS-Signature', signature ?? sign(raw))
      .send(raw);
  };

  it('refuses a report that SMESS did not sign', async () => {
    const res = await report({ event: 'message.status', status: 'failed', client_ref: RECIPIENT }, 'sha256=00');
    expect(res.status).toBe(401);
    expect(db.messageRecipient.update).not.toHaveBeenCalled();
  });

  it('turns a sent recipient into a failed one with the reason', async () => {
    db.messageRecipient.findFirst.mockResolvedValue({ id: RECIPIENT, messageId: 'm1', status: 'sent' });
    const res = await report({ event: 'message.status', queue_id: 42, status: 'failed', client_ref: RECIPIENT, failure_reason: 'Not on WhatsApp' });

    expect(res.status).toBe(200);
    expect(db.messageRecipient.update).toHaveBeenCalledWith({
      where: { id: RECIPIENT },
      data: { status: 'failed', sentAt: null, error: 'Not on WhatsApp' },
    });
    expect(db.message.update).toHaveBeenCalled();
  });

  it('acknowledges other events without changing anything', async () => {
    const res = await report({ event: 'message.inbound', from: '+233241234567', text: 'Thanks' });
    expect(res.status).toBe(200);
    expect(db.messageRecipient.findFirst).not.toHaveBeenCalled();
  });
});
