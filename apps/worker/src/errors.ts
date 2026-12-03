import { UnrecoverableError } from 'bullmq';
import { AllProvidersFailedError, NoProviderAvailableError, ProductFetchError, ProviderError, SsrfBlockedError } from '@tadvingari/ai';
import { ProcessError, RenderError } from '@tadvingari/renderer';
import { AppError, errorBody, isAppError, type ApiErrorBody } from '@tadvingari/shared';

/** Thrown by `ctx.progress()` when the job row was canceled; the runner stops quietly. */
export class JobCanceledError extends Error {
  constructor(readonly jobId: string) {
    super(`job ${jobId} was canceled`);
    this.name = 'JobCanceledError';
  }
}

/** Abort reason used when the worker process shuts down: the job is re-queued, not failed. */
export class WorkerShutdownError extends Error {
  constructor() {
    super('worker shutting down');
    this.name = 'WorkerShutdownError';
  }
}

export interface ClassifiedError {
  body: ApiErrorBody;
  /** Whether another attempt may succeed. */
  retryable: boolean;
}

const MEDIA_FAILED_FA = 'پردازش فایل رسانه‌ای با خطا روبه‌رو شد؛ لطفاً دوباره تلاش کنید.';

/**
 * Map any processor error to the stored error body + retry decision:
 * - AppError: its code; 4xx are final.
 * - RenderError: RENDER_* code with the renderer's Persian message; retryable per renderer.
 * - ProviderError / AllProvidersFailedError: PROVIDER_ERROR (bad input from the user is final).
 * - Product link / SSRF errors: BAD_REQUEST with a Persian explanation (final).
 * - ffmpeg failures (ProcessError): INTERNAL with a Persian media message (retryable).
 */
export function classifyError(err: unknown): ClassifiedError {
  if (err instanceof UnrecoverableError) return { body: errorBody('INTERNAL', { message: err.message }), retryable: false };
  if (isAppError(err)) {
    const e = err as AppError;
    return { body: e.toJSON().error, retryable: e.status >= 500 };
  }
  if (err instanceof RenderError) {
    return {
      body: {
        code: err.code,
        message: err.message,
        messageFa: err.messageFa,
        ...(err.details.logTail ? { details: { logTail: err.details.logTail.slice(-2000) } } : {}),
      },
      retryable: err.retryable,
    };
  }
  if (err instanceof ProductFetchError) {
    return { body: errorBody('BAD_REQUEST', { message: err.message, messageFa: err.messageFa, details: { reason: err.code } }), retryable: err.code === 'timeout' || err.code === 'network' };
  }
  if (err instanceof SsrfBlockedError) {
    return { body: errorBody('BAD_REQUEST', { message: err.message, messageFa: 'این آدرس مجاز نیست. لطفاً لینک عمومی صفحه را وارد کنید.' }), retryable: false };
  }
  if (err instanceof ProviderError) {
    if (err.kind === 'bad_request') {
      return { body: errorBody('BAD_REQUEST', { message: err.message, messageFa: 'سرویس پردازش ورودی را نپذیرفت؛ فایل یا متن دیگری را امتحان کنید.', details: { provider: err.provider } }), retryable: false };
    }
    if (err.kind === 'blocked' || err.kind === 'refused') {
      // Content policy refusals do not change on retry.
      return { body: errorBody('BAD_REQUEST', { message: err.message, messageFa: 'این درخواست با قوانین محتوای سرویس پردازش سازگار نبود؛ متن یا تصویر را تغییر دهید.', details: { provider: err.provider, kind: err.kind } }), retryable: false };
    }
    return { body: errorBody('PROVIDER_ERROR', { message: err.message, details: { provider: err.provider, kind: err.kind } }), retryable: true };
  }
  if (err instanceof AllProvidersFailedError) {
    const allBad = err.errors.length > 0 && err.errors.every((e) => e.error instanceof ProviderError && e.error.kind === 'bad_request');
    return { body: errorBody(allBad ? 'BAD_REQUEST' : 'PROVIDER_ERROR', { message: err.message, details: { capability: err.capability } }), retryable: !allBad };
  }
  if (err instanceof NoProviderAvailableError) {
    return { body: errorBody('SERVICE_UNAVAILABLE', { message: err.message, details: { capability: err.capability } }), retryable: true };
  }
  if (err instanceof ProcessError) {
    return { body: errorBody('INTERNAL', { message: err.message.slice(0, 500), messageFa: MEDIA_FAILED_FA }), retryable: true };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { body: errorBody('INTERNAL', { message }), retryable: true };
}
