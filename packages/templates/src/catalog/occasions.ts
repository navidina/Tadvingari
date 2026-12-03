import { OCCASION_LABELS_FA, dateToJalali, type JalaliDate, type Occasion } from '@tadvingari/shared';

/** Where an occasion falls in the year. Windows are inclusive and may wrap the year end. */
export type OccasionWindow =
  | { calendar: 'jalali'; from: [month: number, day: number]; to: [month: number, day: number] }
  | { calendar: 'gregorian'; from: [month: number, day: number]; to: [month: number, day: number] }
  | { calendar: 'islamic'; from: [month: number, day: number]; to: [month: number, day: number] };

export interface OccasionInfo {
  key: Occasion;
  nameFa: string;
  /** Search synonyms (Persian spellings, colloquial names, English/Finglish aliases). */
  synonyms: string[];
  /** Campaign window: when templates for this occasion should be featured. */
  window: OccasionWindow;
  /** Higher wins when several occasions are active. */
  priority: number;
}

export const OCCASION_INFO: Record<Occasion, OccasionInfo> = {
  nowruz: {
    key: 'nowruz',
    nameFa: OCCASION_LABELS_FA.nowruz,
    synonyms: ['نوروز', 'عید نوروز', 'عید', 'سال نو', 'سال نو مبارک', 'هفت سین', 'هفتسین', 'تحویل سال', 'بهار', 'nowruz', 'norooz', 'nowrooz', 'eid', 'persian new year'],
    window: { calendar: 'jalali', from: [12, 10], to: [1, 13] },
    priority: 100,
  },
  chaharshanbe_suri: {
    key: 'chaharshanbe_suri',
    nameFa: OCCASION_LABELS_FA.chaharshanbe_suri,
    synonyms: ['چهارشنبه سوری', 'چهارشنبه‌سوری', 'آتش', 'chaharshanbe suri'],
    window: { calendar: 'jalali', from: [12, 15], to: [12, 29] },
    priority: 60,
  },
  sizdah_bedar: {
    key: 'sizdah_bedar',
    nameFa: OCCASION_LABELS_FA.sizdah_bedar,
    synonyms: ['سیزده به در', 'سیزده‌بدر', 'روز طبیعت', 'sizdah bedar', 'nature day'],
    window: { calendar: 'jalali', from: [1, 8], to: [1, 13] },
    priority: 70,
  },
  yalda: {
    key: 'yalda',
    nameFa: OCCASION_LABELS_FA.yalda,
    synonyms: ['یلدا', 'شب یلدا', 'شب چله', 'چله', 'انار', 'هندوانه', 'حافظ', 'yalda', 'shab yalda'],
    window: { calendar: 'jalali', from: [9, 1], to: [10, 2] },
    priority: 90,
  },
  black_friday: {
    key: 'black_friday',
    nameFa: OCCASION_LABELS_FA.black_friday,
    synonyms: ['بلک فرایدی', 'بلک‌فرایدی', 'بلک فرای دی', 'جمعه سیاه', 'حراج', 'black friday', 'blackfriday', 'cyber monday'],
    window: { calendar: 'gregorian', from: [11, 10], to: [12, 5] },
    priority: 85,
  },
  school_reopening: {
    key: 'school_reopening',
    nameFa: OCCASION_LABELS_FA.school_reopening,
    synonyms: ['بازگشایی مدارس', 'بازگشت به مدرسه', 'مدرسه', 'مهر', 'اول مهر', 'لوازم التحریر', 'back to school', 'school'],
    window: { calendar: 'jalali', from: [6, 5], to: [7, 10] },
    priority: 80,
  },
  ramadan: {
    key: 'ramadan',
    nameFa: OCCASION_LABELS_FA.ramadan,
    synonyms: ['رمضان', 'ماه رمضان', 'ماه مبارک', 'افطار', 'سحر', 'ramadan', 'ramazan'],
    window: { calendar: 'islamic', from: [8, 25], to: [9, 24] },
    priority: 85,
  },
  eid_fitr: {
    key: 'eid_fitr',
    nameFa: OCCASION_LABELS_FA.eid_fitr,
    synonyms: ['عید فطر', 'فطر', 'عید سعید فطر', 'eid fitr', 'eid al fitr', 'eid'],
    window: { calendar: 'islamic', from: [9, 25], to: [10, 3] },
    priority: 95,
  },
  mothers_day: {
    key: 'mothers_day',
    nameFa: OCCASION_LABELS_FA.mothers_day,
    synonyms: ['روز مادر', 'روز زن', 'مادر', 'mothers day'],
    window: { calendar: 'islamic', from: [6, 10], to: [6, 20] },
    priority: 75,
  },
  fathers_day: {
    key: 'fathers_day',
    nameFa: OCCASION_LABELS_FA.fathers_day,
    synonyms: ['روز پدر', 'روز مرد', 'پدر', 'fathers day'],
    window: { calendar: 'islamic', from: [7, 3], to: [7, 13] },
    priority: 75,
  },
  teachers_day: {
    key: 'teachers_day',
    nameFa: OCCASION_LABELS_FA.teachers_day,
    synonyms: ['روز معلم', 'معلم', 'teachers day'],
    window: { calendar: 'jalali', from: [2, 5], to: [2, 12] },
    priority: 65,
  },
  new_year: {
    key: 'new_year',
    nameFa: OCCASION_LABELS_FA.new_year,
    synonyms: ['سال نو میلادی', 'کریسمس', 'کریسمس مبارک', 'new year', 'christmas'],
    window: { calendar: 'gregorian', from: [12, 20], to: [1, 2] },
    priority: 50,
  },
};

