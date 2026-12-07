import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_LIMIT_MS, IDLE_NOTICE, idleRemaining, markActivity } from './idle';

/**
 * Sessions end after 10 minutes without activity: a warning a minute before, then sign-out.
 * A stored session that sat unused past the limit (browser closed overnight) isn't resumed.
 */
const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth }, supabaseConfigured: true }));
vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(() => new Promise(() => {})) },
  onAuthFailure: () => () => {},
}));

const { IdleGuard } = await import('./IdleGuard');
const { AuthProvider, useAuth } = await import('./AuthProvider');

const MINUTE = 60_000;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: () => {} } } });
  auth.signOut.mockResolvedValue({ error: null });
});
afterEach(() => vi.useRealTimers());

describe('the activity clock', () => {
  it('runs out 10 minutes after the last activity, and counts no record as run out', () => {
    expect(idleRemaining()).toBe(0);
    markActivity(1_000_000);
    expect(idleRemaining(1_000_000 + 4 * MINUTE)).toBe(6 * MINUTE);
    expect(idleRemaining(1_000_000 + IDLE_LIMIT_MS)).toBe(0);
  });
});

describe('IdleGuard', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: false }));

  it('warns a minute before, and keeps the session when asked', async () => {
    const onExpire = vi.fn();
    render(<IdleGuard onExpire={onExpire} onSignOut={() => {}} />);

    act(() => void vi.advanceTimersByTime(8 * MINUTE));
    expect(screen.queryByText('Are you still there?')).toBeNull();

    act(() => void vi.advanceTimersByTime(MINUTE + 2_000));
    expect(screen.getByText('Are you still there?')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Stay signed in' }).click());
    expect(screen.queryByText('Are you still there?')).toBeNull();
    act(() => void vi.advanceTimersByTime(9 * MINUTE));
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('signs out once 10 minutes pass with nothing done', () => {
    const onExpire = vi.fn();
    render(<IdleGuard onExpire={onExpire} onSignOut={() => {}} />);
    act(() => void vi.advanceTimersByTime(IDLE_LIMIT_MS + 1_000));
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('counts clicks and key presses as activity', () => {
    const onExpire = vi.fn();
    render(<IdleGuard onExpire={onExpire} onSignOut={() => {}} />);
    act(() => void vi.advanceTimersByTime(7 * MINUTE));
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })));
    act(() => void vi.advanceTimersByTime(7 * MINUTE));
    expect(onExpire).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(4 * MINUTE));
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('keeps going while the person works in another tab', () => {
    const onExpire = vi.fn();
    render(<IdleGuard onExpire={onExpire} onSignOut={() => {}} />);
    act(() => void vi.advanceTimersByTime(9 * MINUTE + 5_000));
    expect(screen.getByText('Are you still there?')).toBeInTheDocument();
    act(() => {
      markActivity(); // written by the other tab
      window.dispatchEvent(new StorageEvent('storage', { key: 'tsm.lastActivity' }));
    });
    expect(screen.queryByText('Are you still there?')).toBeNull();
    expect(onExpire).not.toHaveBeenCalled();
  });
});

function Status() {
  const { status, notice } = useAuth();
  return (
    <p>
      {status}|{notice ?? ''}
    </p>
  );
}

const session = { user: { id: 'u1' }, access_token: 'a', refresh_token: 'r' };

function renderProvider() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <Status />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe('reopening the app', () => {
  it('ends a stored session left unused past the limit, and says why', async () => {
    markActivity(Date.now() - IDLE_LIMIT_MS - MINUTE);
    auth.getSession.mockResolvedValue({ data: { session } });
    renderProvider();
    await waitFor(() => expect(screen.getByText(`signedOut|${IDLE_NOTICE}`)).toBeInTheDocument());
    expect(auth.signOut).toHaveBeenCalled();
  });

  it('ends a session from before the limit existed (no activity on record)', async () => {
    auth.getSession.mockResolvedValue({ data: { session } });
    renderProvider();
    await waitFor(() => expect(auth.signOut).toHaveBeenCalled());
  });

  it('resumes a session used within the last 10 minutes', async () => {
    markActivity(Date.now() - 3 * MINUTE);
    auth.getSession.mockResolvedValue({ data: { session } });
    renderProvider();
    await waitFor(() => expect(screen.getByText(/^loading\|/)).toBeInTheDocument());
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});
