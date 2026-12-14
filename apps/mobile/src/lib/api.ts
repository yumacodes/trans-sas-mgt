import * as SecureStore from 'expo-secure-store';

/** The management API's client-app routes. EXPO_PUBLIC_API_URL points a build at another server. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://trans-sas-mgt-api.vercel.app/api/v1').replace(/\/$/, '') + '/app';

export const PRIVACY_URL = 'https://www.trans-sas.com/privacy';
export const TERMS_URL = 'https://www.trans-sas.com/terms';

const TOKEN_KEY = 'tsm.session';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

let token: string | null = null;
let onSignedOut: (() => void) | null = null;

export async function loadToken() {
  token = await SecureStore.getItemAsync(TOKEN_KEY);
  return token;
}
export async function saveToken(value: string | null) {
  token = value;
  if (value) await SecureStore.setItemAsync(TOKEN_KEY, value);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}
export const currentToken = () => token;
/** Called when the server says the session has ended. */
export function setSignedOutHandler(fn: (() => void) | null) {
  onSignedOut = fn;
}

const OFFLINE = "Can't reach Trans-Sas right now. Check your internet connection and try again.";

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(OFFLINE, 0);
  }
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { message?: string; fields?: Record<string, string> } } | null;
  if (!res.ok) {
    if (res.status === 401 && token) {
      await saveToken(null);
      onSignedOut?.();
    }
    throw new ApiError(json?.error?.message ?? 'Something went wrong. Try again.', res.status, json?.error?.fields ?? {});
  }
  return json?.data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
