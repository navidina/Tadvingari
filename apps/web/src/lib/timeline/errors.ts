import type { ProjectDoc } from '@tadvingari/shared';

export const TIMELINE_ERROR_CODES = [
  'NOT_FOUND',
  'TRACK_LOCKED',
  'INCOMPATIBLE_TRACK',
  'OVERLAP',
  'TOO_SHORT',
  'MEDIA_BOUNDS',
  'OUT_OF_RANGE',
  'TRACK_LIMIT',
  'CLIP_LIMIT',
  'NOT_SPLITTABLE',
  'UNSUPPORTED',
  'NOTHING_TO_DO',
] as const;
export type TimelineErrorCode = (typeof TIMELINE_ERROR_CODES)[number];

export const TIMELINE_ERROR_MESSAGES_FA: Record<TimelineErrorCode, string> = {
  NOT_FOUND: 'کلیپ یا لایهٔ موردنظر پیدا نشد.',
  TRACK_LOCKED: 'این لایه قفل است؛ ابتدا قفل آن را باز کنید.',
  INCOMPATIBLE_TRACK: 'این نوع کلیپ در این لایه قرار نمی‌گیرد.',
  OVERLAP: 'این کلیپ با کلیپ دیگری هم‌پوشانی دارد.',
  TOO_SHORT: 'کلیپ از حداقل طول مجاز کوتاه‌تر می‌شود.',
  MEDIA_BOUNDS: 'از طول فایل اصلی بیشتر نمی‌شود.',
  OUT_OF_RANGE: 'مقدار واردشده خارج از محدودهٔ مجاز است.',
  TRACK_LIMIT: 'به حداکثر تعداد لایه‌ها رسیده‌اید.',
  CLIP_LIMIT: 'به حداکثر تعداد کلیپ‌های این لایه رسیده‌اید.',
  NOT_SPLITTABLE: 'نشانگر زمان روی کلیپی نیست که بتوان آن را برش داد.',
  UNSUPPORTED: 'این عملیات برای این نوع کلیپ پشتیبانی نمی‌شود.',
  NOTHING_TO_DO: 'تغییری برای اعمال وجود ندارد.',
};

export interface TimelineError {
  code: TimelineErrorCode;
  messageFa: string;
}

export interface TimelineSuccess {
  ok: true;
  doc: ProjectDoc;
  /** Ids of clips created by the operation (split, duplicate, insert). */
  created: string[];
  /** Suggested selection after the operation. */
  selection?: string[];
}

export interface TimelineFailure {
  ok: false;
  error: TimelineError;
}

export type TimelineResult = TimelineSuccess | TimelineFailure;

export function fail(code: TimelineErrorCode): TimelineFailure {
  return { ok: false, error: { code, messageFa: TIMELINE_ERROR_MESSAGES_FA[code] } };
}

export function success(doc: ProjectDoc, extra: { created?: string[]; selection?: string[] } = {}): TimelineSuccess {
  const result: TimelineSuccess = { ok: true, doc, created: extra.created ?? [] };
  if (extra.selection) result.selection = extra.selection;
  return result;
}

/** Thrown by `unwrap` (tests, scripted callers). */
export class TimelineOpError extends Error {
  readonly code: TimelineErrorCode;
  readonly messageFa: string;
  constructor(error: TimelineError) {
    super(`${error.code}: ${error.messageFa}`);
    this.name = 'TimelineOpError';
    this.code = error.code;
    this.messageFa = error.messageFa;
  }
}

/** Returns the document of a successful result or throws `TimelineOpError`. */
export function unwrap(result: TimelineResult): ProjectDoc {
  if (!result.ok) throw new TimelineOpError(result.error);
  return result.doc;
}
