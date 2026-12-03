import { createHash } from 'node:crypto';

/** Stable 32-bit seed from any string (FNV-1a). */
export function seedFrom(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32) for mocks — never Math.random in provider code. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Round to milliseconds (timestamps) / given decimals. */
export function round(n: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** Round USD costs to 1e-6. */
export function roundUsd(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Rough token estimate for budgeting (≈ 4 chars/token for Latin, ≈ 2.5 for Persian). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let nonAscii = 0;
  for (const ch of text) if (ch.charCodeAt(0) > 127) nonAscii++;
  const ratio = nonAscii > text.length / 2 ? 2.5 : 4;
  return Math.max(1, Math.ceil(text.length / ratio));
}

/** Split an array into chunks of at most `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function toBuffer(data: Uint8Array): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}
