import type { Env } from '@tadvingari/shared';
import type { PaymentGateway } from '../types';
import { MockGateway } from './mock';
import { ZarinpalGateway } from './zarinpal';

export { MockGateway, MIN_PAYMENT_RIAL, type MockGatewayOptions } from './mock';
export { ZarinpalGateway, ZARINPAL_CODES_FA, ZARINPAL_HOSTS, type ZarinpalOptions } from './zarinpal';

/** Path of the mock gateway's local payment page (served by the API payments routes). */
export const MOCK_PAY_PATH = '/v1/payments/mock/pay';

/** Build the configured gateway (`PAYMENT_GATEWAY=mock|zarinpal`). */
export function createGateway(env: Pick<Env, 'PAYMENT_GATEWAY' | 'ZARINPAL_MERCHANT_ID' | 'ZARINPAL_SANDBOX' | 'PUBLIC_BASE_URL'>): PaymentGateway {
  if (env.PAYMENT_GATEWAY === 'zarinpal') {
    if (!env.ZARINPAL_MERCHANT_ID) throw new Error('PAYMENT_GATEWAY=zarinpal requires ZARINPAL_MERCHANT_ID');
    return new ZarinpalGateway({ merchantId: env.ZARINPAL_MERCHANT_ID, sandbox: env.ZARINPAL_SANDBOX });
  }
  return new MockGateway({ payPageUrl: `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}${MOCK_PAY_PATH}` });
}
