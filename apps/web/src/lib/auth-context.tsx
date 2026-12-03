'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OtpVerifyBody, TeamDto, UserDto } from '@tadvingari/shared';
import { createAuthApi, getApiClient, type ApiClient } from './api';
import { AuthSession, type AuthStatus } from './auth-session';

export type { AuthStatus } from './auth-session';

export interface AuthContextValue {
  /** `error`: /v1/users/me failed transiently (offline, 5xx, 429); the session is kept — offer `reload`. */
  status: AuthStatus;
  user: UserDto | null;
  teams: TeamDto[];
  /** Persian message for `status === 'error'`. */
  errorFa: string | null;
  client: ApiClient;
  /** Request an OTP SMS. Returns `devCode` in development. */
  requestOtp(phone: string): Promise<{ expiresInSec: number; resendInSec: number; devCode?: string }>;
  verifyOtp(body: OtpVerifyBody): Promise<{ isNewUser: boolean }>;
  logout(): Promise<void>;
  /** Re-fetch /v1/users/me. */
  reload(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, client: injected }: { children: ReactNode; client?: ApiClient }) {
  const client = useMemo(() => injected ?? getApiClient(), [injected]);
  const authApi = useMemo(() => createAuthApi(client), [client]);
  const session = useMemo(() => new AuthSession(client), [client]);
  const [state, setState] = useState(session.snapshot);

  useEffect(() => {
    setState(session.snapshot);
    const off = session.subscribe(setState);
    // A failed refresh (revoked/expired refresh token) ends the session: guards redirect to login.
    const stop = session.start();
    void session.reload();
    return () => {
      off();
      stop();
    };
  }, [session]);

  // Transient failure: try again when the browser comes back online.
  useEffect(() => {
    if (state.status !== 'error' || typeof window === 'undefined') return;
    const onOnline = () => void session.reload();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [state.status, session]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      user: state.user,
      teams: state.teams,
      errorFa: state.errorFa,
      client,
      requestOtp: (phone) => authApi.requestOtp({ phone }),
      async verifyOtp(body) {
        const res = await authApi.verifyOtp(body);
        session.signedIn(res.user);
        void session.reload();
        return { isNewUser: res.isNewUser };
      },
      async logout() {
        await authApi.logout();
        session.signedOut();
      },
      reload: () => session.reload(),
    }),
    [state, client, authApi, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
