export type StorageErrorCode = 'not_found' | 'forbidden' | 'expired' | 'too_large' | 'bad_request' | 'range_not_satisfiable' | 'unavailable';

const STATUS: Record<StorageErrorCode, number> = {
  not_found: 404,
  forbidden: 403,
  expired: 403,
  too_large: 413,
  bad_request: 400,
  range_not_satisfiable: 416,
  unavailable: 503,
};

const MESSAGES_FA: Record<StorageErrorCode, string> = {
  not_found: 'فایل پیدا نشد.',
  forbidden: 'دسترسی به این فایل مجاز نیست.',
  expired: 'اعتبار لینک فایل تمام شده است. دوباره تلاش کنید.',
  too_large: 'حجم فایل بیش از حد مجاز است.',
  bad_request: 'درخواست فایل نامعتبر است.',
  range_not_satisfiable: 'بازهٔ درخواستی فایل نامعتبر است.',
  unavailable: 'فضای ذخیره‌سازی موقتاً در دسترس نیست.',
};

/** Error with an HTTP status and a Persian user-facing message (API routes map it directly). */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly statusCode: number;
  /** Extra response headers (e.g. `content-range: bytes *\/size` for 416). */
  readonly headers: Record<string, string>;
  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown; headers?: Record<string, string> }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'StorageError';
    this.code = code;
    this.statusCode = STATUS[code];
    this.headers = options?.headers ?? {};
  }
  get messageFa(): string {
    return MESSAGES_FA[this.code];
  }
}

export function isStorageError(err: unknown, code?: StorageErrorCode): err is StorageError {
  return err instanceof StorageError && (code === undefined || err.code === code);
}
