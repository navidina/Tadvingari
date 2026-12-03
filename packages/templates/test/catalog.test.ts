import { describe, expect, it } from 'vitest';
import { OCCASIONS, TEMPLATE_CATEGORIES, jalaliToDate, projectDocSchema, type MotionClip } from '@tadvingari/shared';
import {
  ALL_TEMPLATES,
  CATALOG_CATEGORIES,
  COLLECTIONS,
  OCCASION_INFO,
  activeOccasions,
  catalogCategories,
  compact,
  createQuickVideoDoc,
  featuredCatalog,
  featuredTemplates,
  inCollection,
  inWindow,
  normalizeForSearch,
  searchTemplateHits,
  searchTemplates,
  seasonOfMonth,
  stem,
  templateAssetParams,
  tokenize,
  type TemplateDef,
} from '../src/index';

const ids = (defs: TemplateDef[]) => defs.map((d) => d.meta.id);
const top = (q: string, n = 3, f = {}) => ids(searchTemplates(q, f)).slice(0, n);

describe('search normalization', () => {
  it('folds Arabic yeh/kaf, alef variants, half-spaces and digits', () => {
    expect(normalizeForSearch('يلدا')).toBe('یلدا');
    expect(normalizeForSearch('كد تخفيف')).toBe('کد تخفیف');
    expect(normalizeForSearch('آموزش')).toBe(normalizeForSearch('اموزش'));
    expect(normalizeForSearch('هفت‌سین')).toBe('هفت سین');
    expect(compact(normalizeForSearch('هفت‌سین'))).toBe(compact(normalizeForSearch('هفتسین')));
    expect(normalizeForSearch('۲۰٪ OFF!')).toBe('20 off');
    expect(tokenize('  «نوروز»،  مبارک ')).toEqual(['نوروز', 'مبارک']);
  });

  it('strips common Persian suffixes', () => {
    expect(stem('محصولات')).toBe('محصول');
    expect(stem('کتابها')).toBe('کتاب');
    expect(stem('هدیه‌ها'.replace('‌', ''))).toBe('هدیه');
    expect(stem('ارزانترین')).toBe('ارزان');
    expect(stem('products')).toBe('product');
    expect(stem('دی')).toBe('دی');
  });
});

describe('searchTemplates', () => {
  it('finds occasions by Persian name, colloquial synonyms and English aliases', () => {
    for (const q of ['یلدا', 'يلدا', 'شب چله', 'yalda', 'انار']) expect(top(q, 2).every((id) => id.includes('yalda')), q).toBe(true);
    for (const q of ['نوروز', 'هفت سین', 'هفت‌سین', 'هفتسین', 'norooz', 'سال نو']) expect(top(q, 1)[0], q).toMatch(/nowruz/);
    expect(top('black friday', 2).every((id) => id.includes('black-friday'))).toBe(true);
    expect(top('بلک فرایدی', 2).every((id) => id.includes('black-friday'))).toBe(true);
    expect(top('جمعه سیاه', 2).every((id) => id.includes('black-friday'))).toBe(true);
    expect(top('رمضان', 1)).toEqual(['scene.ramadan-greeting']);
    expect(top('عید فطر', 1)).toEqual(['scene.eid-fitr-greeting']);
    expect(top('back to school', 2).every((id) => id.includes('school'))).toBe(true);
  });

  it('matches tags, names and descriptions with stemming and Arabic letters', () => {
    expect(top('كد تخفيف', 1)).toEqual(['scene.shop-discount-code']);
    expect(top('کوپن', 1)).toEqual(['scene.shop-discount-code']);
    expect(top('کوییز', 1)).toEqual(['scene.edu-quiz']);
    expect(top('quiz', 1)).toEqual(['scene.edu-quiz']);
    expect(top('آنباکس', 1)).toEqual(['scene.shop-unboxing-intro']);
    expect(top('نقل قول', 2)).toContain('scene.general-quote');
    expect(top('نقل قول', 1, { kind: 'scene' })).toEqual(['scene.general-quote']);
    expect(searchTemplates('محصولات').length).toBeGreaterThan(3);
    expect(top('مراحل', 1)).toEqual(['scene.edu-step-list']);
  });

  it('requires every term (AND) and ranks name/tag hits above description hits', () => {
    expect(top('مدرسه تخفیف', 1)).toEqual(['scene.school-back-to-school']);
    const hits = searchTemplateHits('یلدا تخفیف');
    expect(hits[0]?.def.meta.id).toBe('scene.yalda-sale');
    expect(hits.every((h) => h.matched.length === 2)).toBe(true);
    const sorted = [...hits].sort((a, b) => b.score - a.score);
    expect(hits.map((h) => h.score)).toEqual(sorted.map((h) => h.score));
  });

  it('falls back to OR when no template matches every term, and returns nothing for gibberish', () => {
    const hits = searchTemplateHits('یلدا ژژژژ');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.def.meta.occasion).toBe('yalda');
    expect(searchTemplates('qqqzzz')).toEqual([]);
  });

  it('applies filters and returns everything for an empty query', () => {
    expect(searchTemplates('', { kind: 'scene' }).length).toBe(ALL_TEMPLATES.filter((d) => d.meta.kind === 'scene').length);
    expect(searchTemplates('تخفیف', { kind: 'scene' }).every((d) => d.meta.kind === 'scene')).toBe(true);
    expect(searchTemplates('', { occasion: 'nowruz' }).length).toBeGreaterThanOrEqual(5);
    expect(searchTemplates('', { category: 'education', kind: 'scene' }).length).toBeGreaterThanOrEqual(4);
    expect(searchTemplates('', { premium: true }).every((d) => d.meta.premium)).toBe(true);
    expect(searchTemplates('', { aspect: '16:9' }).every((d) => d.meta.aspects.includes('16:9'))).toBe(true);
    expect(searchTemplates('', { tags: ['كد تخفيف'] }).map((d) => d.meta.id)).toContain('scene.shop-discount-code');
    expect(searchTemplates('', { collection: 'sale', kind: 'scene' }).length).toBeGreaterThanOrEqual(5);
    expect(searchTemplates('', {}, { limit: 3 })).toHaveLength(3);
  });

  it('searches a custom template source (e.g. marketplace templates)', () => {
    const custom: TemplateDef = {
      meta: { id: 'market.x', kind: 'motion', category: 'shop', nameFa: 'برچسب قيمت طلايي', descriptionFa: '', tags: ['طلا'], premium: true, aspects: ['1:1'], params: [], defaultDuration: 3 },
      render: () => ({ html: '', css: '', script: '' }),
    };
    expect(ids(searchTemplates('قیمت طلایی', {}, { templates: [custom] }))).toEqual(['market.x']);
  });
});

