import { describe, expect, it } from 'vitest';
import * as billing from '../src/index';

describe('billing skeleton', () => {
  it('exports the wallet, entitlement, gateway and invoice API', () => {
    for (const fn of ['getOrCreateWallet', 'getBalance', 'credit', 'reserve', 'settle', 'release', 'expireGrants', 'grantMonthly', 'getEffectivePlan', 'getRenderQuota', 'recordRenderUsage', 'getTokenPricing', 'createGateway', 'computeVat', 'issueInvoice'] as const) {
      expect(typeof billing[fn]).toBe('function');
    }
  });
});
