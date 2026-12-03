/*
 * Pure helpers of the phone + OTP login (unit tested): digit sanitizing (Persian/Arabic digits),
 * phone display grouping, OTP cell editing with paste, safe `next` redirects.
 */
import { isValidIranMobile, normalizeIranMobile, toEnglishDigits } from '@tadvingari/shared';

export const OTP_LENGTH = 6;

/** Keep ASCII digits only (Persian ۰-۹ and Arabic ٠-٩ are converted first). */
export function digitsOnly(input: string): string {
  const arabic = input.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  return toEnglishDigits(arabic).replace(/\D+/g, '');
}

/** Phone as typed → canonical `09xxxxxxxxx`, or null while incomplete/invalid. */
export function parsePhone(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  return isValidIranMobile(raw) ? normalizeIranMobile(raw) : null;
}

/** Why a phone is not acceptable yet (Persian), or null when valid. */
export function phoneError(input: string): string | null {
  const d = digitsOnly(input);
  if (!d) return 'شمارهٔ موبایل را وارد کنید.';
  const local = d.startsWith('98') && d.length === 12 ? `0${d.slice(2)}` : d.startsWith('9') && d.length === 10 ? `0${d}` : d;
  if (!local.startsWith('09')) return 'شمارهٔ موبایل باید با ۰۹ شروع شود.';
  if (local.length < 11) return 'شمارهٔ موبایل ۱۱ رقم است.';
  if (local.length > 11) return 'شمارهٔ موبایل بیش از ۱۱ رقم است.';
  return parsePhone(local) ? null : 'این شمارهٔ موبایل معتبر نیست.';
}

/** Group a (partial) mobile number for display while typing: 0912 345 6789. */
export function formatPhoneInput(input: string): string {
  const d = digitsOnly(input).slice(0, 11);
  if (d.length <= 4) return d;
  if (d.length <= 7) return `${d.slice(0, 4)} ${d.slice(4)}`;
  return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
}

/**
 * Apply typed or pasted text at cell `index` of the OTP boxes. Returns the new cells and the cell
 * to focus next. Pasting a whole code fills from the start.
 */
export function applyOtpInput(cells: readonly string[], index: number, text: string, length = OTP_LENGTH): { cells: string[]; focus: number } {
  const digits = digitsOnly(text);
  const next = Array.from({ length }, (_, i) => cells[i] ?? '');
  if (!digits) {
    next[index] = '';
    return { cells: next, focus: index };
  }
  const start = digits.length >= length ? 0 : index;
  let i = start;
  for (const ch of digits) {
    if (i >= length) break;
    next[i++] = ch;
  }
  return { cells: next, focus: Math.min(i, length - 1) };
}

export function otpValue(cells: readonly string[]): string {
  return cells.join('');
}

export function isOtpComplete(cells: readonly string[], length = OTP_LENGTH): boolean {
  return cells.length >= length && cells.slice(0, length).every((c) => /^\d$/.test(c));
}

/** Only same-origin absolute paths are allowed as post-login redirects. */
export function safeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/^\/(login)(\/|\?|$)/.test(next)) return fallback;
  return next;
}
