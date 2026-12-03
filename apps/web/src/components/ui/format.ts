/*
 * Persian display helpers for the account/billing/admin UI: Persian digits, Jalali dates (Tehran
 * time), Toman amounts and token counts. Pure functions (unit tested in format.test.ts).
 */
import {
  formatJalali,
  formatNumber,
  formatRelativeFa,
  formatToman,
  rialToToman,
  toPersianDigits,
  type Aspect,
} from '@tadvingari/shared';

/** Persian-grouped integer/decimal: 12500 → «۱۲٬۵۰۰». */
export function faNum(value: number | null | undefined, fractionDigits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = fractionDigits === 0 ? Math.round(value) : value;
  let out = formatNumber(rounded, { fractionDigits });
  // Drop a trailing «٫۰» etc. so 12.0 → ۱۲.
  if (fractionDigits > 0 && out.includes('٫')) out = out.replace(/۰+$/, '').replace(/٫$/, '');
  return out;
}

/** Amount in Rial shown as Toman: 1,250,000 ریال → «۱۲۵٬۰۰۰ تومان». */
export function toman(amountRial: number | null | undefined): string {
  if (amountRial === null || amountRial === undefined || !Number.isFinite(amountRial)) return '—';
  return formatToman(amountRial);
}

/** Toman without the unit (for big numbers next to a separate unit label). */
export function tomanNumber(amountRial: number): string {
  return formatNumber(rialToToman(amountRial));
}

export function tokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${faNum(n)} توکن`;
}

/** Signed token delta for ledgers: +۵۰ / −۳. */
export function signedTokens(n: number): string {
  if (n === 0) return '۰';
  return `${n > 0 ? '+' : '−'}${faNum(Math.abs(n))}`;
}

export function faPercent(ratio: number | null | undefined, fractionDigits = 0): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${faNum(ratio * 100, fractionDigits)}٪`;
}

function toDate(input: string | Date | null | undefined): Date | null {
  if (!input) return null;
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** «۱۴۰۵/۰۹/۱۲» */
export function faDate(input: string | Date | null | undefined): string {
  const d = toDate(input);
  return d ? formatJalali(d, 'YYYY/MM/DD') : '—';
}

/** «۱۲ آذر ۱۴۰۵» */
export function faDateLong(input: string | Date | null | undefined): string {
  const d = toDate(input);
  return d ? formatJalali(d, 'D MMMM YYYY') : '—';
}

/** «۱۴۰۵/۰۹/۱۲ — ۱۴:۰۵» */
export function faDateTime(input: string | Date | null | undefined): string {
  const d = toDate(input);
  return d ? formatJalali(d, 'YYYY/MM/DD [—] HH:mm') : '—';
}

/** «۳ ساعت پیش» */
export function faRelative(input: string | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(input);
  return d ? formatRelativeFa(d, now) : '—';
}

/** Whole days from `now` until `input` (negative when past). */
export function daysUntil(input: string | Date, now: Date = new Date()): number {
  const d = toDate(input);
  if (!d) return 0;
  return Math.ceil((d.getTime() - now.getTime()) / 86_400_000);
}

/** mm:ss in Persian digits (durations, countdowns). */
export function faClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return toPersianDigits(`${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
}

/** Short duration: 75 → «۱:۱۵». */
export function faDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const out = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  return toPersianDigits(out);
}

export const ASPECT_LABELS_FA: Record<Aspect, string> = {
  '9:16': 'عمودی ۹:۱۶',
  '1:1': 'مربع ۱:۱',
  '16:9': 'افقی ۱۶:۹',
};

/** CSS aspect-ratio value for a project aspect. */
export function aspectRatioCss(aspect: Aspect): string {
  return aspect === '9:16' ? '9 / 16' : aspect === '1:1' ? '1 / 1' : '16 / 9';
}
