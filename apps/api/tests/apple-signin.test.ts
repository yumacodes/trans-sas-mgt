import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Apple asks apps with Sign in with Apple to revoke the user's tokens when they delete their
 * account. The sign-in's authorization code is exchanged for a refresh token, which is revoked
 * on deletion. Both calls are signed with the company's Apple key (an ES256 client secret).
 */
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
process.env.APPLE_TEAM_ID = 'TEAM123456';
process.env.APPLE_KEY_ID = 'KEY1234567';
process.env.APPLE_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n');

const { exchangeAppleCode, revokeAppleToken } = await import('../src/services/apple-signin');

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());

const sent = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call] as [string, { body: URLSearchParams }];
  return { url, params: Object.fromEntries(init.body.entries()) };
};

describe('Sign in with Apple server calls', () => {
  it('exchanges the authorization code for a refresh token with a signed client secret', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ refresh_token: 'r-token' }), { status: 200 }));
    await expect(exchangeAppleCode('auth-code-123')).resolves.toBe('r-token');
    const { url, params } = sent();
    expect(url).toBe('https://appleid.apple.com/auth/token');
    expect(params).toMatchObject({ grant_type: 'authorization_code', code: 'auth-code-123', client_id: 'com.transsas.shop' });
    expect(decodeProtectedHeader(params.client_secret!)).toMatchObject({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decodeJwt(params.client_secret!)).toMatchObject({ iss: 'TEAM123456', sub: 'com.transsas.shop', aud: 'https://appleid.apple.com' });
  });

  it('returns null without calling Apple when there is no code, or when Apple refuses', async () => {
    await expect(exchangeAppleCode(undefined)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(new Response('{"error":"invalid_grant"}', { status: 400 }));
    await expect(exchangeAppleCode('stale')).resolves.toBeNull();
  });

  it('revokes the refresh token, and never throws when Apple is unreachable', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 200 }));
    await expect(revokeAppleToken('r-token')).resolves.toBe(true);
    expect(sent()).toMatchObject({ url: 'https://appleid.apple.com/auth/revoke', params: { token: 'r-token', token_type_hint: 'refresh_token' } });

    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(revokeAppleToken('r-token')).resolves.toBe(false);
    await expect(revokeAppleToken(null)).resolves.toBe(false);
  });
});