export const PERSIAN_SEASONS = [
  { key: 'spring', nameFa: 'بهار', months: [1, 2, 3] },
  { key: 'summer', nameFa: 'تابستان', months: [4, 5, 6] },
  { key: 'autumn', nameFa: 'پاییز', months: [7, 8, 9] },
  { key: 'winter', nameFa: 'زمستان', months: [10, 11, 12] },
] as const;
export type PersianSeason = (typeof PERSIAN_SEASONS)[number]['key'];

/** Persian season of a Jalali month (1..12). */
export function seasonOfMonth(jm: number): { key: PersianSeason; nameFa: string } {
  const s = PERSIAN_SEASONS.find((x) => (x.months as readonly number[]).includes(jm)) ?? PERSIAN_SEASONS[0];
  return { key: s.key, nameFa: s.nameFa };
}

/** Month/day of an instant in a given calendar (Tehran wall clock). */
export function calendarDate(date: Date, calendar: OccasionWindow['calendar']): [month: number, day: number] | null {
  if (calendar === 'jalali') {
    const j: JalaliDate = dateToJalali(date);
    return [j.jm, j.jd];
  }
  if (calendar === 'gregorian') {
    const parts = partsIn(date, 'gregory');
    return parts;
  }
  // Lunar Hijri: Umm al-Qura is the closest ICU calendar; Iran's observed dates can differ by
  // about a day, which is irrelevant for multi-day campaign windows.
  return partsIn(date, 'islamic-umalqura') ?? partsIn(date, 'islamic-civil') ?? partsIn(date, 'islamic');
}

function partsIn(date: Date, calendar: string): [number, number] | null {
  try {
    const fmt = new Intl.DateTimeFormat(`en-US-u-ca-${calendar}-nu-latn`, { timeZone: 'Asia/Tehran', month: 'numeric', day: 'numeric' });
    const resolved = fmt.resolvedOptions().calendar;
    if (resolved !== calendar && !(calendar === 'gregory' && resolved === 'gregory')) return null;
    const parts = fmt.formatToParts(date);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    const d = Number(parts.find((p) => p.type === 'day')?.value);
    return Number.isFinite(m) && Number.isFinite(d) && m > 0 && d > 0 ? [m, d] : null;
  } catch {
    return null;
  }
}

/** Is month/day inside the (possibly year-wrapping) inclusive window? */
export function inWindow(md: [number, number], from: [number, number], to: [number, number]): boolean {
  const v = md[0] * 100 + md[1];
  const a = from[0] * 100 + from[1];
  const b = to[0] * 100 + to[1];
  return a <= b ? v >= a && v <= b : v >= a || v <= b;
}

export interface ActiveOccasion extends OccasionInfo {
  /** Days remaining until the window closes (0 on the last day); used for urgency ordering. */
  daysLeft: number;
}

/** Occasions whose campaign window contains `date`, highest priority first. */
export function activeOccasions(date: Date = new Date()): ActiveOccasion[] {
  const out: ActiveOccasion[] = [];
  for (const info of Object.values(OCCASION_INFO)) {
    const md = calendarDate(date, info.window.calendar);
    if (!md || !inWindow(md, info.window.from, info.window.to)) continue;
    // Count forward day by day until we leave the window (windows are at most ~40 days).
    let daysLeft = 0;
    for (let i = 1; i <= 60; i++) {
      const next = calendarDate(new Date(date.getTime() + i * 86_400_000), info.window.calendar);
      if (!next || !inWindow(next, info.window.from, info.window.to)) break;
      daysLeft = i;
    }
    out.push({ ...info, daysLeft });
  }
  return out.sort((a, b) => b.priority - a.priority || a.daysLeft - b.daysLeft);
}
