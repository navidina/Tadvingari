import { TEMPLATE_CATEGORIES, TEMPLATE_CATEGORY_LABELS_FA, type TemplateCategory, type TemplateKind } from '@tadvingari/shared';
import type { TemplateDef } from '../types';
import { normalizeForSearch } from './normalize';

export interface CatalogCategory {
  key: TemplateCategory;
  nameFa: string;
  descriptionFa: string;
  /** Search aliases for the category itself. */
  synonyms: string[];
}

export const CATALOG_CATEGORIES: Record<TemplateCategory, CatalogCategory> = {
  general: {
    key: 'general',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.general,
    descriptionFa: 'اینترو، اوترو، نقل‌قول و اطلاعیه برای هر نوع پیج.',
    synonyms: ['عمومی', 'همه', 'general'],
  },
  shop: {
    key: 'shop',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.shop,
    descriptionFa: 'معرفی محصول، تخفیف و حراج برای فروشگاه‌های اینستاگرامی و آنلاین.',
    synonyms: ['فروشگاه', 'فروشگاهی', 'فروش', 'محصول', 'کالا', 'shop', 'store', 'product'],
  },
  education: {
    key: 'education',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.education,
    descriptionFa: 'عنوان درس، نکته، مراحل و کوییز برای مدرس‌ها و پیج‌های آموزشی.',
    synonyms: ['آموزشی', 'آموزش', 'درس', 'کلاس', 'دوره', 'education', 'tutorial', 'course'],
  },
  occasion: {
    key: 'occasion',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.occasion,
    descriptionFa: 'نوروز، یلدا، رمضان و سایر مناسبت‌های سال.',
    synonyms: ['مناسبتی', 'مناسبت', 'تبریک', 'جشن', 'occasion', 'holiday'],
  },
  social: {
    key: 'social',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.social,
    descriptionFa: 'زیرنویس و متن‌های متحرک برای ریلز و استوری.',
    synonyms: ['شبکه اجتماعی', 'اینستاگرام', 'ریلز', 'استوری', 'social', 'instagram', 'reels'],
  },
  business: {
    key: 'business',
    nameFa: TEMPLATE_CATEGORY_LABELS_FA.business,
    descriptionFa: 'قالب‌های رسمی برای شرکت‌ها و برندها.',
    synonyms: ['کسب و کار', 'کسب‌وکار', 'شرکت', 'برند', 'business', 'brand'],
  },
};

/** Cross-category collections shown as shelves in the template browser. */
export const COLLECTIONS = {
  sale: { nameFa: 'حراج و تخفیف', tags: ['تخفیف', 'حراج', 'کد تخفیف', 'کاهش قیمت', 'فروش ویژه'] },
  greeting: { nameFa: 'تبریک', tags: ['تبریک', 'تبریک سازمانی', 'شادباش'] },
  product: { nameFa: 'معرفی محصول', tags: ['محصول', 'معرفی محصول', 'محصول جدید', 'آنباکسینگ'] },
  'intro-outro': { nameFa: 'شروع و پایان ویدیو', tags: ['اینترو', 'اوترو', 'شروع', 'پایان'] },
  learning: { nameFa: 'آموزش و محتوا', tags: ['آموزشی', 'نکته', 'کوییز', 'مراحل'] },
} as const satisfies Record<string, { nameFa: string; tags: string[] }>;
export type CollectionKey = keyof typeof COLLECTIONS;

/** Does a template belong to a collection (by its tags)? */
export function inCollection(def: TemplateDef, key: CollectionKey): boolean {
  const tags = new Set(def.meta.tags.map(normalizeForSearch));
  return COLLECTIONS[key].tags.some((t) => tags.has(normalizeForSearch(t)));
}

export interface CategorySummary extends CatalogCategory {
  count: number;
  /** Count per template kind inside the category. */
  byKind: Partial<Record<TemplateKind, number>>;
}

/** Categories with template counts (empty categories are omitted unless `includeEmpty`). */
export function catalogCategories(templates: readonly TemplateDef[], opts: { kind?: TemplateKind; includeEmpty?: boolean } = {}): CategorySummary[] {
  return TEMPLATE_CATEGORIES.map((key) => {
    const defs = templates.filter((d) => d.meta.category === key && (!opts.kind || d.meta.kind === opts.kind));
    const byKind: Partial<Record<TemplateKind, number>> = {};
    for (const d of defs) byKind[d.meta.kind] = (byKind[d.meta.kind] ?? 0) + 1;
    return { ...CATALOG_CATEGORIES[key], count: defs.length, byKind };
  }).filter((c) => opts.includeEmpty || c.count > 0);
}
