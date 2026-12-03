import { act, render, wait } from './dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, createMemoryTokenStore, type StoredTokens } from '@/lib/api';
import { AuthProvider, useAuth, type AuthContextValue } from '@/lib/auth-context';
import { AuthSession } from '@/lib/auth-session';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = { id: 'u1', phone: '09121234567', name: null, email: null, role: 'user', plan: 'free', avatarUrl: null, referralCode: null, createdAt: '2026-01-01T00:00:00Z' };
const session: StoredTokens = { accessToken: 'acc', refreshToken: 'ref-1', expiresAt: 0 };

function client(handler: Handler, initial: StoredTokens | null = session) {
  const tokens = createMemoryTokenStore(initial);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init ?? {})) as unknown as typeof fetch;
  return { client: new ApiClient({ baseUrl: 'http://api.test', fetch: fetchImpl, tokenStore: tokens, locks: null }), tokens };
}

describe('AuthSession: /v1/users/me failures', () => {
  it.each([
    ['a non-JSON 502 from the proxy during a deploy', () => new Response('<html>502 Bad Gateway</html>', { status: 502 })],
    ['a 503', () => json(503, { error: { code: 'INTERNAL', message: 'x', messageFa: 'خطا' } })],
    ['a 429 rate limit', () => json(429, { error: { code: 'RATE_LIMITED', message: 'x', messageFa: 'درخواست‌ها زیاد است' } })],
    ['a network failure', () => {
      throw new TypeError('fetch failed');
    }],
  ])('keeps the tokens and shows a retryable error on %s', async (_label, me) => {
    let fail = true;
    const { client: c, tokens } = client(() => (fail ? me() : json(200, { user, teams: [] })));
    const s = new AuthSession(c);
    await s.reload();
    expect(tokens.get()).toEqual(session);
    expect(s.snapshot.status).toBe('error');
    expect(s.snapshot.errorFa).toMatch(/[؀-ۿ]/);
    fail = false;
    await s.reload();
    expect(s.snapshot).toMatchObject({ status: 'authenticated', user: { id: 'u1' } });
  });

  it.each([401, 403])('ends the session when the server rejects the credentials (%i)', async (status) => {
    const { client: c, tokens } = client(() => json(status, { error: { code: status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', message: 'x', messageFa: 'وارد شوید' } }));
    const s = new AuthSession(c);
    await s.reload();
    expect(tokens.get()).toBeNull();
    expect(s.snapshot).toMatchObject({ status: 'anonymous', user: null });
  });
});

function Probe({ onValue }: { onValue: (v: AuthContextValue) => void }) {
  onValue(useAuth());
  return null;
}

describe('AuthProvider', () => {
  it('turns anonymous (guards redirect to /login) when a token refresh is rejected', async () => {
    let revoked = false;
    const { client: c, tokens } = client((url) => {
      if (url.endsWith('/v1/users/me')) return json(200, { user, teams: [] });
      if (url.endsWith('/v1/auth/refresh')) return json(401, { error: { code: 'TOKEN_INVALID', message: 'revoked', messageFa: 'نامعتبر' } });
      return revoked ? json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', messageFa: 'منقضی' } }) : json(200, {});
    });
    let auth!: AuthContextValue;
    const view = await render(
      <AuthProvider client={c}>
        <Probe onValue={(v) => (auth = v)} />
      </AuthProvider>,
    );
    await wait(10);
    expect(auth.status).toBe('authenticated');

    // "Log out all devices" elsewhere: the next request's refresh fails.
    revoked = true;
    await act(async () => {
      await c.get('/v1/projects').catch(() => undefined);
    });
    expect(tokens.get()).toBeNull();
    expect(auth.status).toBe('anonymous');
    expect(auth.user).toBeNull();
    expect(auth.teams).toEqual([]);
    await view.unmount();
  });

  it('does not log out when /v1/users/me returns a 502 on load', async () => {
    const handler = vi.fn(() => new Response('bad gateway', { status: 502 }));
    const { client: c, tokens } = client(handler);
    let auth!: AuthContextValue;
    const view = await render(
      <AuthProvider client={c}>
        <Probe onValue={(v) => (auth = v)} />
      </AuthProvider>,
    );
    await wait(10);
    expect(auth.status).toBe('error');
    expect(tokens.get()).toEqual(session);
    await view.unmount();
  });
});
