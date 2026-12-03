import { describe, expect, it } from 'vitest';
import * as billing from '../src/index';

describe('billing public API', () => {
  it('exports the wallet, entitlement, gateway and invoice API', () => {
    for (const fn of ['getOrCreateWallet', 'getBalance', 'credit', 'reserve', 'settle', 'release', 'expireGrants', 'grantMonthly', 'getEffectivePlan', 'getRenderQuota', 'recordRenderUsage', 'getTokenPricing', 'createGateway', 'computeVat', 'issueInvoice', 'debit', 'finalizePayment', 'onPaymentSucceeded', 'renderInvoiceHtml', 'purchaseTemplate', 'runBillingMaintenance', 'checkRenderQuota', 'recordRenderMinutes', 'canExport'] as const) {
      expect(typeof billing[fn]).toBe('function');
    }
  });
});
