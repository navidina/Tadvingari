/*
 * Typed fetch client for the Tadvingari API (`/v1/...`).
 *  - JSON in/out; errors become `ApiError` with the server's `code` and Persian `messageFa`.
 *  - Access token is attached as `Authorization: Bearer`; on 401 TOKEN_EXPIRED the client refreshes
 *    once (single-flight across concurrent requests) and retries the request.
 *  - Tokens live in a `TokenStore` (localStorage with in-memory fallback; injectable for tests/SSR).
 */
import {
  errorMessageFa,
  type ApiErrorResponse,
  type AuthTokens,
  type MeResponse,
  type OkResponse,
  type OtpRequestBody,
  type OtpRequestResponse,
  type OtpVerifyBody,
  type OtpVerifyResponse,
  type RefreshResponse,
  type UpdateMeBody,
  type UserDto,
} from '@tadvingari/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageFa: string,
    readonly details?: unknown,
  ) {
    super(`${code}: ${messageFa}`);
    this.name = 'ApiError';
  }

  /** Status 0 = the request never reached the server. */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

export interface TokenStore {
  get(): StoredTokens | null;
  set(tokens: StoredTokens | null): void;
}

export const TOKEN_STORAGE_KEY = 'tadv.auth';

/** In-memory store (SSR, tests). */
export function createMemoryTokenStore(initial: StoredTokens | null = null): TokenStore {
  let value = initial;
  return {
    get: () => value,
    set: (t) => {
      value = t;
    },
  };
}

/** localStorage-backed store; falls back to memory when storage is unavailable. */
export function createBrowserTokenStore(key = TOKEN_STORAGE_KEY): TokenStore {
  const memory = createMemoryTokenStore();
  const storage = (): Storage | null => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      return null;
    }
  };
  return {
    get() {
      const s = storage();
      if (!s) return memory.get();
      try {
        const raw = s.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<StoredTokens>;
        if (typeof parsed.accessToken !== 'string' || typeof parsed.refreshToken !== 'string') return null;
        return { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken, expiresAt: Number(parsed.expiresAt) || 0 };
      } catch {
        return memory.get();
      }
    },
    set(tokens) {
      memory.set(tokens);
      const s = storage();
      if (!s) return;
      try {
        if (tokens) s.setItem(key, JSON.stringify(tokens));
        else s.removeItem(key);
      } catch {
        // quota / private mode — memory copy is enough for this tab
      }
    },
  };
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Skip the Authorization header and the refresh-on-401 logic. */
  anonymous?: boolean;
}

export interface ApiClientOptions {
  baseUrl: string;
  tokenStore?: TokenStore;
  fetch?: typeof fetch;
  now?: () => number;
  /** Called after tokens are cleared because refresh failed (e.g. redirect to /login). */
  onSessionExpired?: () => void;
}

export function toStoredTokens(t: AuthTokens, now: number): StoredTokens {
  return { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: now + t.expiresIn * 1000 };
}

export class ApiClient {
  readonly baseUrl: string;
  readonly tokens: TokenStore;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onSessionExpired?: () => void;
  private refreshing: Promise<boolean> | null = null;

  constructor(opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.tokens = opts.tokenStore ?? createBrowserTokenStore();
    this.fetchImpl = opts.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = opts.now ?? Date.now;
    this.onSessionExpired = opts.onSessionExpired;
  }

