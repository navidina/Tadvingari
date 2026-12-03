import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** SHA-256 hex digest — used to store refresh tokens, OTP codes, invite tokens and API keys. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time comparison of two hex digests / strings. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Opaque random token (base64url). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Numeric one-time code with the given number of digits (no leading-zero bias). */
export function randomNumericCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String(randomInt(0, 10));
  return out;
}

export const API_KEY_PREFIX = 'tdv_';

export interface GeneratedApiKey {
  /** Full secret shown to the user once: `tdv_<prefix>_<secret>`. */
  key: string;
  /** Public lookup prefix shown in UI (`tdv_ab12cd34`). */
  prefix: string;
  /** SHA-256 of the full key (stored). */
  hash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const id = randomBytes(4).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  const key = `${API_KEY_PREFIX}${id}_${secret}`;
  return { key, prefix: `${API_KEY_PREFIX}${id}`, hash: sha256(key) };
}
