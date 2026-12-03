import { z } from 'zod';

/** Output aspect ratios supported by the editor. */
export const ASPECTS = ['9:16', '1:1', '16:9'] as const;
export type Aspect = (typeof ASPECTS)[number];
export const aspectSchema = z.enum(ASPECTS);

/** Export qualities. 720p is free (+watermark); 1080p needs Pro or tokens. */
export const QUALITIES = ['720p', '1080p'] as const;
export type Quality = (typeof QUALITIES)[number];
export const qualitySchema = z.enum(QUALITIES);

/** Every composition renders at a fixed 30 fps. */
export const FPS = 30 as const;

export interface Size {
  width: number;
  height: number;
}

const SIZES_1080: Record<Aspect, Size> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
};

/**
 * Pixel size of the output frame for an aspect + quality.
 * 1080p: 1080x1920 / 1080x1080 / 1920x1080; 720p scales by 2/3 (720x1280, 720x720, 1280x720).
 */
export function aspectSize(aspect: Aspect, quality: Quality = '1080p'): Size {
  const base = SIZES_1080[aspect];
  if (quality === '1080p') return { ...base };
  return { width: Math.round((base.width * 2) / 3), height: Math.round((base.height * 2) / 3) };
}

/** Persian labels for UI. */
export const ASPECT_LABELS_FA: Record<Aspect, string> = {
  '9:16': 'عمودی ۹:۱۶ (ریلز و استوری)',
  '1:1': 'مربع ۱:۱ (پست)',
  '16:9': 'افقی ۱۶:۹ (یوتیوب و آپارات)',
};

export const QUALITY_LABELS_FA: Record<Quality, string> = {
  '720p': '۷۲۰p (رایگان، با واترمارک)',
  '1080p': '۱۰۸۰p (بدون واترمارک)',
};

/** Kinds of user-uploaded or generated assets. */
export const ASSET_KINDS = ['video', 'audio', 'image', 'font', 'logo'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const assetKindSchema = z.enum(ASSET_KINDS);

/**
 * Asset lifecycle: `pending` (row created, upload not finished) → `processing` (probe/thumbnail)
 * → `ready`; or `failed`. `deleted` assets are soft-deleted.
 */
export const ASSET_STATUSES = ['pending', 'processing', 'ready', 'failed', 'deleted'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const assetStatusSchema = z.enum(ASSET_STATUSES);

/** Accepted upload MIME types per asset kind. */
export const ACCEPTED_MIME_TYPES: Record<AssetKind, readonly string[]> = {
  video: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'],
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'],
  font: ['font/woff2', 'font/woff', 'font/ttf', 'font/otf', 'application/font-woff', 'application/x-font-ttf'],
  logo: ['image/png', 'image/svg+xml', 'image/webp', 'image/jpeg'],
};

export function isAcceptedMime(kind: AssetKind, mime: string): boolean {
  return ACCEPTED_MIME_TYPES[kind].includes(mime.toLowerCase());
}

/** Languages supported by STT / translation / TTS. */
export const LANGUAGES = ['fa', 'en', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];
export const languageSchema = z.enum(LANGUAGES);
export const LANGUAGE_LABELS_FA: Record<Language, string> = { fa: 'فارسی', en: 'انگلیسی', ar: 'عربی' };

/** Persian font families bundled with the product (all OFL / free licences). */
export const FONT_FAMILIES = ['Vazirmatn', 'Shabnam', 'Sahel', 'Samim'] as const;
export type BuiltinFontFamily = (typeof FONT_FAMILIES)[number];
export const DEFAULT_FONT_FAMILY: BuiltinFontFamily = 'Vazirmatn';
