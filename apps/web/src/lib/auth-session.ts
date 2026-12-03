/*
 * Signed-in state of the web app, framework-free (AuthProvider renders it; tests drive it
 * directly). Rules:
 *  - `/v1/users/me` rejected with 401/403 → the tokens are invalid: clear them, `anonymous`.
 *  - Offline, 5xx, 429 (a proxy error page during an API deploy, a rate limit) → keep the tokens and
 *    show a retryable `error` state; never log the user out for a transient failure.
 *  - The client reports an ended session (refresh token rejected/revoked, signed out in another
 *    tab) → `anonymous`, so the auth guards redirect to /login?next=…
 */
import type { TeamDto, UserDto } from '@tadvingari/shared';
import { createUsersApi, isApiError, type ApiClient } from './api';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'error';

export interface AuthState {
  status: AuthStatus;
  user: UserDto | null;
  teams: TeamDto[];
  /** Persian message for `error` (the session is kept; offer a retry). */
  errorFa: string | null;
}

export const INITIAL_AUTH_STATE: AuthState = { status: 'loading', user: null, teams: [], errorFa: null };

const OFFLINE_FA = 'ارتباط با سرور برقرار نشد؛ اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.';
const UNAVAILABLE_FA = 'سرور موقتاً در دسترس نیست؛ چند لحظه بعد دوباره تلاش کنید.';

/** True when `/v1/users/me` failed because the credentials are not (or no longer) valid. */
export function isAuthRejection(err: unknown): boolean {
  return isApiError(err) && (err.status === 401 || err.status === 403);
}

export class AuthSession {
  private state: AuthState = INITIAL_AUTH_STATE;
  private readonly listeners = new Set<(s: AuthState) => void>();
  private readonly users: ReturnType<typeof createUsersApi>;
  private seq = 0;

  constructor(readonly client: ApiClient) {
    this.users = createUsersApi(client);
  }

  get snapshot(): AuthState {
    return this.state;
  }

  subscribe(listener: (s: AuthState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private set(next: AuthState): void {
    this.state = next;
    for (const l of [...this.listeners]) l(next);
  }

  /** Follow the client's session-expiry events; returns the unsubscribe function. */
  start(): () => void {
    return this.client.onSessionExpired(() => this.signedOut());
  }

  /** Re-fetch `/v1/users/me`. */
  async reload(): Promise<void> {
    const id = ++this.seq;
    if (!this.client.isAuthenticated) {
      this.signedOut();
      return;
    }
    try {
      const me = await this.users.me();
      if (id !== this.seq) return;
      this.set({ status: 'authenticated', user: me.user, teams: me.teams, errorFa: null });
    } catch (err) {
      if (id !== this.seq) return;
      if (isAuthRejection(err) || !this.client.isAuthenticated) {
        this.client.clearSession();
        this.signedOut();
        return;
      }
      // Transient: keep the tokens (and whatever user we knew) and let the user retry.
      const errorFa = isApiError(err) ? (err.isNetworkError ? OFFLINE_FA : err.status === 429 ? err.messageFa : UNAVAILABLE_FA) : UNAVAILABLE_FA;
      this.set({ ...this.state, status: 'error', errorFa });
    }
  }

  signedIn(user: UserDto): void {
    this.seq++;
    this.set({ status: 'authenticated', user, teams: this.state.teams, errorFa: null });
  }

  signedOut(): void {
    this.seq++;
    if (this.state.status === 'anonymous' && !this.state.user) return;
    this.set({ status: 'anonymous', user: null, teams: [], errorFa: null });
  }
}
