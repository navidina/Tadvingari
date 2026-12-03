import { JALALI_MONTHS_FA, dateToJalali, type Aspect, type JalaliDate, type TemplateKind } from '@tadvingari/shared';
import type { TemplateDef } from '../types';
import { activeOccasions, seasonOfMonth, type ActiveOccasion, type PersianSeason } from './occasions';
import { builtInTemplates } from './source';

/**
 * Evergreen picks per Persian season: tags that suit the season's typical content (autumn is
 * back-to-school and shopping season, winter is year-end sales, spring is Nowruz/new collections,
 * summer is travel/sales). Used to order the non-occasion templates.
 */
const SEASON_TAGS: Record<PersianSeason, string[]> = {
  spring: ['بهار', 'محصول جدید', 'کالکشن', 'جدید', 'تبریک'],
  summer: ['تخفیف', 'حراج', 'کد تخفیف', 'تابستان', 'آموزشی'],
  autumn: ['آموزشی', 'درس', 'کالکشن', 'محصول جدید', 'پاییز'],
  winter: ['حراج', 'تخفیف', 'کاهش قیمت', 'زمستان', 'کد تخفیف'],
};

export interface FeaturedSection {
  key: string;
  titleFa: string;
  templates: TemplateDef[];
}

export interface FeaturedCatalog {
  jalali: JalaliDate;
  monthNameFa: string;
  season: { key: PersianSeason; nameFa: string };
  occasions: ActiveOccasion[];
  sections: FeaturedSection[];
}

export interface FeaturedOptions {
  templates?: readonly TemplateDef[];
  kind?: TemplateKind;
  aspect?: Aspect;
  /** Max templates per section (default 8). */
  perSection?: number;
}

function seasonScore(def: TemplateDef, season: PersianSeason): number {
  const tags = SEASON_TAGS[season];
  return def.meta.tags.reduce((s, t) => s + (tags.includes(t) ? 1 : 0), 0);
}

/**
 * Featured shelves for a date: one shelf per active occasion (campaign windows on the Jalali,
 * Gregorian or lunar calendar), then the season's picks, then free picks. Defaults to scenes.
 */
export function featuredCatalog(date: Date = new Date(), opts: FeaturedOptions = {}): FeaturedCatalog {
  const jalali = dateToJalali(date);
  const season = seasonOfMonth(jalali.jm);
  const kind = opts.kind ?? 'scene';
  const per = opts.perSection ?? 8;
  const pool = (opts.templates ?? builtInTemplates()).filter((d) => d.meta.kind === kind && (!opts.aspect || d.meta.aspects.includes(opts.aspect)));
  const occasions = activeOccasions(date);
  const sections: FeaturedSection[] = [];
  const used = new Set<string>();

  for (const occ of occasions) {
    const defs = pool.filter((d) => d.meta.occasion === occ.key);
    if (!defs.length) continue;
    // Free templates first so the first impression is usable on every plan.
    defs.sort((a, b) => Number(a.meta.premium) - Number(b.meta.premium));
    sections.push({ key: `occasion:${occ.key}`, titleFa: `ویژهٔ ${occ.nameFa}`, templates: defs.slice(0, per) });
    defs.forEach((d) => used.add(d.meta.id));
  }

  const evergreen = pool
    .filter((d) => !d.meta.occasion && !used.has(d.meta.id))
    .map((d, i) => ({ d, i, s: seasonScore(d, season.key) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.d);
  if (evergreen.length) {
    sections.push({ key: `season:${season.key}`, titleFa: `پیشنهاد ${season.nameFa}`, templates: evergreen.slice(0, per) });
  }
  const free = pool.filter((d) => !d.meta.premium && !d.meta.occasion);
  if (free.length) sections.push({ key: 'free', titleFa: 'رایگان و پرکاربرد', templates: free.slice(0, per) });

  return { jalali, monthNameFa: JALALI_MONTHS_FA[jalali.jm - 1] ?? '', season, occasions, sections };
}

/** Flat featured list for a date (occasion picks first, then seasonal evergreen), de-duplicated. */
export function featuredTemplates(date: Date = new Date(), opts: FeaturedOptions & { limit?: number } = {}): TemplateDef[] {
  const seen = new Set<string>();
  const out: TemplateDef[] = [];
  for (const s of featuredCatalog(date, opts).sections) {
    for (const d of s.templates) {
      if (seen.has(d.meta.id)) continue;
      seen.add(d.meta.id);
      out.push(d);
    }
  }
  return out.slice(0, opts.limit ?? 12);
}
