import { ProviderError, kindForStatus } from './errors';

/** Injectable fetch (tests, proxies). Defaults to the global fetch. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  provider: string;
  fetch?: FetchLike;
  /** Per-request timeout. Default 60 s. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HttpRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  /** JSON body (serialized) — or pass `body` for FormData / raw bytes. */
  json?: unknown;
  body?: RequestInit["body"];
}

const MAX_ERROR_BODY = 2000;

/** Combine a caller signal with a timeout; returns the signal and a disposer. */
export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; dispose: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException(`timed out after ${timeoutMs} ms`, 'TimeoutError')), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/** Perform a request and return the Response for 2xx; throws ProviderError otherwise. */
export async function httpRequest(req: HttpRequest, opts: HttpOptions): Promise<{ response: Response; dispose: () => void }> {
  const doFetch = opts.fetch ?? (globalThis.fetch as FetchLike);
  const { signal, dispose } = withTimeout(opts.signal, opts.timeoutMs ?? 60_000);
  const headers: Record<string, string> = { ...req.headers };
  let body = req.body;
  if (req.json !== undefined) {
    headers['content-type'] ??= 'application/json';
    body = JSON.stringify(req.json);
  }
  let response: Response;
  try {
    response = await doFetch(req.url, { method: req.method ?? (body ? 'POST' : 'GET'), headers, body, signal });
  } catch (err) {
    dispose();
    if (opts.signal?.aborted) throw new ProviderError('request aborted', { provider: opts.provider, kind: 'aborted', cause: err });
    const timedOut = signal.aborted;
    throw new ProviderError(`${opts.provider}: ${timedOut ? 'request timed out' : 'network error'} (${req.url})`, {
      provider: opts.provider,
      kind: timedOut ? 'timeout' : 'unavailable',
      cause: err,
    });
  }
  if (!response.ok) {
    let text = '';
    try {
      text = (await response.text()).slice(0, MAX_ERROR_BODY);
    } catch {
      // body unreadable; status is enough
    }
    dispose();
    throw new ProviderError(`${opts.provider}: HTTP ${response.status}${text ? ` — ${text.slice(0, 300)}` : ''}`, {
      provider: opts.provider,
      kind: kindForStatus(response.status),
      status: response.status,
      body: text,
    });
  }
  return { response, dispose };
}

export async function requestJson<T = unknown>(req: HttpRequest, opts: HttpOptions): Promise<T> {
  const { response, dispose } = await httpRequest(req, opts);
  try {
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch (err) {
      throw new ProviderError(`${opts.provider}: response is not JSON`, {
        provider: opts.provider,
        kind: 'invalid_response',
        cause: err,
        body: text.slice(0, MAX_ERROR_BODY),
      });
    }
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw readError(err, opts);
  } finally {
    dispose();
  }
}

export async function requestBinary(req: HttpRequest, opts: HttpOptions): Promise<{ data: Uint8Array; contentType: string; headers: Headers }> {
  const { response, dispose } = await httpRequest(req, opts);
  try {
    const data = new Uint8Array(await response.arrayBuffer());
    return { data, contentType: response.headers.get('content-type') ?? 'application/octet-stream', headers: response.headers };
  } catch (err) {
    throw readError(err, opts);
  } finally {
    dispose();
  }
}

function readError(err: unknown, opts: HttpOptions): ProviderError {
  if (opts.signal?.aborted) return new ProviderError('request aborted', { provider: opts.provider, kind: 'aborted', cause: err });
  return new ProviderError(`${opts.provider}: failed reading response`, { provider: opts.provider, kind: 'timeout', cause: err });
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export function bearer(apiKey: string | undefined): Record<string, string> {
  return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
}

export function invalidResponse(provider: string, message: string, body?: unknown): ProviderError {
  return new ProviderError(`${provider}: ${message}`, {
    provider,
    kind: 'invalid_response',
    body: body === undefined ? undefined : JSON.stringify(body).slice(0, MAX_ERROR_BODY),
  });
}

/** Sleep that rejects on abort. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
