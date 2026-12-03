import { AppError } from '@tadvingari/shared';
import type { PaymentGateway, PaymentRequestInput, PaymentRequestResult, PaymentVerifyInput, PaymentVerifyResult } from '../types';

/*
 * Zarinpal REST v4 (https://www.zarinpal.com/docs/paymentGateway/):
 *   POST {host}/pg/v4/payment/request.json  {merchant_id, amount, currency, description, callback_url, metadata}
 *        → { data: { code: 100, authority, fee, fee_type, message }, errors: [] }
 *   redirect the browser to {host}/pg/StartPay/{authority}
 *   callback: ?Authority=…&Status=OK|NOK
 *   POST {host}/pg/v4/payment/verify.json   {merchant_id, amount, authority}
 *        → { data: { code: 100 | 101, ref_id, card_pan, card_hash, fee, fee_type }, errors: [] }
 *   (101 = already verified). Errors come back as { data: [], errors: { code, message, validations } }.
 */

export const ZARINPAL_HOSTS = {
  production: 'https://payment.zarinpal.com',
  sandbox: 'https://sandbox.zarinpal.com',
} as const;

export interface ZarinpalOptions {
  merchantId: string;
  sandbox?: boolean;
  /** Override the host (tests point this at a fake server). */
  baseUrl?: string;
  /** Amount currency sent to Zarinpal; we always store Rial. */
  currency?: 'IRR';
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Persian messages for Zarinpal result codes. */
export const ZARINPAL_CODES_FA: Record<string, string> = {
  '100': 'پرداخت موفق بود.',
  '101': 'این پرداخت قبلاً تأیید شده است.',
  '-9': 'اطلاعات ارسالی به درگاه معتبر نیست.',
  '-10': 'شناسهٔ پذیرنده یا آی‌پی معتبر نیست.',
  '-11': 'پذیرنده فعال نیست.',
  '-12': 'تعداد تلاش‌ها بیش از حد مجاز است.',
  '-15': 'درگاه پذیرنده تعلیق شده است.',
  '-16': 'سطح تأیید پذیرنده کافی نیست.',
  '-50': 'مبلغ پرداخت با مبلغ تأیید مطابقت ندارد.',
  '-51': 'پرداخت ناموفق بود.',
  '-52': 'خطای غیرمنتظرهٔ درگاه پرداخت.',
  '-53': 'این پرداخت متعلق به این پذیرنده نیست.',
  '-54': 'شناسهٔ پرداخت (Authority) معتبر نیست.',
  NOK: 'پرداخت توسط کاربر لغو شد یا ناموفق بود.',
};

interface ZarinpalEnvelope {
  data?: Record<string, unknown> | unknown[];
  errors?: { code?: number; message?: string; validations?: unknown } | unknown[];
}

function codeOf(env: ZarinpalEnvelope): number | undefined {
  const data = env.data;
  if (data && !Array.isArray(data) && typeof data.code === 'number') return data.code;
  const errors = env.errors;
  if (errors && !Array.isArray(errors) && typeof errors.code === 'number') return errors.code;
  return undefined;
}

function messageFa(code: number | string | undefined): string {
  return (code !== undefined ? ZARINPAL_CODES_FA[String(code)] : undefined) ?? 'خطا در ارتباط با درگاه پرداخت.';
}

export class ZarinpalGateway implements PaymentGateway {
  readonly name = 'zarinpal';
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: ZarinpalOptions) {
    if (!opts.merchantId) throw new Error('ZarinpalGateway: merchantId is required');
    this.host = (opts.baseUrl ?? (opts.sandbox ? ZARINPAL_HOSTS.sandbox : ZARINPAL_HOSTS.production)).replace(/\/+$/, '');
    this.fetchImpl = opts.fetch ?? fetch;
  }

  /** Browser redirect URL for an authority. */
  startPayUrl(authority: string): string {
    return `${this.host}/pg/StartPay/${encodeURIComponent(authority)}`;
  }

  private async post(path: string, body: Record<string, unknown>): Promise<ZarinpalEnvelope> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.host}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: `Zarinpal unreachable: ${(err as Error).message}`,
        messageFa: 'درگاه پرداخت در دسترس نیست؛ لطفاً چند لحظه بعد دوباره تلاش کنید.',
        cause: err,
      });
    }
    const text = await res.text();
    try {
      return JSON.parse(text) as ZarinpalEnvelope;
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: `Zarinpal returned HTTP ${res.status} with a non-JSON body`,
        messageFa: 'پاسخ درگاه پرداخت نامعتبر بود؛ لطفاً دوباره تلاش کنید.',
      });
    }
  }

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    const metadata: Record<string, string> = { order_id: input.orderId };
    if (input.mobile) metadata.mobile = input.mobile;
    if (input.email) metadata.email = input.email;
    const env = await this.post('/pg/v4/payment/request.json', {
      merchant_id: this.opts.merchantId,
      amount: input.amountRial,
      currency: this.opts.currency ?? 'IRR',
      description: input.descriptionFa,
      callback_url: input.callbackUrl,
      metadata,
    });
    const code = codeOf(env);
    const data = env.data && !Array.isArray(env.data) ? env.data : undefined;
    const authority = typeof data?.authority === 'string' ? data.authority : undefined;
    if (code !== 100 || !authority) {
      throw new AppError('PAYMENT_FAILED', {
        message: `Zarinpal request failed with code ${String(code)}`,
        messageFa: messageFa(code),
        details: { gateway: 'zarinpal', code },
      });
    }
    return { authority, redirectUrl: this.startPayUrl(authority), raw: env as Record<string, unknown> };
  }

  async verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    const status = input.callbackQuery?.Status;
    if (status !== undefined && status !== 'OK') {
      return { ok: false, code: 'NOK', messageFa: messageFa('NOK'), raw: { status } };
    }
    const env = await this.post('/pg/v4/payment/verify.json', {
      merchant_id: this.opts.merchantId,
      amount: input.amountRial,
      authority: input.authority,
    });
    const code = codeOf(env);
    const data = env.data && !Array.isArray(env.data) ? env.data : undefined;
    if ((code === 100 || code === 101) && data) {
      const refId = data.ref_id !== undefined && data.ref_id !== null ? String(data.ref_id) : undefined;
      const cardPan = typeof data.card_pan === 'string' ? data.card_pan : undefined;
      return { ok: true, refId, cardPanMasked: cardPan, alreadyVerified: code === 101, code, messageFa: messageFa(code), raw: env as Record<string, unknown> };
    }
    return { ok: false, code, messageFa: messageFa(code), raw: env as Record<string, unknown> };
  }
}
