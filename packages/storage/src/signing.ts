import { createHmac, timingSafeEqual } from 'node:crypto';
import { StorageError } from './errors';
import { isSafeKey } from './keys';

/*
 * Signed tokens for the local-disk driver's URLs (`GET|POST /v1/files/:token`).
 *
 *   token = base64url(JSON payload) "." base64url(HMAC-SHA256(k, payloadB64))
 *   k     = HMAC-SHA256(JWT_SECRET, "tadvingari:storage-url:v1")   (purpose-bound sub-key)
 *
 * The token is self-contained (key, operation, expiry, constraints), so the API route needs no DB
 * lookup; the signature covers every field so nothing can be swapped.
 */

export type SignedOp = 'get' | 'put';

export interface SignedTokenPayload {
  /** Object key. */
  k: string;
  /** Expiry, unix seconds. */
  e: number;
  /** Operation. */
  o: SignedOp;
  /** put: required content type (base MIME, compared case-insensitively). */
  ct?: string;
  /** put: maximum body size in bytes. */
  mb?: number;
  /** get: download filename (Content-Disposition: attachment). */
  fn?: string;
}

function subKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('tadvingari:storage-url:v1').digest();
}

function mac(secret: string, data: string): Buffer {
  return createHmac('sha256', subKey(secret)).update(data).digest();
}

export function signToken(payload: SignedTokenPayload, secret: string): string {
  if (!secret) throw new Error('storage signing secret is empty');
  if (!isSafeKey(payload.k)) throw new StorageError('bad_request', `unsafe storage key: ${payload.k}`);
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${mac(secret, body).toString('base64url')}`;
}

export interface VerifyOptions {
  /** Expected operation; a token for another operation is rejected. */
  op?: SignedOp;
  /** Current time in ms (tests). */
  now?: number;
}

/**
 * Verify a signed storage token and return its payload. Throws `StorageError` with code
 * `forbidden` (malformed / bad signature / wrong operation) or `expired`.
 */
export function verifySignedToken(token: string, secret: string, opts: VerifyOptions = {}): SignedTokenPayload {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.') || token.length > 4096) throw new StorageError('forbidden', 'malformed storage token');
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = mac(secret, body);
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) throw new StorageError('forbidden', 'invalid storage token signature');
  let payload: SignedTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedTokenPayload;
  } catch {
    throw new StorageError('forbidden', 'malformed storage token payload');
  }
  if (typeof payload?.k !== 'string' || typeof payload.e !== 'number' || (payload.o !== 'get' && payload.o !== 'put') || !isSafeKey(payload.k)) {
    throw new StorageError('forbidden', 'malformed storage token payload');
  }
  if (opts.op && payload.o !== opts.op) throw new StorageError('forbidden', `storage token is not valid for ${opts.op}`);
  if ((opts.now ?? Date.now()) > payload.e * 1000) throw new StorageError('expired', 'storage token expired');
  return payload;
}

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/**
 * Parse an HTTP `Range` header for a resource of `size` bytes.
 * Returns `null` to serve the whole body (absent, non-bytes or multi-range header — RFC 9110 lets
 * servers ignore those) or the single satisfiable range. Throws `range_not_satisfiable`.
 */
export function parseRangeHeader(header: string | undefined | null, size: number): ByteRange | null {
  if (!header) return null;
  const m = /^\s*bytes\s*=\s*(.+)$/i.exec(header);
  if (!m) return null;
  const specs = m[1]!.split(',').map((s) => s.trim()).filter(Boolean);
  if (specs.length !== 1) return null;
  const r = /^(\d*)-(\d*)$/.exec(specs[0]!);
  if (!r || (r[1] === '' && r[2] === '')) throw new StorageError('range_not_satisfiable', `invalid range ${header}`);
  let start: number;
  let end: number;
  if (r[1] === '') {
    const suffix = Number(r[2]);
    if (suffix === 0 || size === 0) throw new StorageError('range_not_satisfiable', `invalid range ${header}`);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(r[1]);
    end = r[2] === '' ? size - 1 : Math.min(Number(r[2]), size - 1);
    if (start >= size || start > end) throw new StorageError('range_not_satisfiable', `range ${header} not satisfiable for ${size} bytes`);
  }
  return { start, end };
}

/** RFC 6266 / 5987 Content-Disposition value safe for non-ASCII (Persian) filenames. */
export function contentDisposition(filename: string, type: 'attachment' | 'inline' = 'attachment'): string {
  const cleaned = filename.replace(/[\r\n"\\/]/g, '_').slice(0, 200);
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
