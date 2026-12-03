import { toPersianDigits } from './persian';

/*
 * Jalali (Solar Hijri / Shamsi) calendar. Conversion uses the Borkowski/jalaali-js arithmetic
 * (valid for Jalali years -61..3177). Wall-clock values are interpreted in Asia/Tehran, which
 * has been a fixed UTC+03:30 since DST was abolished in 1401 (2022).
 */

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}
export interface GregorianDate {
  gy: number;
  gm: number;
  gd: number;
}

export const JALALI_MONTHS_FA = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

/** Index 0 = Saturday (شنبه), the first day of the Iranian week. */
export const JALALI_WEEKDAYS_FA = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'] as const;

export const TEHRAN_TIME_ZONE = 'Asia/Tehran';
/** Tehran offset in minutes (fixed since 2022). */
export const TEHRAN_UTC_OFFSET_MINUTES = 210;

const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}
function mod(a: number, b: number): number {
  return a - Math.trunc(a / b) * b;
}

interface JalCal {
  leap: number;
  gy: number;
  march: number;
}

function jalCal(jy: number): JalCal {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0]!;
  if (jy < jp || jy >= BREAKS[bl - 1]!) throw new RangeError(`Invalid Jalali year ${jy}`);
  let jump = 0;
  for (let i = 1; i < bl; i += 1) {
    const jm = BREAKS[i]!;
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): GregorianDate {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): JalaliDate {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

/** Gregorian (1-based month) → Jalali. */
export function toJalali(gy: number, gm: number, gd: number): JalaliDate {
  return d2j(g2d(gy, gm, gd));
}

/** Jalali → Gregorian (1-based month). */
export function toGregorian(jy: number, jm: number, jd: number): GregorianDate {
  return d2g(j2d(jy, jm, jd));
}

export function isLeapJalaliYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaliYear(jy) ? 30 : 29;
}

export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  return (
    Number.isInteger(jy) &&
    Number.isInteger(jm) &&
    Number.isInteger(jd) &&
    jy >= -61 &&
    jy <= 3177 &&
    jm >= 1 &&
    jm <= 12 &&
    jd >= 1 &&
    jd <= jalaliMonthLength(jy, jm)
  );
}

export interface TehranWallClock extends JalaliDate {
  hour: number;
  minute: number;
  second: number;
  /** 0 = Saturday … 6 = Friday */
  weekday: number;
  gregorian: GregorianDate;
}

let tehranFormatter: Intl.DateTimeFormat | null = null;

