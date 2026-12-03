import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/*
 * Outgoing webhooks of the business render API (`/v1/public/*`). Dependency-free (node built-ins
 * only) so the worker can import it via `@tadvingari/api/webhooks` and sign/deliver the
 * `render.succeeded` / `render.failed` callbacks.
 *
 * Signature header (Stripe-style, replay-resistant):
 *   X-Tadvingari-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 * Every API key has its own signing secret, derived from the server master secret, so nothing
 * extra is stored and api + worker compute the same value:
 *   secret = "whsec_" + base64url(HMAC-SHA256(masterSecret, "webhook:" + apiKeyId))
 * (masterSecret = env JWT_SECRET; rotating it rotates every webhook secret.)
 */

export const WEBHOOK_SIGNATURE_HEADER = 'x-tadvingari-signature';
export const WEBHOOK_EVENT_HEADER = 'x-tadvingari-event';
export const WEBHOOK_DELIVERY_HEADER = 'x-tadvingari-delivery';
/** Receivers should reject signatures older than this (seconds). */
export const WEBHOOK_TOLERANCE_SEC = 300;

export type WebhookEvent = 'render.succeeded' | 'render.failed' | 'render.canceled' | 'webhook.test';

/** Per-API-key signing secret. */
export function webhookSecretFor(masterSecret: string, apiKeyId: string): string {
  return `whsec_${createHmac('sha256', masterSecret).update(`webhook:${apiKeyId}`).digest('base64url')}`;
}

/** `t=…,v1=…` header value for `body` (the exact bytes sent). */
export function signWebhook(secret: string, body: string, timestampSec: number = Math.floor(Date.now() / 1000)): string {
  const sig = createHmac('sha256', secret).update(`${timestampSec}.${body}`).digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

export interface VerifyWebhookResult {
  ok: boolean;
  reason?: 'malformed' | 'expired' | 'mismatch';
  timestampSec?: number;
}

/** Verify a signature header (receivers and tests). */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | undefined | null,
  opts: { toleranceSec?: number; nowSec?: number } = {},
): VerifyWebhookResult {
  if (!header) return { ok: false, reason: 'malformed' };
  const parts = new Map<string, string[]>();
  for (const piece of header.split(',')) {
    const idx = piece.indexOf('=');
    if (idx <= 0) continue;
    const k = piece.slice(0, idx).trim();
    const v = piece.slice(idx + 1).trim();
    parts.set(k, [...(parts.get(k) ?? []), v]);
  }
  const t = Number(parts.get('t')?.[0]);
  const sigs = parts.get('v1') ?? [];
  if (!Number.isInteger(t) || sigs.length === 0) return { ok: false, reason: 'malformed' };
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - t) > (opts.toleranceSec ?? WEBHOOK_TOLERANCE_SEC)) return { ok: false, reason: 'expired', timestampSec: t };
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
  for (const s of sigs) {
    const got = Buffer.from(s);
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true, timestampSec: t };
  }
  return { ok: false, reason: 'mismatch', timestampSec: t };
}

// ---------------------------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------------------------

