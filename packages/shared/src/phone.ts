import { z } from 'zod';
import { toEnglishDigits } from './persian';

/*
 * Iranian mobile numbers. Canonical storage form: `09xxxxxxxxx` (11 digits).
 * Accepted inputs: 09121234567, 9121234567, +989121234567, 989121234567, 00989121234567,
 * with Persian/Arabic digits, spaces, dashes or parentheses.
 */

const CANONICAL_RE = /^09\d{9}$/;

/** Normalize to `09xxxxxxxxx`, or `null` if the input is not an Iranian mobile number. */
export function normalizeIranMobile(input: string): string | null {
  let s = toEnglishDigits(input).replace(/[\s\-().\u200c\u200e\u200f]/g, '');
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = '0' + s.slice(2);
  else if (s.startsWith('9') && s.length === 10) s = '0' + s;
  return CANONICAL_RE.test(s) ? s : null;
}

export function isValidIranMobile(input: string): boolean {
  return normalizeIranMobile(input) !== null;
}

/** `09121234567` → `+989121234567`. Throws on invalid input. */
export function toE164IranMobile(input: string): string {
  const n = normalizeIranMobile(input);
  if (!n) throw new Error(`invalid Iranian mobile number: ${input}`);
  return `+98${n.slice(1)}`;
}

/** `09121234567` → `0912***4567` for logs and UI. */
export function maskPhone(phone: string): string {
  const n = normalizeIranMobile(phone) ?? phone;
  if (n.length < 8) return n;
  return `${n.slice(0, 4)}***${n.slice(-4)}`;
}

/** zod schema that accepts any supported form and outputs the canonical `09xxxxxxxxx`. */
export const iranMobileSchema = z.string().transform((value, ctx) => {
  const n = normalizeIranMobile(value);
  if (!n) {
    ctx.addIssue({ code: 'custom', message: 'شمارهٔ موبایل معتبر نیست' });
    return z.NEVER;
  }
  return n;
});
