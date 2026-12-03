import { toPersianDigits } from '@tadvingari/shared';
import { EPS, TIMELINE_FPS } from './constants';

/** Round to milliseconds to keep floating point noise out of the document. */
export function roundTime(t: number): number {
  const r = Math.round(t * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

/** Quantize to the nearest frame (then to ms). */
export function snapToFrame(t: number, fps: number = TIMELINE_FPS): number {
  return roundTime(Math.round(t * fps) / fps);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function approxEq(a: number, b: number, eps = EPS): boolean {
  return Math.abs(a - b) <= eps;
}

/**
 * `mm:ss.f` timecode (hours added when ≥ 1 h). `persian` (default) converts digits to ۰-۹.
 * Tenths are truncated, not rounded, so 9.99 shows 00:09.9 (never 00:10.0 before the 10 s mark).
 */
export function formatTimecode(seconds: number, options: { persian?: boolean; tenths?: boolean } = {}): string {
  const { persian = true, tenths = true } = options;
  const safe = Math.max(0, seconds + EPS);
  const totalTenths = Math.floor(safe * 10);
  const tenth = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  let out = `${h > 0 ? `${h}:${pad(m)}` : pad(m)}:${pad(s)}`;
  if (tenths) out += `.${tenth}`;
  return persian ? toPersianDigits(out) : out;
}

/** Compact ruler label: `0`, `5s` style values as `m:ss` (Persian digits). */
export function formatRulerLabel(seconds: number, step: number): string {
  const showTenths = step < 1;
  const sec = Math.max(0, seconds + EPS);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  let out = `${m}:${String(s).padStart(2, '0')}`;
  if (showTenths) out += `.${Math.floor((sec * 10) % 10)}`;
  return toPersianDigits(out);
}

/** Seconds with up to 2 decimals and Persian digits, e.g. «۳٫۵ ث». */
export function formatSeconds(seconds: number): string {
  const fixed = (Math.round(seconds * 100) / 100).toString().replace('.', '٫');
  return `${toPersianDigits(fixed)} ث`;
}
