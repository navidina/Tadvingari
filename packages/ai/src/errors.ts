/**
 * Provider errors. `kind` drives the router: input errors are not retried on another provider,
 * everything else (auth, quota, outage, sanctions/geo-blocks, bad responses) falls back.
 */
export type ProviderErrorKind =
  | 'bad_request'
  | 'auth'
  | 'blocked'
  | 'rate_limit'
  | 'unavailable'
  | 'timeout'
  | 'invalid_response'
  | 'refused'
  | 'not_configured'
  | 'aborted';

export interface ProviderErrorOptions {
  provider: string;
  kind: ProviderErrorKind;
  status?: number;
  cause?: unknown;
  /** Raw response body excerpt for logs (never shown to users). */
  body?: string;
}

export class ProviderError extends Error {
  readonly provider: string;
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  readonly body?: string;

  constructor(message: string, opts: ProviderErrorOptions) {
    super(message, { cause: opts.cause });
    this.name = 'ProviderError';
    this.provider = opts.provider;
    this.kind = opts.kind;
    this.status = opts.status;
    this.body = opts.body;
  }

  /** Whether another provider may succeed where this one failed. */
  get fallbackAllowed(): boolean {
    return this.kind !== 'bad_request' && this.kind !== 'aborted';
  }
}

/** Every candidate failed; `errors` holds one entry per attempted provider. */
export class AllProvidersFailedError extends Error {
  readonly capability: string;
  readonly errors: { provider: string; error: unknown }[];

  constructor(capability: string, errors: { provider: string; error: unknown }[]) {
    const detail = errors.map((e) => `${e.provider}: ${errorMessage(e.error)}`).join('; ');
    super(`all ${capability} providers failed${detail ? ` (${detail})` : ''}`);
    this.name = 'AllProvidersFailedError';
    this.capability = capability;
    this.errors = errors;
  }
}

/** No candidate satisfies the route request (quality, cost cap, language, open circuits). */
export class NoProviderAvailableError extends Error {
  readonly capability: string;
  constructor(capability: string, reason: string) {
    super(`no ${capability} provider available: ${reason}`);
    this.name = 'NoProviderAvailableError';
    this.capability = capability;
  }
}

/** Map an HTTP status to a provider error kind. 403/451 are treated as geo/sanction blocks. */
export function kindForStatus(status: number): ProviderErrorKind {
  if (status === 401) return 'auth';
  if (status === 403 || status === 451) return 'blocked';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate_limit';
  if (status === 400 || status === 404 || status === 413 || status === 415 || status === 422) return 'bad_request';
  return 'unavailable';
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof ProviderError) return err.kind === 'aborted';
  return err instanceof Error && (err.name === 'AbortError' || (err as { code?: string }).code === 'ABORT_ERR');
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
