/**
 * Inactivity limit. Supabase keeps a browser signed in indefinitely (the refresh token is
 * stored and renewed), so the app ends the session itself after IDLE_LIMIT_MS without any
 * activity: no click, key press, scroll or touch in any of its tabs.
 *
 * The time of the last activity is kept in localStorage, shared by every tab, so working in
 * one tab keeps the others alive, and reopening the browser after the limit asks for the
 * password again.
 */
export const IDLE_LIMIT_MS = 10 * 60_000;
/** The warning appears this long before the sign-out. */
export const IDLE_WARNING_MS = 60_000;

export const IDLE_NOTICE = 'You were signed out after 10 minutes without activity. Sign in again to continue.';

const KEY = 'tsm.lastActivity';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Records activity now. */
export function markActivity(now = Date.now()) {
  storage()?.setItem(KEY, String(now));
}

export function lastActivity(): number | null {
  const value = Number(storage()?.getItem(KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Milliseconds left before the limit; 0 once reached, or when no activity is on record. */
export function idleRemaining(now = Date.now()) {
  const last = lastActivity();
  if (last === null) return 0;
  return Math.max(0, IDLE_LIMIT_MS - (now - last));
}

export function clearActivity() {
  storage()?.removeItem(KEY);
}

/** Events that count as someone using the app. */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;