describe('categories and occasions', () => {
  it('names every category and occasion in Persian', () => {
    for (const c of TEMPLATE_CATEGORIES) expect(CATALOG_CATEGORIES[c].nameFa).toMatch(/[؀-ۿ]/);
    for (const o of OCCASIONS) {
      expect(OCCASION_INFO[o].nameFa).toMatch(/[؀-ۿ]/);
      expect(OCCASION_INFO[o].synonyms.length).toBeGreaterThan(1);
    }
    for (const c of Object.values(COLLECTIONS)) expect(c.nameFa).toMatch(/[؀-ۿ]/);
  });

  it('counts templates per category', () => {
    const cats = catalogCategories(ALL_TEMPLATES, { kind: 'scene' });
    const by = Object.fromEntries(cats.map((c) => [c.key, c.count]));
    expect(by.occasion).toBeGreaterThanOrEqual(13);
    expect(by.shop).toBeGreaterThanOrEqual(4);
    expect(by.education).toBeGreaterThanOrEqual(4);
    expect(cats.every((c) => c.count > 0)).toBe(true);
    expect(catalogCategories([], { includeEmpty: true })).toHaveLength(TEMPLATE_CATEGORIES.length);
  });

  it('assigns collections by tags', () => {
    const discount = ALL_TEMPLATES.find((d) => d.meta.id === 'scene.shop-discount-code')!;
    expect(inCollection(discount, 'sale')).toBe(true);
    expect(inCollection(discount, 'learning')).toBe(false);
  });

  it('evaluates wrapping windows and Persian seasons', () => {
    expect(inWindow([12, 20], [12, 10], [1, 13])).toBe(true);
    expect(inWindow([1, 5], [12, 10], [1, 13])).toBe(true);
    expect(inWindow([2, 1], [12, 10], [1, 13])).toBe(false);
    expect(seasonOfMonth(1).nameFa).toBe('بهار');
    expect(seasonOfMonth(9).nameFa).toBe('پاییز');
    expect(seasonOfMonth(10).nameFa).toBe('زمستان');
  });

  it('detects active occasions on Jalali, Gregorian and lunar calendars', () => {
    const keys = (d: Date) => activeOccasions(d).map((o) => o.key);
    expect(keys(jalaliToDate(1404, 12, 25, 12))).toContain('nowruz');
    expect(keys(jalaliToDate(1405, 1, 10, 12))).toEqual(expect.arrayContaining(['nowruz', 'sizdah_bedar']));
    expect(keys(jalaliToDate(1405, 9, 25, 12))).toContain('yalda');
    expect(keys(jalaliToDate(1405, 6, 25, 12))).toContain('school_reopening');
    expect(keys(new Date('2026-11-27T10:00:00Z'))).toContain('black_friday');
    expect(keys(new Date('2026-06-15T10:00:00Z'))).toEqual([]);
    // Ramadan 1447 ≈ 18 Feb – 19 Mar 2026; Eid al-Fitr ≈ 20 Mar 2026.
    expect(keys(new Date('2026-03-01T10:00:00Z'))).toContain('ramadan');
    expect(keys(new Date('2026-03-19T10:00:00Z'))).toContain('eid_fitr');
    const yalda = activeOccasions(jalaliToDate(1405, 9, 28, 12)).find((o) => o.key === 'yalda')!;
    expect(yalda.daysLeft).toBe(4); // window closes on 2 Dey
  });
});

