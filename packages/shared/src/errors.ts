import { z } from 'zod';

/*
 * Error codes shared by api, worker and web. API errors are serialized as
 * `{ error: { code, message, messageFa, details? } }`.
 */

interface ErrorDef {
  status: number;
  message: string;
  messageFa: string;
}

export const ERRORS = {
  VALIDATION_ERROR: { status: 400, message: 'Invalid request', messageFa: 'اطلاعات ارسال‌شده معتبر نیست.' },
  BAD_REQUEST: { status: 400, message: 'Bad request', messageFa: 'درخواست نامعتبر است.' },
  UNAUTHORIZED: { status: 401, message: 'Authentication required', messageFa: 'لطفاً وارد حساب کاربری خود شوید.' },
  TOKEN_EXPIRED: { status: 401, message: 'Access token expired', messageFa: 'نشست شما منقضی شده است؛ دوباره وارد شوید.' },
  TOKEN_INVALID: { status: 401, message: 'Invalid token', messageFa: 'توکن دسترسی معتبر نیست.' },
  API_KEY_INVALID: { status: 401, message: 'Invalid API key', messageFa: 'کلید API معتبر نیست.' },
  FORBIDDEN: { status: 403, message: 'Forbidden', messageFa: 'شما به این بخش دسترسی ندارید.' },
  PLAN_REQUIRED: { status: 403, message: 'This feature requires a higher plan', messageFa: 'این قابلیت در پلن فعلی شما در دسترس نیست.' },
  NOT_FOUND: { status: 404, message: 'Not found', messageFa: 'موردی پیدا نشد.' },
  CONFLICT: { status: 409, message: 'Conflict', messageFa: 'این عملیات با وضعیت فعلی سازگار نیست.' },
  ALREADY_EXISTS: { status: 409, message: 'Already exists', messageFa: 'این مورد قبلاً ثبت شده است.' },
  VERSION_CONFLICT: { status: 409, message: 'Project was changed elsewhere', messageFa: 'پروژه در جای دیگری تغییر کرده است؛ صفحه را تازه کنید.' },
  JOB_NOT_CANCELABLE: { status: 409, message: 'Job can no longer be canceled', messageFa: 'این کار دیگر قابل لغو نیست.' },
  CONFIRMATION_REQUIRED: { status: 409, message: 'Operation requires confirmation', messageFa: 'برای اجرای این عملیات تأیید شما لازم است.' },
  INSUFFICIENT_TOKENS: { status: 402, message: 'Insufficient tokens', messageFa: 'موجودی توکن کافی نیست.' },
  QUOTA_EXCEEDED: { status: 402, message: 'Monthly quota exceeded', messageFa: 'سهمیهٔ ماهانهٔ شما تمام شده است.' },
  PAYMENT_FAILED: { status: 402, message: 'Payment failed', messageFa: 'پرداخت ناموفق بود.' },
  PAYMENT_VERIFICATION_FAILED: { status: 402, message: 'Payment verification failed', messageFa: 'تأیید پرداخت ناموفق بود؛ در صورت کسر وجه، مبلغ تا ۷۲ ساعت بازگردانده می‌شود.' },
  UPLOAD_TOO_LARGE: { status: 413, message: 'File too large', messageFa: 'حجم فایل بیش از حد مجاز است.' },
  MEDIA_TOO_LONG: { status: 422, message: 'Media is too long for your plan', messageFa: 'مدت ویدیو بیش از حد مجاز پلن شماست.' },
  UNSUPPORTED_MEDIA: { status: 415, message: 'Unsupported media type', messageFa: 'نوع فایل پشتیبانی نمی‌شود.' },
  MEDIA_UNREADABLE: { status: 422, message: 'Media file could not be read', messageFa: 'فایل قابل خواندن نیست یا خراب است.' },
  INVALID_PHONE: { status: 400, message: 'Invalid mobile number', messageFa: 'شمارهٔ موبایل معتبر نیست.' },
  OTP_INVALID: { status: 400, message: 'Invalid verification code', messageFa: 'کد تأیید اشتباه است.' },
  OTP_EXPIRED: { status: 400, message: 'Verification code expired', messageFa: 'کد تأیید منقضی شده است؛ کد جدید بگیرید.' },
  OTP_TOO_MANY_ATTEMPTS: { status: 429, message: 'Too many attempts', messageFa: 'تعداد تلاش‌ها بیش از حد مجاز است؛ کمی بعد دوباره امتحان کنید.' },
  OTP_COOLDOWN: { status: 429, message: 'Please wait before requesting a new code', messageFa: 'برای دریافت کد جدید کمی صبر کنید.' },
  RATE_LIMITED: { status: 429, message: 'Too many requests', messageFa: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.' },
  TEAM_MEMBER_LIMIT: { status: 403, message: 'Team member limit reached', messageFa: 'ظرفیت اعضای تیم پر شده است.' },
  CONTENT_BLOCKED: { status: 451, message: 'Content blocked', messageFa: 'این محتوا به دلیل نقض قوانین مسدود شده است.' },
  PROVIDER_ERROR: { status: 502, message: 'Upstream provider failed', messageFa: 'سرویس پردازش در دسترس نیست؛ توکن شما بازگردانده می‌شود.' },
  SERVICE_UNAVAILABLE: { status: 503, message: 'Service unavailable', messageFa: 'سرویس موقتاً در دسترس نیست.' },
  NOT_IMPLEMENTED: { status: 501, message: 'Not implemented', messageFa: 'این قابلیت هنوز فعال نشده است.' },
  INTERNAL: { status: 500, message: 'Internal server error', messageFa: 'خطای غیرمنتظره‌ای رخ داد؛ لطفاً دوباره تلاش کنید.' },
} as const satisfies Record<string, ErrorDef>;

export type ErrorCode = keyof typeof ERRORS;
export const ERROR_CODES = Object.keys(ERRORS) as ErrorCode[];
export const errorCodeSchema = z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]);

export interface ApiErrorBody {
  code: ErrorCode | (string & {});
  message: string;
  messageFa: string;
  details?: unknown;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

export const apiErrorResponseSchema: z.ZodType<ApiErrorResponse> = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    messageFa: z.string(),
    details: z.unknown().optional(),
  }),
});

/** Throwable application error carrying a stable code and Persian message. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly messageFa: string;
  readonly details?: unknown;

  constructor(code: ErrorCode, opts: { message?: string; messageFa?: string; details?: unknown; cause?: unknown; status?: number } = {}) {
    const def = ERRORS[code];
    super(opts.message ?? def.message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.status = opts.status ?? def.status;
    this.messageFa = opts.messageFa ?? def.messageFa;
    this.details = opts.details;
  }

  toJSON(): ApiErrorResponse {
    return {
      error: {
        code: this.code,
        message: this.message,
        messageFa: this.messageFa,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError || (typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AppError' && 'code' in err);
}

/** Build a plain error body for a code (e.g. for job failures stored in DB). */
export function errorBody(code: ErrorCode, overrides: Partial<Omit<ApiErrorBody, 'code'>> = {}): ApiErrorBody {
  const def = ERRORS[code];
  return { code, message: overrides.message ?? def.message, messageFa: overrides.messageFa ?? def.messageFa, ...(overrides.details !== undefined ? { details: overrides.details } : {}) };
}

/** Persian message for any code, with a generic fallback. */
export function errorMessageFa(code: string): string {
  return (ERRORS as Record<string, ErrorDef>)[code]?.messageFa ?? ERRORS.INTERNAL.messageFa;
}
