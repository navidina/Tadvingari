import { describe, expect, it } from 'vitest';
import { paymentResultView, purposeLabel, reconcileStatus, RESULT_COPY, retryHref } from './payment-result';

const q = (s: string) => new URLSearchParams(s);
const PID = '7b0c1c2e-5d1f-4a43-9a8e-0e6a3f1b2c3d';

describe('payment result page model', () => {
  it('success: paid with payment id and bank reference', () => {
    const v = paymentResultView(q(`status=paid&paymentId=${PID}&refId=A00012345`));
    expect(v).toMatchObject({ status: 'paid', ok: true, paymentId: PID, refId: 'A00012345', detail: null });
    expect(v.copy.tone).toBe('success');
    expect(v.copy.title).toBe('پرداخت با موفقیت انجام شد');
  });

  it('already paid (refreshed callback) is still a success', () => {
    expect(paymentResultView(q(`status=already_paid&paymentId=${PID}`))).toMatchObject({ ok: true, copy: { tone: 'success' } });
  });

  it('cancel: warning tone, no success actions, Persian copy says nothing was charged', () => {
    const v = paymentResultView(q(`status=canceled&paymentId=${PID}`));
    expect(v).toMatchObject({ status: 'canceled', ok: false });
    expect(v.copy.tone).toBe('warning');
    expect(v.copy.body).toContain('کسر نشده');
  });

  it('failure: danger tone with the 72-hour refund note', () => {
    const v = paymentResultView(q(`status=failed&paymentId=${PID}`));
    expect(v).toMatchObject({ status: 'failed', ok: false, copy: { tone: 'danger' } });
    expect(v.copy.body).toContain('۷۲ ساعت');
  });

  it('error redirect carries a code; unknown statuses and junk params are dropped', () => {
    expect(paymentResultView(q('status=error&code=VALIDATION_ERROR'))).toMatchObject({ status: 'error', ok: false, paymentId: null, detail: 'پاسخ درگاه ناقص بود.' });
    expect(paymentResultView(q('status=error&code=SOMETHING')).detail).toBe('کد خطا: SOMETHING');
    expect(paymentResultView(q('status=hacked&paymentId=../../x&refId=<b>'))).toMatchObject({ status: 'error', paymentId: null, refId: null, detail: null });
    expect(paymentResultView(q(''))).toMatchObject({ status: 'error', ok: false });
  });

  it('the stored payment overrides an error redirect only', () => {
    expect(reconcileStatus('error', 'paid')).toBe('paid');
    expect(reconcileStatus('error', 'canceled')).toBe('canceled');
    expect(reconcileStatus('error', 'pending')).toBe('error');
    expect(reconcileStatus('error', undefined)).toBe('error');
    expect(reconcileStatus('canceled', 'paid')).toBe('canceled');
    expect(reconcileStatus('paid', 'pending')).toBe('paid');
  });

  it('retry goes back to where the purchase started', () => {
    expect(retryHref('subscription')).toBe('/billing');
    expect(retryHref('marketplace')).toBe('/marketplace');
    expect(retryHref('token_package')).toBe('/wallet');
    expect(retryHref(undefined)).toBe('/wallet');
    expect(purposeLabel('subscription')).toBe('اشتراک');
    expect(purposeLabel('token_package')).toBe('خرید توکن');
  });

  it('has Persian copy for every status', () => {
    for (const c of Object.values(RESULT_COPY)) expect(c.title).toMatch(/[؀-ۿ]/);
  });
});
