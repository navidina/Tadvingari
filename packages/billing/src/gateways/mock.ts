import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '@tadvingari/shared';
import type { PaymentGateway, PaymentRequestInput, PaymentRequestResult, PaymentVerifyInput, PaymentVerifyResult } from '../types';

export interface MockGatewayOptions {
  /** Absolute URL of the local fake payment page (`GET …/v1/payments/mock/pay?authority=…`). */
  payPageUrl: string;
}

/** Smallest amount Iranian gateways accept (Rial). */
export const MIN_PAYMENT_RIAL = 1_000;

/**
 * Deterministic offline gateway for dev/tests. `request` returns a redirect to our own mock pay
 * page; that page redirects back to the callback with `Status=OK` or `Status=NOK` (chosen by the
 * user, or automatically with `?result=ok|fail`). `verify` succeeds only for `Status=OK`, mirrors
 * Zarinpal codes (100 first time, 101 when already verified) and derives the bank refId from the
 * authority so repeated verifications agree.
 */
export class MockGateway implements PaymentGateway {
  readonly name = 'mock';
  private readonly amounts = new Map<string, number>();
  private readonly verified = new Set<string>();

  constructor(private readonly opts: MockGatewayOptions) {}

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    if (!Number.isInteger(input.amountRial) || input.amountRial < MIN_PAYMENT_RIAL) {
      throw new AppError('PAYMENT_FAILED', { message: `Invalid amount ${input.amountRial}`, messageFa: 'مبلغ پرداخت معتبر نیست.' });
    }
    const authority = `MOCK${randomBytes(16).toString('hex').toUpperCase()}`;
    this.amounts.set(authority, input.amountRial);
    const url = new URL(this.opts.payPageUrl);
    url.searchParams.set('authority', authority);
    return {
      authority,
      redirectUrl: url.toString(),
      raw: { gateway: 'mock', authority, amount: input.amountRial, orderId: input.orderId, callbackUrl: input.callbackUrl },
    };
  }

  async verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    const status = input.callbackQuery?.Status;
    if (!input.authority.startsWith('MOCK')) {
      return { ok: false, code: -54, messageFa: 'شناسهٔ پرداخت معتبر نیست.', raw: { code: -54 } };
    }
    if (status !== undefined && status !== 'OK') {
      return { ok: false, code: 'NOK', messageFa: 'پرداخت توسط کاربر لغو شد یا ناموفق بود.', raw: { status } };
    }
    const knownAmount = this.amounts.get(input.authority);
    if (knownAmount !== undefined && knownAmount !== input.amountRial) {
      return { ok: false, code: -50, messageFa: 'مبلغ پرداخت با مبلغ درخواست مطابقت ندارد.', raw: { code: -50 } };
    }
    const digest = createHash('sha256').update(input.authority).digest();
    const refId = String(digest.readUIntBE(0, 6)).padStart(12, '0').slice(0, 12);
    const already = this.verified.has(input.authority);
    this.verified.add(input.authority);
    const code = already ? 101 : 100;
    return { ok: true, refId, cardPanMasked: '603799******1234', alreadyVerified: already, code, raw: { code, ref_id: refId } };
  }
}
