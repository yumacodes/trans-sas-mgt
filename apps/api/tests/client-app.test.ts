import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The client mobile app routes (/api/v1/app): client accounts separate from staff, sign-in
 * by emailed code, the catalogue with prices, and orders a client can see only for itself.
 * Prisma is mocked, as in website.test.ts.
 */
process.env.SMTP_HOST = 'smtp.example.test';
process.env.MAIL_FROM_EMAIL = 'sales@trans-sas.com';
process.env.APP_REVIEW_EMAIL = 'review@trans-sas.com';
process.env.APP_REVIEW_CODE = '246810';

const db = vi.hoisted(() => ({
  stockItem: { findMany: vi.fn(), findFirst: vi.fn(), groupBy: vi.fn() },
  stockCategory: { findMany: vi.fn() },
  proforma: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn() },
  companyProfile: { findFirst: vi.fn() },
  branch: { findFirst: vi.fn() },
  client: { findMany: vi.fn() },
  userProfile: { findMany: vi.fn() },
  notification: { createMany: vi.fn() },
  auditLog: { create: vi.fn() },
  appAccount: { upsert: vi.fn(), update: vi.fn(), findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
  appSession: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
  appLoginCode: { count: vi.fn(), create: vi.fn(), update: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } }),
}));

const { createApp } = await import('../src/app');
const { setEmailTransportForTests } = await import('../src/services/email');
const sendMail = vi.fn();
setEmailTransportForTests({ sendMail } as never);
const app = createApp();

const TOKEN = 'a'.repeat(43);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const account = {
  id: '00000000-0000-4000-8000-0000000000a1',
  email: 'ama@example.com',
  appleSub: null,
  appleRefreshToken: null,
  fullName: 'Ama Mensah',
  organisation: 'Ridge Clinic',
  phone: '024 000 0000',
  address: 'Ring Road, Accra',
  taxId: null,
  clientId: null,
  lastSeenAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const signedIn = (acc = account) =>
  db.appSession.findUnique.mockImplementation(async ({ where }: { where: { tokenHash: string } }) =>
    where.tokenHash === sha(TOKEN) ? { id: 's1', accountId: acc.id, lastUsedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), account: acc } : null,
  );
const auth = { Authorization: `Bearer ${TOKEN}` };

beforeEach(() => {
  vi.clearAllMocks();
  sendMail.mockResolvedValue({});
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.companyProfile.findFirst.mockResolvedValue({ name: 'Trans-SAS', defaultCurrency: 'GHS', settings: {}, phone: '030 000 0000' });
  db.appSession.findUnique.mockResolvedValue(null);
  db.appSession.create.mockResolvedValue({});
  db.appAccount.update.mockImplementation(async ({ data }: { data: object }) => ({ ...account, ...data }));
  db.appAccount.upsert.mockResolvedValue(account);
  db.appLoginCode.count.mockResolvedValue(0);
  db.appLoginCode.create.mockResolvedValue({ id: '00000000-0000-4000-8000-0000000000c1' });
  db.appLoginCode.update.mockResolvedValue({});
  db.appLoginCode.updateMany.mockResolvedValue({ count: 1 });
  db.branch.findFirst.mockResolvedValue({ id: '00000000-0000-4000-8000-0000000000b1' });
  db.client.findMany.mockResolvedValue([]);
  db.userProfile.findMany.mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([{ value: 3 }]);
});

describe('client app catalogue', () => {
  it('lists the shop items with prices and stock, without a session', async () => {
    db.stockItem.findMany.mockResolvedValue([
      {
        id: 'i1', sku: 'BED-1', name: 'Hospital bed', description: null, brand: null, model: null, unit: 'unit',
        sellingPrice: new Prisma.Decimal('4500'), warrantyMonths: 12, category: { name: 'Beds' }, images: [],
        balances: [{ quantityOnHand: new Prisma.Decimal(2), quantityReserved: new Prisma.Decimal(2) }],
      },
    ]);
    const res = await request(app).get('/api/v1/app/products');
    expect(res.status).toBe(200);
    expect(db.stockItem.findMany.mock.calls[0]![0].where).toMatchObject({ showOnWebsite: true, isActive: true, approvalStatus: 'approved' });
    expect(res.body.data[0]).toMatchObject({ sku: 'BED-1', price: '4500.00', currency: 'GHS', inStock: false });
    expect(res.body.data[0]).not.toHaveProperty('purchaseCost');
  });
});

