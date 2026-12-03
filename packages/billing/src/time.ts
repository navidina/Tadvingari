import { jalaliMonthLength, jalaliToDate, tehranWallClock } from '@tadvingari/shared';

/**
 * Add whole Jalali months to an instant, keeping the Tehran wall-clock time. The day is clamped to
 * the target month's length (31 Shahrivar + 1 month → 30 Mehr).
 */
export function addJalaliMonths(date: Date, months: number): Date {
  if (!Number.isInteger(months)) throw new RangeError('months must be an integer');
  const w = tehranWallClock(date);
  const total = w.jy * 12 + (w.jm - 1) + months;
  const jy = Math.floor(total / 12);
  const jm = total - jy * 12 + 1;
  const jd = Math.min(w.jd, jalaliMonthLength(jy, jm));
  return new Date(jalaliToDate(jy, jm, jd, w.hour, w.minute, w.second).getTime() + date.getUTCMilliseconds());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Months covered by one billing period. */
export function periodMonths(period: 'monthly' | 'yearly'): number {
  return period === 'yearly' ? 12 : 1;
}
