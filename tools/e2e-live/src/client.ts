/** Minimal JSON client for the Tadvingari API, as a real HTTP client would use it. */

export interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly where: string,
  ) {
    super(`${where} → HTTP ${status}: ${JSON.stringify(body).slice(0, 600)}`);
  }
  get code(): string | undefined {
    return (this.body as { error?: { code?: string } } | null)?.error?.code;
  }
}

export interface RequestOptions {
  body?: unknown;
  token?: string;
  apiKey?: string;
  teamId?: string;
  headers?: Record<string, string>;
  /** Accepted statuses (default: any 2xx). */
  expect?: number[];
}

export class Client {
  token: string | undefined;

  constructor(readonly baseUrl: string) {}

  async request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
    const token = opts.token ?? this.token;
    if (token && !opts.apiKey) headers.authorization = `Bearer ${token}`;
    if (opts.apiKey) headers['x-api-key'] = opts.apiKey;
    if (opts.teamId) headers['x-team-id'] = opts.teamId;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(this.baseUrl + path, { method, headers, body, redirect: 'manual' });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    const ok = opts.expect ? opts.expect.includes(res.status) : res.status >= 200 && res.status < 300;
    if (!ok) throw new ApiError(res.status, parsed, `${method} ${path}`);
    return { status: res.status, headers: res.headers, body: parsed as T };
  }

  get<T = any>(path: string, opts?: RequestOptions) {
    return this.request<T>('GET', path, opts).then((r) => r.body);
  }
  post<T = any>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>('POST', path, { ...opts, body: body ?? {} }).then((r) => r.body);
  }
  put<T = any>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>('PUT', path, { ...opts, body: body ?? {} }).then((r) => r.body);
  }
  patch<T = any>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>('PATCH', path, { ...opts, body: body ?? {} }).then((r) => r.body);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
