import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, createAuthApi, createMemoryTokenStore, createUsersApi, type StoredTokens } from '../src/lib/api';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function setup(handler: Handler, initial: StoredTokens | null = null) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  const tokens = createMemoryTokenStore(initial);
  const onSessionExpired = vi.fn();
  const client = new ApiClient({ baseUrl: 'http://api.test/', fetch: fetchImpl, tokenStore: tokens, now: () => 1_000, onSessionExpired });
  return { client, calls, tokens, onSessionExpired };
}

const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];
const session: StoredTokens = { accessToken: 'old-access', refreshToken: 'refresh-token-1', expiresAt: 0 };

describe('ApiClient', () => {
  it('builds URLs with query strings and sends JSON with the bearer token', async () => {
    const { client, calls } = setup(() => json(200, { ok: true }), session);
    await client.post('/v1/things', { a: 1 }, { query: { x: 'y', skip: undefined, n: 2 } });
    expect(calls[0]!.url).toBe('http://api.test/v1/things?x=y&n=2');
    expect(header(calls[0]!.init, 'authorization')).toBe('Bearer old-access');
    expect(header(calls[0]!.init, 'content-type')).toBe('application/json');
    expect(calls[0]!.init.body).toBe('{"a":1}');
  });

  it('maps error bodies to ApiError with the Persian message', async () => {
    const { client } = setup(() =>
      json(402, { error: { code: 'INSUFFICIENT_TOKENS', message: 'x', messageFa: 'توکن کافی نیست', details: { need: 5 } } }),
    );
    const err = await client.get('/v1/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 402, code: 'INSUFFICIENT_TOKENS', messageFa: 'توکن کافی نیست', details: { need: 5 } });
  });

  it('falls back to a generic Persian message for non-JSON errors and network failures', async () => {
    const { client } = setup(() => new Response('boom', { status: 502 }));
    const err = (await client.get('/v1/x').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('INTERNAL');
    expect(err.messageFa.length).toBeGreaterThan(0);

    const offline = setup(() => {
      throw new TypeError('fetch failed');
    });
    const netErr = (await offline.client.get('/v1/x').catch((e: unknown) => e)) as ApiError;
    expect(netErr.isNetworkError).toBe(true);
    expect(netErr.code).toBe('NETWORK_ERROR');
  });

  it('refreshes once on TOKEN_EXPIRED (single-flight) and retries', async () => {
    let refreshCount = 0;
    const { client, calls, tokens } = setup(async (url, init) => {
      if (url.endsWith('/v1/auth/refresh')) {
        refreshCount++;
        expect(JSON.parse(String(init.body))).toEqual({ refreshToken: 'refresh-token-1' });
        await new Promise((r) => setTimeout(r, 5));
        return json(200, { accessToken: 'new-access', refreshToken: 'refresh-token-2', expiresIn: 900 });
      }
      return header(init, 'authorization') === 'Bearer new-access'
        ? json(200, { path: url })
        : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', messageFa: 'منقضی' } });
    }, session);

    const [a, b] = await Promise.all([client.get<{ path: string }>('/v1/a'), client.get<{ path: string }>('/v1/b')]);
    expect(a.path).toBe('http://api.test/v1/a');
    expect(b.path).toBe('http://api.test/v1/b');
    expect(refreshCount).toBe(1);
    expect(tokens.get()).toEqual({ accessToken: 'new-access', refreshToken: 'refresh-token-2', expiresAt: 1_000 + 900_000 });
    expect(header(calls.find((c) => c.url.endsWith('/refresh'))!.init, 'authorization')).toBeUndefined();
  });

  it('clears the session and notifies when refresh is rejected', async () => {
    const { client, tokens, onSessionExpired } = setup((url) =>
      url.endsWith('/v1/auth/refresh')
        ? json(401, { error: { code: 'TOKEN_INVALID', message: 'bad', messageFa: 'نامعتبر' } })
        : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', messageFa: 'منقضی' } }),
    session);
    await expect(client.get('/v1/a')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect(tokens.get()).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it('does not refresh on other 401 codes', async () => {
    const handler = vi.fn(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'no', messageFa: 'وارد شوید' } }));
    const { client, calls } = setup(handler, session);
    await expect(client.get('/v1/a')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(calls).toHaveLength(1);
  });
});

describe('auth/users helpers', () => {
  it('verifyOtp stores the session; logout clears it and revokes the refresh token', async () => {
    const user = { id: 'u1', phone: '09121234567', name: null, email: null, role: 'user', plan: 'free', avatarUrl: null, referralCode: null, createdAt: '2026-01-01T00:00:00Z' };
    const { client, calls, tokens } = setup((url) => {
      if (url.endsWith('/otp/verify')) return json(200, { accessToken: 'acc', refreshToken: 'ref-12345678', expiresIn: 60, user, isNewUser: true });
      if (url.endsWith('/users/me')) return json(200, { user, teams: [] });
      return json(200, { ok: true });
    });
    const auth = createAuthApi(client);
    const users = createUsersApi(client);
    const res = await auth.verifyOtp({ phone: '09121234567', code: '12345' });
    expect(res.isNewUser).toBe(true);
    expect(tokens.get()?.accessToken).toBe('acc');
    expect((await users.me()).user.id).toBe('u1');
    expect(header(calls[1]!.init, 'authorization')).toBe('Bearer acc');
    await auth.logout();
    expect(tokens.get()).toBeNull();
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ refreshToken: 'ref-12345678' });
  });
});