  url(path: string, query?: Record<string, QueryValue>): string {
    const p = path.startsWith('/') ? path : `/${path}`;
    let url = `${this.baseUrl}${p}`;
    if (query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) qs.set(k, String(v));
      const s = qs.toString();
      if (s) url += `?${s}`;
    }
    return url;
  }

  async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await this.send(path, opts);
    if (res.ok || opts.anonymous) return this.handle<T>(res);
    const err = await toApiError(res);
    if (err.status === 401 && err.code === 'TOKEN_EXPIRED' && this.tokens.get()?.refreshToken) {
      if (await this.refresh()) return this.handle<T>(await this.send(path, opts));
    }
    throw err;
  }

  get<T>(path: string, query?: Record<string, QueryValue>, opts: Omit<RequestOptions, 'method' | 'query'> = {}) {
    return this.request<T>(path, { ...opts, method: 'GET', query });
  }
  post<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) {
    return this.request<T>(path, { ...opts, method: 'POST', body });
  }
  patch<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) {
    return this.request<T>(path, { ...opts, method: 'PATCH', body });
  }
  put<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) {
    return this.request<T>(path, { ...opts, method: 'PUT', body });
  }
  delete<T>(path: string, opts: Omit<RequestOptions, 'method'> = {}) {
    return this.request<T>(path, { ...opts, method: 'DELETE' });
  }

  /** Rotate tokens with the stored refresh token. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  setSession(tokens: AuthTokens): void {
    this.tokens.set(toStoredTokens(tokens, this.now()));
  }

  clearSession(): void {
    this.tokens.set(null);
  }

  get isAuthenticated(): boolean {
    return this.tokens.get() !== null;
  }

  private async doRefresh(): Promise<boolean> {
    const current = this.tokens.get();
    if (!current) return false;
    try {
      const res = await this.send('/v1/auth/refresh', { method: 'POST', body: { refreshToken: current.refreshToken }, anonymous: true });
      if (!res.ok) throw await toApiError(res);
      const next = (await res.json()) as RefreshResponse;
      this.setSession(next);
      return true;
    } catch (err) {
      // Network failures keep the session (user may be offline); auth failures end it.
      if (isApiError(err) && err.isNetworkError) return false;
      this.clearSession();
      this.onSessionExpired?.();
      return false;
    }
  }

  private async send(path: string, opts: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
    let body: BodyInit | undefined;
    if (opts.body instanceof FormData || opts.body instanceof Blob) {
      body = opts.body;
    } else if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    if (!opts.anonymous) {
      const t = this.tokens.get();
      if (t) headers.authorization = `Bearer ${t.accessToken}`;
    }
    try {
      return await this.fetchImpl(this.url(path, opts.query), { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new ApiError(0, 'NETWORK_ERROR', 'ارتباط با سرور برقرار نشد؛ اتصال اینترنت را بررسی کنید.', String(err));
    }
  }

  private async handle<T>(res: Response): Promise<T> {
    if (!res.ok) throw await toApiError(res);
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let payload: Partial<ApiErrorResponse> | null = null;
  try {
    payload = (await res.json()) as Partial<ApiErrorResponse>;
  } catch {
    payload = null;
  }
  const e = payload?.error;
  const code = typeof e?.code === 'string' ? e.code : res.status >= 500 ? 'INTERNAL' : 'HTTP_' + res.status;
  const messageFa = typeof e?.messageFa === 'string' ? e.messageFa : errorMessageFa(code);
  return new ApiError(res.status, code, messageFa, e?.details);
}

/** Endpoint helpers built on top of the client (other areas add theirs in their own modules). */
export function createAuthApi(client: ApiClient) {
  return {
    requestOtp: (body: OtpRequestBody) => client.post<OtpRequestResponse>('/v1/auth/otp/request', body, { anonymous: true }),
    async verifyOtp(body: OtpVerifyBody): Promise<OtpVerifyResponse> {
      const res = await client.post<OtpVerifyResponse>('/v1/auth/otp/verify', body, { anonymous: true });
      client.setSession(res);
      return res;
    },
    async logout(): Promise<void> {
      const t = client.tokens.get();
      client.clearSession();
      if (t) await client.post<OkResponse>('/v1/auth/logout', { refreshToken: t.refreshToken }, { anonymous: true }).catch(() => undefined);
    },
  };
}

export function createUsersApi(client: ApiClient) {
  return {
    me: () => client.get<MeResponse>('/v1/users/me'),
    updateMe: (body: UpdateMeBody) => client.patch<{ user: UserDto }>('/v1/users/me', body),
  };
}

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

let singleton: ApiClient | null = null;

/** Shared browser client (lazy so SSR never touches localStorage). */
export function getApiClient(): ApiClient {
  singleton ??= new ApiClient({ baseUrl: API_BASE_URL });
  return singleton;
}
