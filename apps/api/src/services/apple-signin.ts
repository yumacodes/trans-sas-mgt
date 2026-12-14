import { SignJWT, importPKCS8 } from 'jose';
import { env } from '../config/env';
import { logger } from '../lib/logger';

/**
 * Sign in with Apple's server API. Apple requires apps that offer Sign in with Apple to revoke
 * the user's tokens when they delete their account. That needs a refresh token, which the app's
 * one-time authorization code is exchanged for at sign-in. Without the Apple key settings both
 * calls do nothing, and sign-in itself still works from the identity token alone.
 */

const APPLE = 'https://appleid.apple.com';

export function appleKeyConfigured() {
  const e = env();
  return Boolean(e.APPLE_TEAM_ID && e.APPLE_KEY_ID && e.APPLE_PRIVATE_KEY);
}

async function clientSecret() {
  const e = env();
  const key = await importPKCS8(e.APPLE_PRIVATE_KEY!.replace(/\\n/g, '\n'), 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: e.APPLE_KEY_ID! })
    .setIssuer(e.APPLE_TEAM_ID!)
    .setSubject(e.APPLE_BUNDLE_ID)
    .setAudience(APPLE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

async function post(path: string, params: Record<string, string>) {
  const res = await fetch(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env().APPLE_BUNDLE_ID, client_secret: await clientSecret(), ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  return res;
}

/** Returns Apple's refresh token for this sign-in, or null if it can't be had. */
export async function exchangeAppleCode(code: string | undefined): Promise<string | null> {
  if (!code || !appleKeyConfigured()) return null;
  try {
    const res = await post('/auth/token', { grant_type: 'authorization_code', code });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'apple code exchange refused');
      return null;
    }
    const body = (await res.json()) as { refresh_token?: string };
    return body.refresh_token ?? null;
  } catch (err) {
    logger.warn({ err }, 'apple code exchange failed');
    return null;
  }
}

/** Revokes the Apple link. Failures are logged, never thrown: deleting the account goes ahead. */
export async function revokeAppleToken(refreshToken: string | null): Promise<boolean> {
  if (!refreshToken || !appleKeyConfigured()) return false;
  try {
    const res = await post('/auth/revoke', { token: refreshToken, token_type_hint: 'refresh_token' });
    if (!res.ok) logger.warn({ status: res.status }, 'apple token revoke refused');
    return res.ok;
  } catch (err) {
    logger.warn({ err }, 'apple token revoke failed');
    return false;
  }
}
