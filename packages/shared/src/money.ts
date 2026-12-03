import { toPersianDigits } from './persian';

/*
 * Money: all amounts are stored and transferred as integer **Rial**. Toman (= Rial / 10) is a
 * display unit only.
 */

/** Persian thousands separator (U+066C ARABIC THOUSANDS SEPARATOR). */
export const PERSIAN_THOUSANDS_SEPARATOR = '٬';

/** Group an integer with separators: 1234567 → "1,234,567" (or Persian "۱٬۲۳۴٬۵۶۷"). */
export function formatNumber(value: number, opts: { persian?: boolean; fractionDigits?: number } = {}): string {
  const { persian = true, fractionDigits = 0 } = opts;
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(fractionDigits);
  const [intPart, fracPart] = fixed.split('.') as [string, string | undefined];
  const sep = persian ? PERSIAN_THOUSANDS_SEPARATOR : ',';
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  let out = fracPart ? `${grouped}${persian ? '٫' : '.'}${fracPart}` : grouped;
  if (negative) out = `-${out}`;
  return persian ? toPersianDigits(out) : out;
}

export function rialToToman(rial: number): number {
  return Math.floor(rial / 10);
}

export function tomanToRial(toman: number): number {
  return Math.round(toman * 10);
}

/** 125000 → "۱۲۵٬۰۰۰ ریال". */
export function formatRial(amountRial: number, opts: { persian?: boolean; unit?: boolean } = {}): string {
  const { persian = true, unit = true } = opts;
  const n = formatNumber(Math.round(amountRial), { persian });
  return unit ? `${n} ${persian ? 'ریال' : 'IRR'}` : n;
}

/** Takes a **Rial** amount and formats it in Toman: 125000 → "۱۲٬۵۰۰ تومان". */
export function formatToman(amountRial: number, opts: { persian?: boolean; unit?: boolean } = {}): string {
  const { persian = true, unit = true } = opts;
  const n = formatNumber(rialToToman(amountRial), { persian });
  return unit ? `${n} ${persian ? 'تومان' : 'Toman'}` : n;
}

/** 12 → "۱۲ توکن". */
export function formatTokens(tokens: number, opts: { persian?: boolean } = {}): string {
  const { persian = true } = opts;
  return persian ? `${formatNumber(tokens)} توکن` : `${tokens} tokens`;
}

/** 0.6 → "۶۰٪". */
export function formatPercent(ratio: number, fractionDigits = 0): string {
  return `${formatNumber(ratio * 100, { fractionDigits })}٪`;
}

/** Duration in seconds → "۱:۰۵" or "۱:۰۲:۰۵" with Persian digits. */
export function formatDuration(totalSeconds: number, opts: { persian?: boolean } = {}): string {
  const { persian = true } = opts;
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const out = h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
  return persian ? toPersianDigits(out) : out;
}

/** Bytes → "۱٫۵ مگابایت". */
export function formatBytes(bytes: number): string {
  const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${formatNumber(v, { fractionDigits: i === 0 || v >= 100 ? 0 : 1 })} ${units[i]}`;
}