describe('client app sign-in', () => {
  it('emails a 6-digit code and signs in with it once', async () => {
    const sent = await request(app).post('/api/v1/app/auth/code').send({ email: 'Ama@Example.com' });
    expect(sent.status).toBe(200);
    const mail = sendMail.mock.calls[0]![0] as { to: unknown; subject: string };
    const code = /(\d{6})/.exec(mail.subject)![1]!;
    const stored = db.appLoginCode.update.mock.calls[0]![0].data.codeHash as string;
    expect(stored).not.toContain(code);

    db.appLoginCode.findFirst.mockResolvedValue({ id: '00000000-0000-4000-8000-0000000000c1', attempts: 0, codeHash: stored });
    const ok = await request(app).post('/api/v1/app/auth/verify').send({ email: 'ama@example.com', code });
    expect(ok.status).toBe(200);
    expect(ok.body.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(db.appSession.create.mock.calls[0]![0].data.tokenHash).toBe(sha(ok.body.data.token));
    expect(ok.body.data.account).toMatchObject({ email: 'ama@example.com', complete: true });
  });

  it('refuses a wrong code and counts the attempt', async () => {
    db.appLoginCode.findFirst.mockResolvedValue({ id: 'c1', attempts: 0, codeHash: sha('c1:123456') });
    const res = await request(app).post('/api/v1/app/auth/verify').send({ email: 'ama@example.com', code: '654321' });
    expect(res.status).toBe(422);
    expect(db.appLoginCode.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { attempts: { increment: 1 } } });
    expect(db.appSession.create).not.toHaveBeenCalled();
  });

  it('refuses a code after five wrong attempts', async () => {
    db.appLoginCode.findFirst.mockResolvedValue({ id: 'c1', attempts: 5, codeHash: sha('c1:123456') });
    const res = await request(app).post('/api/v1/app/auth/verify').send({ email: 'ama@example.com', code: '123456' });
    expect(res.status).toBe(422);
  });

  it("gives App Review's demo account its fixed code without sending email", async () => {
    expect((await request(app).post('/api/v1/app/auth/code').send({ email: 'review@trans-sas.com' })).status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
    db.appAccount.upsert.mockResolvedValue({ ...account, email: 'review@trans-sas.com' });
    const res = await request(app).post('/api/v1/app/auth/verify').send({ email: 'review@trans-sas.com', code: '246810' });
    expect(res.status).toBe(200);
    const bad = await request(app).post('/api/v1/app/auth/verify').send({ email: 'review@trans-sas.com', code: '111111' });
    expect(bad.status).toBe(422);
  });

  it('rejects a forged Apple token', async () => {
    const res = await request(app).post('/api/v1/app/auth/apple').send({ identityToken: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln' });
    expect(res.status).toBe(401);
  });
});

describe('client app account and orders', () => {
  it('needs an app session, and a staff-style token is not one', async () => {
    expect((await request(app).get('/api/v1/app/me')).status).toBe(401);
    const staff = await request(app).get('/api/v1/app/me').set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x');
    expect(staff.status).toBe(401);
    signedIn();
    const res = await request(app).get('/api/v1/app/me').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe('ama@example.com');
  });

  it('shows only the signed-in client its own orders', async () => {
    signedIn();
    db.proforma.findMany.mockResolvedValue([]);
    await request(app).get('/api/v1/app/orders').set(auth);
    expect(db.proforma.findMany.mock.calls[0]![0].where).toEqual({ appAccountId: account.id });
    db.proforma.findFirst.mockResolvedValue(null);
    const other = await request(app).get('/api/v1/app/orders/00000000-0000-4000-8000-0000000000f9').set(auth);
    expect(other.status).toBe(404);
    expect(db.proforma.findFirst.mock.calls[0]![0].where).toEqual({ id: '00000000-0000-4000-8000-0000000000f9', appAccountId: account.id });
  });

  it('asks for a name and phone before ordering', async () => {
    signedIn({ ...account, phone: null as never });
    const res = await request(app)
      .post('/api/v1/app/orders')
      .set(auth)
      .send({ submissionKey: 'abcdefghijklmnop1234', items: [{ sku: 'BED-1', quantity: 1 }], delivery: 'pickup', paymentMethod: 'momo' });
    expect(res.status).toBe(422);
    expect(db.proforma.create).not.toHaveBeenCalled();
  });

  it('places an order as a draft proforma priced on the server and linked to the account', async () => {
    signedIn();
    db.proforma.findUnique.mockResolvedValue(null);
    db.stockItem.findMany.mockResolvedValue([{ id: 'i1', sku: 'BED-1', name: 'Hospital bed', unit: 'unit', sellingPrice: new Prisma.Decimal('4500') }]);
    db.proforma.create.mockImplementation(async ({ data }: { data: { number: string } }) => ({ id: 'p1', number: data.number }));
    db.proforma.findUniqueOrThrow.mockResolvedValue({
      id: 'p1', number: 'PF-1', status: 'draft', createdAt: new Date(), updatedAt: new Date(), emailedAt: null, currency: 'GHS',
      subtotal: new Prisma.Decimal(9000), vatAmount: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(9000),
      customerAddress: null, appOrder: { delivery: 'pickup', paymentMethod: 'momo' }, sales: [],
      items: [{ name: 'Hospital bed', quantity: new Prisma.Decimal(2), unit: 'unit', unitPrice: new Prisma.Decimal(4500), amount: new Prisma.Decimal(9000), stockItem: { id: 'i1', sku: 'BED-1', images: [] } }],
    });
    const res = await request(app)
      .post('/api/v1/app/orders')
      .set(auth)
      .send({ submissionKey: 'abcdefghijklmnop1234', items: [{ sku: 'bed-1', quantity: 2, unitPrice: '1' }], delivery: 'pickup', paymentMethod: 'momo' });
    expect(res.status).toBe(201);
    const data = db.proforma.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ appAccountId: account.id, customerEmail: 'ama@example.com', source: 'website' });
    expect(data.items.create[0]).toMatchObject({ unitPrice: '4500.00', quantity: '2' });
    expect(data.notes).toContain('Order from the client mobile app');
    expect(data.notes).toContain('Payment: Mobile Money');
    expect(res.body.data).toMatchObject({ stage: 'received', totalIsFinal: false, paymentMethod: 'momo' });
  });

  it('deletes the account when the client asks', async () => {
    signedIn();
    db.appAccount.delete.mockResolvedValue(account);
    const res = await request(app).delete('/api/v1/app/me').set(auth);
    expect(res.status).toBe(200);
    expect(db.appAccount.delete).toHaveBeenCalledWith({ where: { id: account.id } });
    expect(db.appLoginCode.deleteMany).toHaveBeenCalledWith({ where: { email: account.email } });
  });
});
