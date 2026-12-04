import { SignJWT } from 'jose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StorageModule from '../src/services/storage';

/**
 * Files sent with Communication messages: uploaded while composing, claimed when the
 * message is sent, and attached to every recipient's email. Prisma and storage are mocked.
 */
process.env.SMTP_HOST = 'smtp.example.test';
process.env.MAIL_FROM_EMAIL = 'sales@trans-sas.com';

const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn() },
  fileRecord: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  message: { findUnique: vi.fn(), update: vi.fn() },
  messageRecipient: { findMany: vi.fn(), update: vi.fn(), groupBy: vi.fn() },
  companyProfile: { findFirst: vi.fn() },
  notification: { createMany: vi.fn(), findMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));

const storage = vi.hoisted(() => ({
  uploadObject: vi.fn(),
  downloadObject: vi.fn(),
  removeObject: vi.fn(),
  signedUrl: vi.fn(),
}));
vi.mock('../src/services/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof StorageModule>()),
  ...storage,
}));

const { createApp } = await import('../src/app');
const { attachmentType, claimAttachments } = await import('../src/services/message-attachments');
const { dispatchMessage } = await import('../src/services/messaging');
const { setEmailTransportForTests } = await import('../src/services/email');
const app = createApp();

const sendMail = vi.fn();
setEmailTransportForTests({ sendMail } as never);

const PDF = Buffer.from('%PDF-1.7\n...');
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml')]);
const SENDER = '00000000-0000-4000-8000-0000000000aa';

async function token() {
  return new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('00000000-0000-4000-8000-000000000001')
    .setIssuer(`${process.env.SUPABASE_URL}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
}

const record = (over: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-0000000000f1',
  bucket: 'business-documents',
  path: 'message-attachments/2026-12-03/x.pdf',
  originalName: 'Price list.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 1200,
  category: 'message-attachment',
  ownerType: 'message',
  ownerId: null,
  uploadedById: SENDER,
  createdAt: new Date('2026-12-03T10:00:00Z'),
  deletedAt: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.userProfile.findUnique.mockResolvedValue({
    id: SENDER,
    authUserId: '00000000-0000-4000-8000-000000000001',
    email: 'user@example.com',
    fullName: 'Test User',
    isActive: true,
    roles: [{ role: { permissions: [{ permissionKey: 'messages.send' }] } }],
    branches: [],
  });
  storage.uploadObject.mockImplementation(async (path: string) => ({ bucket: 'business-documents', path }));
  storage.removeObject.mockResolvedValue(true);
  sendMail.mockResolvedValue({});
  db.messageRecipient.groupBy.mockResolvedValue([]);
});

describe('what can be attached', () => {
  it('reads the type from the contents', () => {
    expect(attachmentType(PDF, 'quote.pdf')).toBe('application/pdf');
    expect(attachmentType(DOCX, 'Letter.docx')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('refuses programs, including ones renamed to look like documents', () => {
    expect(attachmentType(Buffer.from('MZ\x90\x00'), 'invoice.pdf')).toBeNull();
    expect(attachmentType(Buffer.from('MZ\x90\x00'), 'invoice.docx')).toBeNull();
    expect(attachmentType(DOCX, 'setup.exe')).toBeNull();
  });
});

describe('uploading while composing', () => {
  it('stores the file as the sender’s unsent attachment', async () => {
    db.fileRecord.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => record(data));
    const res = await request(app)
      .post('/api/v1/messages/attachments')
      .set('Authorization', `Bearer ${await token()}`)
      .attach('file', PDF, 'Price list.pdf');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Price list.pdf', mimeType: 'application/pdf' });
    const data = db.fileRecord.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ category: 'message-attachment', ownerId: null, uploadedById: SENDER });
    expect(storage.uploadObject.mock.calls[0]![0]).toMatch(/^message-attachments\/.+\.pdf$/);
  });

  it('rejects a file that is not a document or image', async () => {
    const res = await request(app)
      .post('/api/v1/messages/attachments')
      .set('Authorization', `Bearer ${await token()}`)
      .attach('file', Buffer.from('MZ\x90\x00'), 'invoice.pdf');

    expect(res.status).toBe(422);
    expect(storage.uploadObject).not.toHaveBeenCalled();
  });
});

describe('sending with files', () => {
  it('claims only the sender’s own unsent uploads', async () => {
    db.fileRecord.findMany.mockResolvedValue([]);
    await expect(claimAttachments(db as never, [record().id], SENDER, 'm1')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(db.fileRecord.findMany.mock.calls[0]![0].where).toMatchObject({ ownerId: null, uploadedById: SENDER });
    expect(db.fileRecord.updateMany).not.toHaveBeenCalled();
  });

  it('attaches the files to every recipient’s email', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm1', subject: 'Price list', body: 'Hello {{name}}', createdById: SENDER, failedCount: 0 });
    db.messageRecipient.findMany.mockResolvedValue([
      { id: 'r1', email: 'a@example.com', name: 'A', values: { name: 'A' } },
      { id: 'r2', email: 'b@example.com', name: 'B', values: { name: 'B' } },
    ]);
    db.fileRecord.findMany.mockResolvedValue([record({ ownerId: 'm1' })]);
    storage.downloadObject.mockResolvedValue(PDF);

    await dispatchMessage('m1');

    expect(sendMail).toHaveBeenCalledTimes(2);
    for (const [mail] of sendMail.mock.calls) {
      expect(mail.attachments[0]).toMatchObject({ filename: 'Price list.pdf', contentType: 'application/pdf' });
      expect(mail.html).toContain('Price list.pdf');
    }
    expect(storage.downloadObject).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when a file can’t be read, and fails the recipients for a retry', async () => {
    db.message.findUnique.mockResolvedValue({ id: 'm2', subject: 's', body: 'b', createdById: SENDER, failedCount: 1 });
    db.messageRecipient.findMany.mockResolvedValue([{ id: 'r1', email: 'a@example.com', name: 'A', values: {} }]);
    db.fileRecord.findMany.mockResolvedValue([record({ ownerId: 'm2' })]);
    storage.downloadObject.mockResolvedValue(null);

    await dispatchMessage('m2');

    expect(sendMail).not.toHaveBeenCalled();
    expect(db.messageRecipient.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { status: 'failed', error: expect.stringContaining('Price list.pdf') },
    });
  });
});
