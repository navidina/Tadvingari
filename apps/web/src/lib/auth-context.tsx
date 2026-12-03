'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OtpVerifyBody, TeamDto, UserDto } from '@tadvingari/shared';
import { createAuthApi, createUsersApi, getApiClient, isApiError, type ApiClient } from './api';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: UserDto | null;
  teams: TeamDto[];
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
  const usersApi = useMemo(() => createUsersApi(client), [client]);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<UserDto | null>(null);
  const [teams, setTeams] = useState<TeamDto[]>([]);

  const reload = useCallback(async () => {
    if (!client.isAuthenticated) {
      setUser(null);
      setTeams([]);
      setStatus('anonymous');
      return;
    }
    try {
      const me = await usersApi.me();
      setUser(me.user);
      setTeams(me.teams);
      setStatus('authenticated');
    } catch (err) {
      if (isApiError(err) && err.isNetworkError && client.isAuthenticated) {
        // Offline: keep the session, show as anonymous until reconnect.
        setStatus('anonymous');
        return;
      }
      client.clearSession();
      setUser(null);
      setTeams([]);
      setStatus('anonymous');
    }
  }, [client, usersApi]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      teams,
      client,
      requestOtp: (phone) => authApi.requestOtp({ phone }),
      async verifyOtp(body) {
        const res = await authApi.verifyOtp(body);
        setUser(res.user);
        setStatus('authenticated');
        void reload();
        return { isNewUser: res.isNewUser };
      },
      async logout() {
        await authApi.logout();
        setUser(null);
        setTeams([]);
        setStatus('anonymous');
      },
      reload,
    }),
    [status, user, teams, client, authApi, reload],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
