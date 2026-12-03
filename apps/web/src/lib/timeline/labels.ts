import { toPersianDigits, type ClipKind, type ProjectDoc, type Track, type TrackKind } from '@tadvingari/shared';

export const TRACK_KIND_LABELS_FA: Record<TrackKind, string> = {
  video: 'ویدیو',
  image: 'تصویر',
  audio: 'صدا',
  text: 'متن',
  motion: 'موشن',
};

export const CLIP_KIND_LABELS_FA: Record<ClipKind, string> = TRACK_KIND_LABELS_FA;

/** «ویدیو ۲»: kind label + 1-based ordinal among tracks of the same kind (in z-order). */
export function trackDisplayName(doc: ProjectDoc, track: Track): string {
  const sameKind = doc.tracks.filter((t) => t.kind === track.kind);
  const n = sameKind.findIndex((t) => t.id === track.id) + 1;
  return `${TRACK_KIND_LABELS_FA[track.kind]} ${toPersianDigits(n)}`;
}

/** Labels used for undo history entries. */
export const OP_LABELS_FA = {
  addTrack: 'افزودن لایه',
  removeTrack: 'حذف لایه',
  moveTrack: 'جابه‌جایی لایه',
  trackFlag: 'تغییر وضعیت لایه',
  insert: 'افزودن کلیپ',
  move: 'جابه‌جایی کلیپ',
  nudge: 'جابه‌جایی جزئی',
  trim: 'کوتاه‌کردن کلیپ',
  split: 'برش کلیپ',
  delete: 'حذف کلیپ',
  rippleDelete: 'حذف و بستن فاصله',
  duplicate: 'تکثیر کلیپ',
  speed: 'تغییر سرعت',
  transition: 'تغییر ترنزیشن',
  audio: 'تنظیم صدا',
  props: 'ویرایش ویژگی‌ها',
  timing: 'تغییر زمان‌بندی',
} as const;
export type OpLabelKey = keyof typeof OP_LABELS_FA;
