/*
 * Persian number spelling for scoring: ASR systems disagree on whether to write "۱۲۰" or
 * "صد و بیست", so both sides are converted to words before alignment.
 */

const ONES = ['صفر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const TEENS = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
const TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const HUNDREDS = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون'];

function below1000(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h > 0) parts.push(HUNDREDS[h]!);
  if (rest >= 20) {
    parts.push(TENS[Math.floor(rest / 10)]!);
    if (rest % 10 > 0) parts.push(ONES[rest % 10]!);
  } else if (rest >= 10) {
    parts.push(TEENS[rest - 10]!);
  } else if (rest > 0) {
    parts.push(ONES[rest]!);
  }
  return parts.join(' و ');
}

/** Spell a non-negative integer (given as a digit string, any length up to 10^15) in Persian. */
export function integerToPersianWords(digits: string): string {
  const clean = digits.replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(clean)) throw new Error(`not an integer: ${digits}`);
  if (clean.length > 15) {
    // Beyond trillions: spell digit by digit (phone numbers, IDs) — that is also how they are read.
    return [...clean].map((d) => ONES[Number(d)]!).join(' ');
  }
  const n = Number(clean);
  if (n === 0) return ONES[0]!;
  const groups: string[] = [];
  let rest = n;
  let scale = 0;
  while (rest > 0) {
    const chunk = rest % 1000;
    if (chunk > 0) {
      const words = below1000(chunk);
      // Persian says "هزار" (not "یک هزار") but "یک میلیون".
      if (scale === 1 && chunk === 1) groups.unshift(SCALES[1]!);
      else groups.unshift(scale === 0 ? words : `${words} ${SCALES[scale]!}`);
    }
    rest = Math.floor(rest / 1000);
    scale++;
  }
  return groups.join(' و ');
}

/**
 * Spell a number token ("12", "2.5", "09121234567") in Persian words.
 * Numbers with a leading zero and more than 3 digits (phone numbers, codes) are read digit by digit.
 */
export function numberToPersianWords(token: string): string {
  const [intPart, fracPart] = token.split('.');
  if (intPart === undefined || !/^\d+$/.test(intPart)) throw new Error(`not a number: ${token}`);
  const intWords =
    intPart.length > 3 && intPart.startsWith('0') ? [...intPart].map((d) => ONES[Number(d)]!).join(' ') : integerToPersianWords(intPart);
  if (fracPart === undefined || fracPart.length === 0) return intWords;
  return `${intWords} ممیز ${integerToPersianWords(fracPart)}`;
}
