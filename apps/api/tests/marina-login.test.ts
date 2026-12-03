import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sign-in for Trans-SAS mailbox accounts: Marina checks the password over IMAP (replaced
 * here by a fake check), then the API opens a Supabase session for the account. Accounts
 * on other domains keep signing in with their app password.
 */
process.env.MARINA_SIGN_IN_DOMAIN = 'trans-sas.com';

const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  passwordResetRequest: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));

const supabaseAuth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  verifyOtp: vi.fn(),
  admin: { updateUserById: vi.fn(), generateLink: vi.fn() },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: supabaseAuth }) }));

const { createApp } = await import('../src/app');
const { setMarinaPasswordCheckForTests } = await import('../src/services/marina');
const app = createApp();

const marinaCheck = vi.fn();
setMarinaPasswordCheckForTests(marinaCheck);

const staff = {
  id: 'p1',
  authUserId: 'auth-1',
  email: 'ama@trans-sas.com',
  isActive: true,
  mustChangePassword: true,
};
const login = (identifier: string, password = 'mailbox-pass') =>
  request(app).post('/api/v1/auth/login').send({ identifier, password });

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  supabaseAuth.admin.updateUserById.mockResolvedValue({ data: {}, error: null });
  supabaseAuth.admin.generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'hash' } }, error: null });
  supabaseAuth.verifyOtp.mockResolvedValue({
    data: { session: { access_token: 'access', refresh_token: 'refresh' } },
    error: null,
  });
});

describe('Marina mailbox sign-in', () => {
  it('checks the password with Marina and opens a session without the app password', async () => {
    db.userProfile.findUnique.mockResolvedValue(staff);
    marinaCheck.mockResolvedValue(true);

    const res = await login('ama');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
    expect(marinaCheck).toHaveBeenCalledWith('ama@trans-sas.com', 'mailbox-pass');
    expect(supabaseAuth.signInWithPassword).not.toHaveBeenCalled();
    expect(supabaseAuth.admin.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'ama@trans-sas.com' });
    expect(supabaseAuth.verifyOtp).toHaveBeenCalledWith({ type: 'magiclink', token_hash: 'hash' });
  });

  it('replaces the app password and skips the first-sign-in password change', async () => {
    db.userProfile.findUnique.mockResolvedValue(staff);
    marinaCheck.mockResolvedValue(true);

    await login('ama@trans-sas.com');

    const [authUserId, change] = supabaseAuth.admin.updateUserById.mock.calls[0]!;
    expect(authUserId).toBe('auth-1');
    expect(change.password).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(db.userProfile.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { mustChangePassword: false } });
  });

  it('rejects a wrong mailbox password with the usual message and opens no session', async () => {
    db.userProfile.findUnique.mockResolvedValue(staff);
    marinaCheck.mockResolvedValue(false);

    const res = await login('ama');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(supabaseAuth.admin.updateUserById).not.toHaveBeenCalled();
    expect(supabaseAuth.admin.generateLink).not.toHaveBeenCalled();
  });

  it('refuses a deactivated mailbox account before contacting Marina', async () => {
    db.userProfile.findUnique.mockResolvedValue({ ...staff, isActive: false });

    const res = await login('ama');

    expect(res.body.error.code).toBe('ACCOUNT_INACTIVE');
    expect(marinaCheck).not.toHaveBeenCalled();
  });

  it('keeps app-password sign-in for accounts on other domains', async () => {
    db.userProfile.findUnique.mockResolvedValue({ ...staff, email: 'admin@example.com', mustChangePassword: false });
    supabaseAuth.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'a', refresh_token: 'r' } },
      error: null,
    });

    const res = await login('admin');

    expect(res.status).toBe(200);
    expect(marinaCheck).not.toHaveBeenCalled();
    expect(supabaseAuth.signInWithPassword).toHaveBeenCalledWith({ email: 'admin@example.com', password: 'mailbox-pass' });
  });

  it('records no admin reset request for a mailbox account', async () => {
    db.userProfile.findFirst.mockResolvedValue({ id: 'p1', fullName: 'Ama', email: 'ama@trans-sas.com' });

    const res = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'ama@trans-sas.com', username: 'ama' });

    expect(res.status).toBe(200);
    expect(db.passwordResetRequest.create).not.toHaveBeenCalled();
  });
});
