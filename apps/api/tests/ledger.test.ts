import { SignJWT } from 'jose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_ROLE_PERMISSIONS, ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, SYSTEM_ROLES, canUseLedger } from '@tsm/shared';

/** The books are the Account Officer's alone: administrators are refused. */
const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn(), findMany: vi.fn() },
  ledgerAccount: { findMany: vi.fn() },
  journalLine: { groupBy: vi.fn() },
  journalEntry: { create: vi.fn() },
  auditLog: { create: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }));

const { createApp } = await import('../src/app');
const app = createApp();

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

function signIn(keys: readonly string[]) {
  db.userProfile.findUnique.mockResolvedValue({
    id: '00000000-0000-4000-8000-0000000000aa',
    authUserId: '00000000-0000-4000-8000-000000000001',
    email: 'me@example.com',
    fullName: 'Ama Mensah',
    isActive: true,
    mustChangePassword: false,
    roles: [{ role: { permissions: keys.map((permissionKey) => ({ permissionKey })) } }],
    branches: [],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.ledgerAccount.findMany.mockResolvedValue([]);
  db.journalLine.groupBy.mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([]);
});

describe('who keeps the books', () => {
  it('gives the permission to the Account Officer role only', () => {
    expect(DEFAULT_ROLE_PERMISSIONS[SYSTEM_ROLES.accountant].permissions).toContain('ledger.use');
    expect(ADMIN_ROLE_PERMISSIONS).not.toContain('ledger.use');
    for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      if (role !== SYSTEM_ROLES.accountant) expect(perms.permissions).not.toContain('ledger.use');
    }
  });

  it('refuses anyone who manages users, even holding the permission', () => {
    expect(canUseLedger(new Set(ALL_PERMISSIONS))).toBe(false);
    expect(canUseLedger(new Set(DEFAULT_ROLE_PERMISSIONS[SYSTEM_ROLES.accountant].permissions))).toBe(true);
  });

  it('lets the Account Officer open the chart of accounts', async () => {
    signIn(DEFAULT_ROLE_PERMISSIONS[SYSTEM_ROLES.accountant].permissions);
    const res = await request(app).get('/api/v1/ledger/accounts').set('Authorization', await auth());
    expect(res.status).toBe(200);
  });

  it('refuses an administrator', async () => {
    signIn(ADMIN_ROLE_PERMISSIONS);
    const res = await request(app).get('/api/v1/ledger/accounts').set('Authorization', await auth());
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/Account Officer only/);
  });

  it('refuses an administrator who also has the Account Officer role', async () => {
    signIn(ALL_PERMISSIONS);
    const res = await request(app).get('/api/v1/ledger/trial-balance').set('Authorization', await auth());
    expect(res.status).toBe(403);
  });

  it.each([
    '/api/v1/ledger/statements/income-statement?dateFrom=2026-01-01&dateTo=2026-03-31',
    '/api/v1/ledger/statements/financial-position?asAt=2026-03-31',
    '/api/v1/ledger/statements/cash-flows/pdf?dateFrom=2026-01-01&dateTo=2026-03-31',
    '/api/v1/ledger/dashboard',
    '/api/v1/ledger/templates',
    '/api/v1/ledger/trial-balance/pdf',
    '/api/v1/ledger/bills',
    '/api/v1/ledger/supplier-payments',
    '/api/v1/ledger/ageing/client',
    '/api/v1/ledger/ageing/supplier/pdf',
    '/api/v1/ledger/party-statement?kind=client&partyId=00000000-0000-4000-8000-000000000101&dateFrom=2026-01-01&dateTo=2026-03-31',
    '/api/v1/ledger/bank/accounts',
    '/api/v1/ledger/assets',
    '/api/v1/ledger/assets-register',
    '/api/v1/ledger/depreciation/runs',
    '/api/v1/ledger/expense-categories',
    '/api/v1/ledger/payroll/employees',
    '/api/v1/ledger/payroll/runs',
    '/api/v1/ledger/payroll/rates',
    '/api/v1/ledger/payroll/loans',
    '/api/v1/ledger/payroll/annual?year=2026',
  ])('refuses an administrator the statements and books pages: %s', async (path) => {
    signIn(ALL_PERMISSIONS);
    const res = await request(app).get(path).set('Authorization', await auth());
    expect(res.status).toBe(403);
  });

  it('refuses an administrator the files on a journal', async () => {
    signIn(ALL_PERMISSIONS);
    const res = await request(app)
      .get('/api/v1/attachments?ownerType=journal&ownerId=00000000-0000-4000-8000-000000000101')
      .set('Authorization', await auth());
    expect(res.status).toBe(403);
  });

  it.each([
    ['/api/v1/ledger/bills/00000000-0000-4000-8000-000000000101/approve', {}],
    ['/api/v1/ledger/supplier-payments', {}],
    ['/api/v1/ledger/bank/import', {}],
    ['/api/v1/ledger/depreciation/run', { month: '2026-01' }],
    ['/api/v1/ledger/expense-categories', { name: 'X' }],
    ['/api/v1/ledger/payroll/employees', { fullName: 'X' }],
    ['/api/v1/ledger/payroll/runs', { month: '2026-12' }],
    ['/api/v1/ledger/payroll/loans', {}],
    ['/api/v1/ledger/payroll/runs/00000000-0000-4000-8000-000000000101/approve', {}],
    ['/api/v1/ledger/assets/00000000-0000-4000-8000-000000000101/dispose', {}],
  ])('refuses an administrator who posts to the books: %s', async (path, body) => {
    signIn(ALL_PERMISSIONS);
    const res = await request(app).post(path).set('Authorization', await auth()).send(body);
    expect(res.status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses everyone else', async () => {
    signIn(['sales.view']);
    const res = await request(app).get('/api/v1/ledger/accounts').set('Authorization', await auth());
    expect(res.status).toBe(403);
  });

  it('refuses a journal that does not balance before touching the database', async () => {
    signIn(DEFAULT_ROLE_PERMISSIONS[SYSTEM_ROLES.accountant].permissions);
    const res = await request(app)
      .post('/api/v1/ledger/journals')
      .set('Authorization', await auth())
      .send({
        date: '2026-03-01',
        memo: 'Test',
        lines: [
          { accountId: '00000000-0000-4000-8000-000000000101', debit: '100.00' },
          { accountId: '00000000-0000-4000-8000-000000000102', credit: '90.00' },
        ],
      });
    expect(res.status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
