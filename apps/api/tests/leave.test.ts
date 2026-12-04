import { SignJWT } from 'jose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Leave requests: anyone signed in asks for leave; only leave.approve holders (administrators)
 * see everyone's requests and decide on them. Prisma is mocked.
 */
const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn(), findMany: vi.fn() },
  leaveRequest: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  notification: { createMany: vi.fn() },
  auditLog: { create: vi.fn() },
  idempotencyRecord: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }));

const { createApp } = await import('../src/app');
const app = createApp();

const ME = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const LEAVE = '00000000-0000-4000-8000-0000000000c1';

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

function signIn(keys: string[]) {
  db.userProfile.findUnique.mockResolvedValue({
    id: ME,
    authUserId: '00000000-0000-4000-8000-000000000001',
    email: 'me@example.com',
    fullName: 'Ama Mensah',
    isActive: true,
    roles: [{ role: { permissions: keys.map((permissionKey) => ({ permissionKey })) } }],
    branches: [],
  });
}

const row = (over: Record<string, unknown> = {}) => ({
  id: LEAVE,
  userId: OTHER,
  type: 'annual',
  startDate: new Date('2026-12-21'),
  endDate: new Date('2026-12-24'),
  reason: 'Christmas with family',
  status: 'pending',
  decidedById: null,
  decidedAt: null,
  decisionNote: null,
  createdAt: new Date('2026-12-04T09:00:00Z'),
  updatedAt: new Date('2026-12-04T09:00:00Z'),
  user: { id: OTHER, fullName: 'Kofi Boateng', email: 'kofi@example.com' },
  decidedBy: null,
  ...over,
});

const ask = async (body: Record<string, unknown>, key = crypto.randomUUID()) =>
  request(app).post('/api/v1/leave').set('Authorization', await auth()).set('Idempotency-Key', key).send(body);
const decide = async (body: Record<string, unknown>) =>
  request(app).post(`/api/v1/leave/${LEAVE}/decision`).set('Authorization', await auth()).send(body);

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.userProfile.findMany.mockResolvedValue([{ id: OTHER }]);
  db.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
  db.idempotencyRecord.create.mockResolvedValue({ id: 'record' });
  db.idempotencyRecord.update.mockResolvedValue({});
  db.idempotencyRecord.delete.mockResolvedValue({});
});

describe('requesting leave', () => {
  it('lets any member of staff request leave, and tells the administrators', async () => {
    signIn([]);
    db.leaveRequest.findFirst.mockResolvedValue(null);
    db.leaveRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      row({ ...data, user: { id: ME, fullName: 'Ama Mensah', email: 'me@example.com' } }),
    );
    const res = await ask({ type: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', reason: 'Christmas' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'pending', days: 4 });
    expect(db.leaveRequest.create.mock.calls[0]![0].data).toMatchObject({ userId: ME, reason: 'Christmas' });
    expect(db.userProfile.findMany.mock.calls[0]![0].where.roles.some.role.permissions.some.permissionKey).toBe('leave.approve');
    expect(db.notification.createMany.mock.calls[0]![0].data[0]).toMatchObject({ userId: OTHER, type: 'leave' });
  });

  it('needs a reason and a last day on or after the first', async () => {
    signIn([]);
    const res = await ask({ type: 'annual', startDate: '2026-12-24', endDate: '2026-12-21', reason: '' });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.error.fields)).toEqual(expect.arrayContaining(['reason', 'endDate']));
    expect(db.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('refuses leave that overlaps a pending or approved request', async () => {
    signIn([]);
    db.leaveRequest.findFirst.mockResolvedValue(row({ userId: ME, status: 'approved' }));
    const res = await ask({ type: 'sick', startDate: '2026-12-23', endDate: '2026-12-23', reason: 'Unwell' });
    expect(res.status).toBe(422);
    expect(res.body.error.fields.startDate).toMatch(/already have approved leave/);
    expect(db.leaveRequest.create).not.toHaveBeenCalled();
  });
});

describe('seeing leave', () => {
  it('shows staff only their own requests', async () => {
    signIn([]);
    db.leaveRequest.findMany.mockResolvedValue([]);
    db.leaveRequest.count.mockResolvedValue(0);
    await request(app).get('/api/v1/leave').set('Authorization', await auth());
    expect(db.leaveRequest.findMany.mock.calls[0]![0].where).toMatchObject({ userId: ME });

    const all = await request(app).get('/api/v1/leave?scope=all').set('Authorization', await auth());
    expect(all.status).toBe(403);
  });

  it('hides another person’s request from staff', async () => {
    signIn([]);
    db.leaveRequest.findUnique.mockResolvedValue(row());
    const res = await request(app).get(`/api/v1/leave/${LEAVE}`).set('Authorization', await auth());
    expect(res.status).toBe(404);
  });

  it('shows administrators everyone’s requests', async () => {
    signIn(['leave.approve']);
    db.leaveRequest.findMany.mockResolvedValue([row()]);
    db.leaveRequest.count.mockResolvedValue(1);
    const res = await request(app).get('/api/v1/leave?scope=all').set('Authorization', await auth());
    expect(res.status).toBe(200);
    expect(db.leaveRequest.findMany.mock.calls[0]![0].where).not.toHaveProperty('userId');
    expect(res.body.data[0].requestedBy.fullName).toBe('Kofi Boateng');
  });
});

describe('deciding on leave', () => {
  it('only lets administrators approve', async () => {
    signIn(['users.manage']);
    const res = await decide({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
  });

  it('approves a pending request and tells the requester', async () => {
    signIn(['leave.approve']);
    db.leaveRequest.findUnique.mockResolvedValue(row());
    const res = await decide({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(db.leaveRequest.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: LEAVE, status: 'pending' },
      data: { status: 'approved', decidedById: ME },
    });
    expect(db.notification.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      userId: OTHER,
      title: 'Your leave request was approved',
    });
  });

  it('needs a reason to reject', async () => {
    signIn(['leave.approve']);
    expect((await decide({ status: 'rejected' })).status).toBe(422);
    db.leaveRequest.findUnique.mockResolvedValue(row());
    expect((await decide({ status: 'rejected', note: 'Year-end stock count' })).status).toBe(200);
    expect(db.leaveRequest.updateMany.mock.calls[0]![0].data).toMatchObject({ status: 'rejected', decisionNote: 'Year-end stock count' });
  });

  it('won’t decide twice, or let an administrator approve their own leave', async () => {
    signIn(['leave.approve']);
    db.leaveRequest.findUnique.mockResolvedValue(row({ status: 'approved' }));
    expect((await decide({ status: 'rejected', note: 'x' })).status).toBe(409);
    db.leaveRequest.findUnique.mockResolvedValue(row({ userId: ME }));
    expect((await decide({ status: 'approved' })).status).toBe(409);
    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
  });

  it('lets the requester withdraw only their own pending request', async () => {
    signIn([]);
    db.leaveRequest.findUnique.mockResolvedValue(row());
    const other = await request(app).post(`/api/v1/leave/${LEAVE}/cancel`).set('Authorization', await auth());
    expect(other.status).toBe(404);

    db.leaveRequest.findUnique.mockResolvedValue(row({ userId: ME }));
    const own = await request(app).post(`/api/v1/leave/${LEAVE}/cancel`).set('Authorization', await auth());
    expect(own.status).toBe(200);
    expect(db.leaveRequest.updateMany.mock.calls[0]![0].data).toEqual({ status: 'cancelled' });
  });
});
