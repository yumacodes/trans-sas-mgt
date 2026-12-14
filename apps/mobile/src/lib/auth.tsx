import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AppAccountDto, AppSessionDto } from '@tsm/shared';
import { api, loadToken, saveToken, setSignedOutHandler } from './api';

interface AuthState {
  ready: boolean;
  account: AppAccountDto | null;
  signIn: (session: AppSessionDto) => Promise<void>;
  signOut: () => Promise<void>;
  setAccount: (account: AppAccountDto) => void;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<AppAccountDto | null>(null);

  const forget = useCallback(() => {
    setAccount(null);
    queryClient.removeQueries({ queryKey: ['orders'] });
  }, [queryClient]);

  useEffect(() => {
    setSignedOutHandler(forget);
    (async () => {
      try {
        if (await loadToken()) setAccount(await api<AppAccountDto>('/me'));
      } catch {
        // Offline or the session ended: browse signed out; the token is kept unless it was refused.
      } finally {
        setReady(true);
      }
    })();
    return () => setSignedOutHandler(null);
  }, [forget]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      account,
      setAccount,
      signIn: async (session) => {
        await saveToken(session.token);
        setAccount(session.account);
      },
      signOut: async () => {
        await api('/auth/signout', { method: 'POST' }).catch(() => undefined);
        await saveToken(null);
        forget();
      },
      deleteAccount: async () => {
        await api('/me', { method: 'DELETE' });
        await saveToken(null);
        forget();
      },
    }),
    [ready, account, forget],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
