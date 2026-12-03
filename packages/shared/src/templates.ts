import { z } from 'zod';
import { aspectSchema, type Aspect } from './media';

/** caption = animated caption style; motion = motion-text block; scene = full-frame occasion scene. */
export const TEMPLATE_KINDS = ['caption', 'motion', 'scene'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export const TEMPLATE_CATEGORIES = ['general', 'shop', 'education', 'occasion', 'social', 'business'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
export const TEMPLATE_CATEGORY_LABELS_FA: Record<TemplateCategory, string> = {
  general: 'عمومی',
  shop: 'فروشگاهی',
  education: 'آموزشی',
  occasion: 'مناسبتی',
  social: 'شبکه‌های اجتماعی',
  business: 'کسب‌وکار',
};

export const OCCASIONS = [
  'nowruz',
  'chaharshanbe_suri',
  'sizdah_bedar',
  'yalda',
  'black_friday',
  'school_reopening',
  'ramadan',
  'eid_fitr',
  'mothers_day',
  'fathers_day',
  'teachers_day',
  'new_year',
] as const;
export type Occasion = (typeof OCCASIONS)[number];
export const OCCASION_LABELS_FA: Record<Occasion, string> = {
  nowruz: 'نوروز',
  chaharshanbe_suri: 'چهارشنبه‌سوری',
  sizdah_bedar: 'سیزده‌به‌در',
  yalda: 'شب یلدا',
  black_friday: 'بلک‌فرایدی',
  school_reopening: 'بازگشایی مدارس',
  ramadan: 'ماه رمضان',
  eid_fitr: 'عید فطر',
  mothers_day: 'روز مادر',
  fathers_day: 'روز پدر',
  teachers_day: 'روز معلم',
  new_year: 'سال نو میلادی',
};

/** Editable template parameter definitions (rendered as a form in the editor). */
interface ParamBase {
  key: string;
  labelFa: string;
  helpFa?: string;
  required?: boolean;
}
export interface TextParamDef extends ParamBase {
  type: 'text' | 'textarea';
  default: string;
  maxLength?: number;
  placeholderFa?: string;
}
export interface NumberParamDef extends ParamBase {
  type: 'number';
  default: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}
export interface ColorParamDef extends ParamBase {
  type: 'color';
  default: string;
}
export interface BooleanParamDef extends ParamBase {
  type: 'boolean';
  default: boolean;
}
export interface SelectParamDef extends ParamBase {
  type: 'select';
  default: string;
  options: { value: string; labelFa: string }[];
}
export interface FontParamDef extends ParamBase {
  type: 'font';
  default: string;
}
/** Value is an asset id (image/logo). Empty string = none. */
export interface AssetParamDef extends ParamBase {
  type: 'image';
  default: string;
}
export type ParamDef =
  | TextParamDef
  | NumberParamDef
  | ColorParamDef
  | BooleanParamDef
  | SelectParamDef
  | FontParamDef
  | AssetParamDef;
export type ParamType = ParamDef['type'];

const paramBase = {
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
  labelFa: z.string().min(1),
  helpFa: z.string().optional(),
  required: z.boolean().optional(),
};
export const paramDefSchema: z.ZodType<ParamDef> = z.discriminatedUnion('type', [
  z.object({
    ...paramBase,
    type: z.enum(['text', 'textarea']),
    default: z.string(),
    maxLength: z.number().int().positive().optional(),
    placeholderFa: z.string().optional(),
  }),
  z.object({
    ...paramBase,
    type: z.literal('number'),
    default: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),
    unit: z.string().optional(),
  }),
  z.object({ ...paramBase, type: z.literal('color'), default: z.string() }),
  z.object({ ...paramBase, type: z.literal('boolean'), default: z.boolean() }),
  z.object({
    ...paramBase,
    type: z.literal('select'),
    default: z.string(),
    options: z.array(z.object({ value: z.string(), labelFa: z.string() })).min(1),
  }),
  z.object({ ...paramBase, type: z.literal('font'), default: z.string() }),
  z.object({ ...paramBase, type: z.literal('image'), default: z.string() }),
]);

export interface TemplateMeta {
  /** Stable id, e.g. 'caption.karaoke-pop' or 'scene.nowruz-sabzeh'. */
  id: string;
  kind: TemplateKind;
  category: TemplateCategory;
  occasion?: Occasion;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  premium: boolean;
  aspects: Aspect[];
  params: ParamDef[];
  /** seconds */
  defaultDuration: number;
  /** Optional preview image/video path served by web (public/templates/...). */
  previewUrl?: string;
}

export const templateMetaSchema: z.ZodType<TemplateMeta> = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  kind: z.enum(TEMPLATE_KINDS),
  category: z.enum(TEMPLATE_CATEGORIES),
  occasion: z.enum(OCCASIONS).optional(),
  nameFa: z.string().min(1).max(80),
  descriptionFa: z.string().max(500),
  tags: z.array(z.string().max(40)).max(30),
  premium: z.boolean(),
  aspects: z.array(aspectSchema).min(1),
  params: z.array(paramDefSchema),
  defaultDuration: z.number().positive().max(600),
  previewUrl: z.string().optional(),
});

export interface TemplateFilter {
  kind?: TemplateKind;
  category?: TemplateCategory;
  occasion?: Occasion;
  aspect?: Aspect;
  premium?: boolean;
  /** Free-text search over nameFa, descriptionFa and tags (Persian-normalized). */
  q?: string;
}

export const templateFilterSchema: z.ZodType<TemplateFilter> = z.object({
  kind: z.enum(TEMPLATE_KINDS).optional(),
  category: z.enum(TEMPLATE_CATEGORIES).optional(),
  occasion: z.enum(OCCASIONS).optional(),
  aspect: aspectSchema.optional(),
  premium: z.boolean().optional(),
  q: z.string().max(100).optional(),
});

/** Default values of a template's params. */
export function defaultParams(meta: Pick<TemplateMeta, 'params'>): Record<string, string | number | boolean> {
  return Object.fromEntries(meta.params.map((p) => [p.key, p.default]));
}
