/*
 * Pure model of the payment result page (/billing/result?status=…&paymentId=…[&refId=…][&code=…]),
 * where the API's gateway callback redirects the browser. Unit tested; rendered by
 * app/(dashboard)/billing/result/payment-result.tsx.
 */
import type { PaymentResultStatus } from '@/lib/api/billing';
import { parseResultStatus } from '@/components/account/validators';

export type ResultTone = 'success' | 'warning' | 'danger';

export interface ResultCopy {
  title: string;
  body: string;
  tone: ResultTone;
}

export const RESULT_COPY: Record<PaymentResultStatus, ResultCopy> = {
  paid: { title: 'پرداخت با موفقیت انجام شد', body: 'سفارش شما فعال شد و فاکتور صادر شد.', tone: 'success' },
  already_paid: { title: 'این پرداخت قبلاً تأیید شده است', body: 'سفارش شما پیش‌تر فعال شده بود.', tone: 'success' },
  canceled: { title: 'پرداخت لغو شد', body: 'مبلغی از حساب شما کسر نشده است. اگر کسر شده باشد، حداکثر تا ۷۲ ساعت توسط بانک برمی‌گردد.', tone: 'warning' },
  failed: { title: 'پرداخت ناموفق بود', body: 'تراکنش توسط بانک تأیید نشد. اگر مبلغی کسر شده، حداکثر تا ۷۲ ساعت برمی‌گردد.', tone: 'danger' },
  error: { title: 'خطا در بررسی پرداخت', body: 'وضعیت پرداخت مشخص نشد. چند دقیقهٔ دیگر سوابق پرداخت را بررسی کنید یا با پشتیبانی تماس بگیرید.', tone: 'danger' },
};

/** Error codes the callback may add as `code` when it could not finalize the payment. */
const CODE_HINTS: Record<string, string> = {
  VALIDATION_ERROR: 'پاسخ درگاه ناقص بود.',
  NOT_FOUND: 'این پرداخت پیدا نشد.',
  INTERNAL: 'خطای موقت سرور.',
};

export interface PaymentResultView {
  status: PaymentResultStatus;
  copy: ResultCopy;
  /** Paid now or earlier: refresh the wallet and offer the next step. */
  ok: boolean;
  paymentId: string | null;
  /** Bank reference (کد پیگیری) when the gateway returned one. */
  refId: string | null;
  /** Short Persian reason for the `error` state, from the callback's `code`. */
  detail: string | null;
}

const UUIDISH = /^[0-9a-f-]{8,64}$/i;

/** Everything the page needs from its query string; unknown or malformed values are dropped. */
export function paymentResultView(params: { get(name: string): string | null }): PaymentResultView {
  const status = parseResultStatus(params.get('status'));
  const rawId = params.get('paymentId');
  const rawRef = params.get('refId');
  const code = params.get('code');
  const ok = status === 'paid' || status === 'already_paid';
  return {
    status,
    copy: RESULT_COPY[status],
    ok,
    paymentId: rawId && UUIDISH.test(rawId) ? rawId : null,
    refId: rawRef && /^[\w-]{1,64}$/.test(rawRef) ? rawRef : null,
    detail: status === 'error' && code ? (CODE_HINTS[code] ?? `کد خطا: ${code.slice(0, 40)}`) : null,
  };
}

/** Persian label of a payment's purpose. */
export function purposeLabel(purpose: string): string {
  return purpose === 'subscription' ? 'اشتراک' : purpose === 'marketplace' ? 'بازارچه' : 'خرید توکن';
}

/** Where «تلاش دوباره» goes: plans for a subscription, the token shop otherwise. */
export function retryHref(purpose: string | undefined): string {
  return purpose === 'subscription' ? '/billing' : purpose === 'marketplace' ? '/marketplace' : '/wallet';
}

/**
 * The stored payment wins over an `error` redirect (e.g. the callback timed out after the bank
 * confirmed and a later verify settled it); other redirect statuses are already final.
 */
export function reconcileStatus(fromQuery: PaymentResultStatus, recordStatus: string | undefined): PaymentResultStatus {
  if (fromQuery !== 'error' || !recordStatus) return fromQuery;
  if (recordStatus === 'paid') return 'paid';
  if (recordStatus === 'canceled' || recordStatus === 'failed') return recordStatus;
  return fromQuery;
}