describe('featured shelves', () => {
  it('features Yalda and Black Friday in early Azar, then the autumn picks', () => {
    const f = featuredCatalog(new Date('2026-12-03T10:00:00Z'));
    expect(f.jalali).toEqual({ jy: 1405, jm: 9, jd: 12 });
    expect(f.monthNameFa).toBe('آذر');
    expect(f.season.nameFa).toBe('پاییز');
    expect(f.sections.map((s) => s.key).slice(0, 3)).toEqual(['occasion:yalda', 'occasion:black_friday', 'season:autumn']);
    expect(f.sections[0]!.titleFa).toContain('یلدا');
    expect(f.sections[0]!.templates.every((d) => d.meta.occasion === 'yalda')).toBe(true);
    const season = f.sections.find((s) => s.key === 'season:autumn')!;
    expect(season.templates.every((d) => !d.meta.occasion)).toBe(true);
  });

  it('features Nowruz before the new year and school templates in Shahrivar', () => {
    expect(featuredTemplates(jalaliToDate(1404, 12, 20, 12), { limit: 5 }).every((d) => d.meta.occasion === 'nowruz')).toBe(true);
    expect(featuredTemplates(jalaliToDate(1405, 6, 28, 12))[0]?.meta.occasion).toBe('school_reopening');
    const summer = featuredCatalog(new Date('2026-07-10T10:00:00Z'));
    expect(summer.occasions).toEqual([]);
    expect(summer.sections[0]?.key).toBe('season:summer');
  });

  it('returns unique templates honouring kind, aspect and limit', () => {
    const list = featuredTemplates(new Date('2026-12-03T10:00:00Z'), { limit: 10, aspect: '1:1' });
    expect(list).toHaveLength(10);
    expect(new Set(ids(list)).size).toBe(10);
    expect(list.every((d) => d.meta.kind === 'scene' && d.meta.aspects.includes('1:1'))).toBe(true);
    expect(featuredTemplates(new Date('2026-12-03T10:00:00Z'), { kind: 'caption' }).every((d) => d.meta.kind === 'caption')).toBe(true);
  });
});

describe('quick video', () => {
  it('builds a valid single-clip project from a scene template', () => {
    const doc = createQuickVideoDoc('scene.yalda-sale', { aspect: '1:1', params: { title: 'حراج یلدایی', bogus: 1 } });
    expect(projectDocSchema.safeParse(doc).success).toBe(true);
    expect(doc.aspect).toBe('1:1');
    expect(doc.tracks).toHaveLength(1);
    const clip = doc.tracks[0]!.clips[0] as MotionClip;
    expect(clip.kind).toBe('motion');
    expect(clip.templateId).toBe('scene.yalda-sale');
    expect(clip.start).toBe(0);
    expect(clip.duration).toBe(doc.duration);
    expect(clip.params.title).toBe('حراج یلدایی');
    expect('bogus' in clip.params).toBe(false);
    expect(clip.params.bg).toBeDefined();
  });

  it('defaults duration and aspect and rejects unknown templates', () => {
    const doc = createQuickVideoDoc('scene.general-intro', { duration: 999 });
    expect(doc.aspect).toBe('9:16');
    expect(doc.duration).toBe(60);
    expect(createQuickVideoDoc('scene.general-intro').duration).toBe(4);
    expect(() => createQuickVideoDoc('scene.nope')).toThrow(/unknown template/);
  });

  it('lists asset params', () => {
    const showcase = ALL_TEMPLATES.find((d) => d.meta.id === 'scene.shop-product-showcase')!;
    expect(templateAssetParams(showcase)).toContain('productImage');
    const intro = ALL_TEMPLATES.find((d) => d.meta.id === 'scene.general-intro')!;
    expect(templateAssetParams(intro)).toEqual(['logo']);
  });
});
