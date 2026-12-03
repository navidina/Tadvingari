import type { Env } from '@tadvingari/shared';
import type { PaymentGateway } from './types';

/** Build the configured gateway (`PAYMENT_GATEWAY=mock|zarinpal`). */
export function createGateway(env: Pick<Env, 'PAYMENT_GATEWAY' | 'ZARINPAL_MERCHANT_ID' | 'ZARINPAL_SANDBOX' | 'PUBLIC_BASE_URL'>): PaymentGateway {
  void env;
  throw new Error('not implemented');
}
