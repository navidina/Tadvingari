/*
 * Small pure validators shared by account pages (unit tested): Iranian IBAN (شبا) checksum,
 * brand-kit hex colors and the payment-result query status.
 */
import { toEnglishDigits } from '@tadvingari/shared';
import type { PaymentResultStatus } from '@/lib/api/billing';

/** Iranian IBAN (IR + 24 digits, ISO 13616 mod-97 checksum). Accepts Persian digits and spaces. */
export function isValidSheba(input: string): boolean {
  const v = toEnglishDigits(input).replace(/[\s-]/g, '').toUpperCase();
  const iban = v.startsWith('IR') ? v : `IR${v}`;
  if (!/^IR\d{24}$/.test(iban)) return false;
  const rearranged = `${iban.slice(4)}1827${iban.slice(2, 4)}`;
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}

const HEX6 = /^#[0-9a-f]{6}$/i;

/** «abc» / «#ABC» / «#aabbcc» → «#aabbcc»; null when not a hex color. */
export function normalizeHex(input: string): string | null {
  const v = input.trim().replace(/^#?/, '#');
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`.toLowerCase();
  return HEX6.test(v) ? v.toLowerCase() : null;
}

/** `status` query param of /billing/result (set by the API callback redirect). */
export function parseResultStatus(v: string | null): PaymentResultStatus {
  return v === 'paid' || v === 'already_paid' || v === 'canceled' || v === 'failed' ? v : 'error';
}