/** Wall-clock parts of an instant in Asia/Tehran, with its Jalali date. */
export function tehranWallClock(date: Date): TehranWallClock {
  let gy: number, gm: number, gd: number, hour: number, minute: number, second: number;
  try {
    tehranFormatter ??= new Intl.DateTimeFormat('en-US', {
      timeZone: TEHRAN_TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    const parts = Object.fromEntries(tehranFormatter.formatToParts(date).map((p) => [p.type, p.value]));
    gy = Number(parts.year);
    gm = Number(parts.month);
    gd = Number(parts.day);
    hour = Number(parts.hour) % 24;
    minute = Number(parts.minute);
    second = Number(parts.second);
  } catch {
    // Runtime without tz data: fall back to the fixed offset.
    const shifted = new Date(date.getTime() + TEHRAN_UTC_OFFSET_MINUTES * 60_000);
    gy = shifted.getUTCFullYear();
    gm = shifted.getUTCMonth() + 1;
    gd = shifted.getUTCDate();
    hour = shifted.getUTCHours();
    minute = shifted.getUTCMinutes();
    second = shifted.getUTCSeconds();
  }
  const j = toJalali(gy, gm, gd);
  // JS getUTCDay: 0 = Sunday. Iranian week starts Saturday → (day + 1) % 7.
  const weekday = (new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay() + 1) % 7;
  return { ...j, hour, minute, second, weekday, gregorian: { gy, gm, gd } };
}

/** Jalali date of an instant in Tehran. */
export function dateToJalali(date: Date): JalaliDate {
  const { jy, jm, jd } = tehranWallClock(date);
  return { jy, jm, jd };
}

/** Instant for a Jalali wall-clock time in Tehran (fixed +03:30). */
export function jalaliToDate(jy: number, jm: number, jd: number, hour = 0, minute = 0, second = 0): Date {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return new Date(Date.UTC(gy, gm - 1, gd, hour, minute, second) - TEHRAN_UTC_OFFSET_MINUTES * 60_000);
}

/** First instant of the Jalali month containing `date` (Tehran time). */
export function startOfJalaliMonth(date: Date): Date {
  const { jy, jm } = dateToJalali(date);
  return jalaliToDate(jy, jm, 1);
}

/** First instant of the next Jalali month (exclusive end of the current month). */
export function endOfJalaliMonth(date: Date): Date {
  const { jy, jm } = dateToJalali(date);
  return jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1);
}

/** "1405-10" style key of the Jalali month containing `date` (for monthly quotas). */
export function jalaliMonthKey(date: Date): string {
  const { jy, jm } = dateToJalali(date);
  return `${jy}-${String(jm).padStart(2, '0')}`;
}

export interface FormatJalaliOptions {
  /** Use Persian digits (default true). */
  persianDigits?: boolean;
}

/**
 * Format an instant as a Jalali date in Tehran time.
 * Tokens: YYYY, YY, MMMM (month name), MM, M, DD, D, dddd (weekday name), HH, H, mm, ss.
 * Text inside [brackets] is emitted literally.
 */
export function formatJalali(date: Date, pattern = 'YYYY/MM/DD', options: FormatJalaliOptions = {}): string {
  const { persianDigits = true } = options;
  const w = tehranWallClock(date);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const tokens: Record<string, string> = {
    YYYY: String(w.jy),
    YY: pad(w.jy % 100),
    MMMM: JALALI_MONTHS_FA[w.jm - 1]!,
    MM: pad(w.jm),
    M: String(w.jm),
    DD: pad(w.jd),
    D: String(w.jd),
    dddd: JALALI_WEEKDAYS_FA[w.weekday]!,
    HH: pad(w.hour),
    H: String(w.hour),
    mm: pad(w.minute),
    ss: pad(w.second),
  };
  const out = pattern.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MM|M|DD|D|dddd|HH|H|mm|ss/g, (match, literal?: string) =>
    literal !== undefined ? literal : tokens[match]!,
  );
  return persianDigits ? toPersianDigits(out) : out;
}

/** "۱۲ دی ۱۴۰۵" */
export function formatJalaliLong(date: Date): string {
  return formatJalali(date, 'D MMMM YYYY');
}

/** Parse "1405/10/12" or "۱۴۰۵-۱۰-۱۲" into a Jalali date (null if invalid). */
export function parseJalali(input: string): JalaliDate | null {
  const ascii = input.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const m = /^\s*(\d{3,4})[/\-.](\d{1,2})[/\-.](\d{1,2})\s*$/.exec(ascii);
  if (!m) return null;
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  const jd = Number(m[3]);
  return isValidJalaliDate(jy, jm, jd) ? { jy, jm, jd } : null;
}

/** Relative time in Persian: "۵ دقیقه پیش", "۲ روز پیش", "لحظاتی پیش". */
export function formatRelativeFa(date: Date, now: Date = new Date()): string {
  const diffSec = Math.round((now.getTime() - date.getTime()) / 1000);
  const future = diffSec < 0;
  const s = Math.abs(diffSec);
  const suffix = future ? 'بعد' : 'پیش';
  if (s < 45) return future ? 'لحظاتی بعد' : 'لحظاتی پیش';
  const units: [number, string][] = [
    [60, 'دقیقه'],
    [3600, 'ساعت'],
    [86400, 'روز'],
    [86400 * 7, 'هفته'],
    [86400 * 30, 'ماه'],
    [86400 * 365, 'سال'],
  ];
  let chosen = units[0]!;
  for (const u of units) if (s >= u[0]) chosen = u;
  const n = Math.max(1, Math.round(s / chosen[0]));
  return `${toPersianDigits(n)} ${chosen[1]} ${suffix}`;
}
