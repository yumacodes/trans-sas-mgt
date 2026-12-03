import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { ImapFlow } from 'imapflow';
import type { LoginResultDto } from '@tsm/shared';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { supabaseAdmin } from '../lib/supabase';

/**
 * Sign-in with a Marina (Trans-SAS) mailbox.
 *
 * Accounts on MARINA_SIGN_IN_DOMAIN have no app password of their own: the mailbox password
 * is checked against Marina over IMAP, and on success the API issues a normal Supabase
 * session for the account, so the rest of the app (tokens, roles, permissions) is unchanged.
 * Their Supabase password is replaced with a random one, so it can't be used to sign in
 * around Marina (for example with the default password the account was created with).
 */

const UNAVAILABLE = "We couldn't reach the Trans-SAS mail server to check your password. Try again in a moment.";

export function marinaDomain(): string | null {
  return env().MARINA_SIGN_IN_DOMAIN?.toLowerCase().replace(/^@/, '') || null;
}

/** True when this account signs in with its Marina mailbox password. */
export function usesMarinaSignIn(email: string): boolean {
  const domain = marinaDomain();
  return Boolean(domain && email.toLowerCase().endsWith('@' + domain));
}

type PasswordCheck = (email: string, password: string) => Promise<boolean>;

async function checkOverImap(email: string, password: string): Promise<boolean> {
  const { MARINA_IMAP_HOST, MARINA_IMAP_PORT } = env();
  const client = new ImapFlow({
    host: MARINA_IMAP_HOST,
    port: MARINA_IMAP_PORT,
    secure: true,
    auth: { user: email, pass: password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 8000,
    greetingTimeout: 5000,
    socketTimeout: 12000,
  });
  // An interrupted connection rejects through connect(); this only stops an unhandled event.
  client.on('error', () => {});
  try {
    await client.connect();
    return true;
  } catch (err) {
    const failure = err as { authenticationFailed?: boolean; serverResponseCode?: string };
    if (failure.authenticationFailed || failure.serverResponseCode === 'AUTHENTICATIONFAILED') return false;
    logger.warn({ err }, 'marina imap check failed');
    throw new AppError('SERVICE_UNAVAILABLE', UNAVAILABLE);
  } finally {
    client.close();
  }
}

let passwordCheck: PasswordCheck = checkOverImap;

/** Test hook: replace the IMAP check (and restore it with `undefined`). */
export function setMarinaPasswordCheckForTests(fn: PasswordCheck | undefined) {
  passwordCheck = fn ?? checkOverImap;
}

/** True when Marina accepts the mailbox password. Throws SERVICE_UNAVAILABLE if Marina can't be reached. */
export function verifyMarinaPassword(email: string, password: string): Promise<boolean> {
  return passwordCheck(email, password);
}

/** A random password for the Supabase identity, never shown to anyone. */
export const unusablePassword = () => randomBytes(32).toString('base64url');

/** Replace the account's Supabase password so only Marina can sign it in. */
export async function lockAppPassword(authUserId: string): Promise<void> {
  const { error } = await supabaseAdmin().auth.admin.updateUserById(authUserId, { password: unusablePassword() });
  if (error) {
    logger.error({ err: error }, 'could not replace app password for marina account');
    throw new AppError('SERVICE_UNAVAILABLE', "We couldn't sign you in right now. Try again in a moment.");
  }
}

/** Issue a Supabase session for an account whose identity was checked another way. */
export async function issueSession(email: string): Promise<LoginResultDto> {
  const link = await supabaseAdmin().auth.admin.generateLink({ type: 'magiclink', email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) {
    logger.error({ err: link.error }, 'could not create session link for marina account');
    throw new AppError('SERVICE_UNAVAILABLE', "We couldn't sign you in right now. Try again in a moment.");
  }
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = env();
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.verifyOtp({ type: 'magiclink', token_hash: tokenHash });
  if (error || !data.session) {
    if ((error as { code?: string } | null)?.code === 'user_banned') {
      throw new AppError(
        'ACCOUNT_INACTIVE',
        'Your account has been deactivated. Contact your administrator if you believe this is a mistake.',
      );
    }
    logger.error({ err: error }, 'could not open session for marina account');
    throw new AppError('SERVICE_UNAVAILABLE', "We couldn't sign you in right now. Try again in a moment.");
  }
  return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
}