export interface RenderWebhookData {
  id: string;
  status: 'succeeded' | 'failed' | 'canceled';
  projectId: string | null;
  templateId?: string | null;
  output?: {
    downloadUrl: string;
    expiresAt: string;
    durationSec: number;
    width: number;
    height: number;
    quality: string;
  } | null;
  error?: { code: string; message: string; messageFa: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface WebhookEnvelope<T = unknown> {
  id: string;
  type: WebhookEvent;
  createdAt: string;
  data: T;
}

export function buildWebhookEnvelope<T>(type: WebhookEvent, data: T, opts: { id?: string; now?: Date } = {}): WebhookEnvelope<T> {
  return { id: opts.id ?? randomUUID(), type, createdAt: (opts.now ?? new Date()).toISOString(), data };
}

export function renderWebhookEvent(status: RenderWebhookData['status']): WebhookEvent {
  return status === 'succeeded' ? 'render.succeeded' : status === 'canceled' ? 'render.canceled' : 'render.failed';
}

/** Minimal view of a `jobs` row (structural, so the worker can pass its own row type). */
export interface RenderJobLike {
  id: string;
  status: string;
  projectId: string | null;
  apiKeyId: string | null;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: { code: string; message: string; messageFa: string } | null;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface PreparedRenderWebhook {
  url: string;
  secret: string;
  event: WebhookEvent;
  payload: WebhookEnvelope<RenderWebhookData>;
}

/**
 * Build the webhook for a finished API render job, or null when no webhook applies (not an API
 * job, no `webhookUrl`, or not in a final state). `download` is the signed URL of the output asset.
 * Worker usage after the job row reached its final status:
 *   const hook = prepareRenderWebhook(job, env.JWT_SECRET, download);
 *   if (hook) await deliverWebhook({ ...hook, allowHttp: env.NODE_ENV !== 'production', allowPrivate: env.NODE_ENV !== 'production' });
 */
export function prepareRenderWebhook(
  job: RenderJobLike,
  masterSecret: string,
  download: { url: string; expiresAt: Date } | null,
  opts: { now?: Date; deliveryId?: string } = {},
): PreparedRenderWebhook | null {
  const url = typeof job.input.webhookUrl === 'string' ? job.input.webhookUrl : null;
  if (!url || !job.apiKeyId) return null;
  if (job.status !== 'succeeded' && job.status !== 'failed' && job.status !== 'canceled') return null;
  const status = job.status;
  const out = job.output ?? {};
  const data: RenderWebhookData = {
    id: job.id,
    status,
    projectId: job.projectId,
    templateId: typeof job.input.templateId === 'string' ? job.input.templateId : null,
    output:
      status === 'succeeded' && download
        ? {
            downloadUrl: download.url,
            expiresAt: download.expiresAt.toISOString(),
            durationSec: Number(out.durationSec ?? 0),
            width: Number(out.width ?? 0),
            height: Number(out.height ?? 0),
            quality: String(out.quality ?? job.input.quality ?? ''),
          }
        : null,
    error: status === 'succeeded' ? null : job.error ? { code: job.error.code, message: job.error.message, messageFa: job.error.messageFa } : null,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
  const event = renderWebhookEvent(status);
  return {
    url,
    secret: webhookSecretFor(masterSecret, job.apiKeyId),
    event,
    payload: buildWebhookEnvelope(event, data, { id: opts.deliveryId, now: opts.now }),
  };
}

// ---------------------------------------------------------------------------------------------
// URL safety (SSRF) and delivery
// ---------------------------------------------------------------------------------------------

export class WebhookUrlError extends Error {
  constructor(
    message: string,
    readonly reason: 'scheme' | 'host' | 'private_address' | 'invalid',
  ) {
    super(message);
    this.name = 'WebhookUrlError';
  }
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public IPs. */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
    if (v === '::' || v === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
  }
  return false;
}

export interface CallbackUrlPolicy {
  /** Allow `http:` (dev/test). Production requires https. */
  allowHttp?: boolean;
  /** Allow loopback/private hosts (dev/test only). */
  allowPrivate?: boolean;
}

/** Static check of a customer callback URL (scheme, credentials, obvious private hosts). Throws WebhookUrlError. */
export function assertCallbackUrl(raw: string, policy: CallbackUrlPolicy = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookUrlError('invalid URL', 'invalid');
  }
  if (url.protocol !== 'https:' && !(policy.allowHttp && url.protocol === 'http:')) throw new WebhookUrlError('callback URL must use https', 'scheme');
  if (url.username || url.password) throw new WebhookUrlError('callback URL must not contain credentials', 'invalid');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new WebhookUrlError('callback URL has no host', 'host');
  if (!policy.allowPrivate) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new WebhookUrlError('callback host is not public', 'host');
    }
    if (isIP(host) && isPrivateAddress(host)) throw new WebhookUrlError('callback address is not public', 'private_address');
  }
  return url;
}

export interface DeliverWebhookOptions extends CallbackUrlPolicy {
  url: string;
  secret: string;
  event: WebhookEvent;
  /** JSON-serializable envelope (see buildWebhookEnvelope). */
  payload: WebhookEnvelope;
  /** Total attempts (default 4) with exponential backoff (1 s, 4 s, 16 s by default). */
  attempts?: number;
  backoffMs?: (attempt: number) => number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** DNS resolver (tests). */
  resolve?: (host: string) => Promise<string[]>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export interface DeliveryAttempt {
  attempt: number;
  status: number | null;
  error?: string;
  durationMs: number;
}

export interface DeliveryResult {
  delivered: boolean;
  deliveryId: string;
  attempts: DeliveryAttempt[];
}

async function defaultResolve(host: string): Promise<string[]> {
  const rows = await lookup(host, { all: true, verbatim: true });
  return rows.map((r) => r.address);
}

/**
 * POST the signed envelope to the customer's URL. 2xx = delivered; 4xx (except 408/429) stops
 * retrying; 5xx/network errors retry with backoff. Resolves the host first and refuses private
 * addresses (DNS-rebinding defence) unless `allowPrivate`. Never throws for HTTP/network errors.
 */
export async function deliverWebhook(opts: DeliverWebhookOptions): Promise<DeliveryResult> {
  const url = assertCallbackUrl(opts.url, opts);
  if (!opts.allowPrivate && !isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    const addresses = await (opts.resolve ?? defaultResolve)(url.hostname);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new WebhookUrlError('callback host resolves to a non-public address', 'private_address');
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const total = Math.max(1, opts.attempts ?? 4);
  const backoff = opts.backoffMs ?? ((attempt: number) => 1000 * 4 ** (attempt - 1));
  const body = JSON.stringify(opts.payload);
  const deliveryId = opts.payload.id;
  const attempts: DeliveryAttempt[] = [];
  for (let attempt = 1; attempt <= total; attempt += 1) {
    const started = Date.now();
    const ts = Math.floor((opts.now?.() ?? new Date()).getTime() / 1000);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'user-agent': 'Tadvingari-Webhooks/1.0',
          [WEBHOOK_SIGNATURE_HEADER]: signWebhook(opts.secret, body, ts),
          [WEBHOOK_EVENT_HEADER]: opts.event,
          [WEBHOOK_DELIVERY_HEADER]: deliveryId,
        },
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      attempts.push({ attempt, status: res.status, durationMs: Date.now() - started });
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 200 && res.status < 300) return { delivered: true, deliveryId, attempts };
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
    } catch (err) {
      attempts.push({ attempt, status: null, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started });
    }
    if (attempt < total) await sleep(backoff(attempt));
  }
  return { delivered: false, deliveryId, attempts };
}
