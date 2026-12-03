import type { Env } from '@tadvingari/shared';
import type { PaymentGateway } from '../types';
import { MockGateway } from './mock';
import { ZarinpalGateway } from './zarinpal';

export { MockGateway, MIN_PAYMENT_RIAL, type MockGatewayOptions } from './mock';
export { ZarinpalGateway, ZARINPAL_CODES_FA, ZARINPAL_HOSTS, type ZarinpalOptions } from './zarinpal';

/** Path of the mock gateway's local payment page (served by the API payments routes). */
export const MOCK_PAY_PATH = '/v1/payments/mock/pay';

/**
 * True when a gateway that credits without real money (mock, Zarinpal sandbox) may run: never with
 * NODE_ENV=production unless ALLOW_TEST_PAYMENTS is set (staging).
 */
export function testPaymentsAllowed(env: Partial<Pick<Env, 'NODE_ENV' | 'ALLOW_TEST_PAYMENTS'>>): boolean {
  return env.NODE_ENV !== 'production' || env.ALLOW_TEST_PAYMENTS === true;
}

/** Build the configured gateway (`PAYMENT_GATEWAY=mock|zarinpal`). */
export function createGateway(
  env: Pick<Env, 'PAYMENT_GATEWAY' | 'ZARINPAL_MERCHANT_ID' | 'ZARINPAL_SANDBOX' | 'PUBLIC_BASE_URL'> & Partial<Pick<Env, 'NODE_ENV' | 'ALLOW_TEST_PAYMENTS'>>,
): PaymentGateway {
  const testOk = testPaymentsAllowed(env);
  if (env.PAYMENT_GATEWAY === 'zarinpal') {
    if (env.ZARINPAL_SANDBOX && !testOk) throw new Error('ZARINPAL_SANDBOX=true is not allowed in production (ALLOW_TEST_PAYMENTS=true for staging)');
    if (!env.ZARINPAL_MERCHANT_ID) throw new Error('PAYMENT_GATEWAY=zarinpal requires ZARINPAL_MERCHANT_ID');
    return new ZarinpalGateway({ merchantId: env.ZARINPAL_MERCHANT_ID, sandbox: env.ZARINPAL_SANDBOX });
  }
  if (!testOk) throw new Error('PAYMENT_GATEWAY=mock is not allowed in production (ALLOW_TEST_PAYMENTS=true for staging)');
  return new MockGateway({ payPageUrl: `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}${MOCK_PAY_PATH}` });
}
