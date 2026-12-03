'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useShell } from '@/components/account/dashboard-shell';
import { useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDateTime, faNum, toman } from '@/components/ui/format';
import { IconAlert, IconCheck, IconClose } from '@/components/ui/icons';
import { KeyValue, LinkButton, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { PaymentResultStatus } from '@/lib/api/billing';
import { parseResultStatus } from '@/components/account/validators';

const COPY: Record<PaymentResultStatus, { title: string; body: string; tone: 'success' | 'danger' | 'warning' }> = {
  paid: { title: 'پرداخت با موفقیت انجام شد', body: 'سفارش شما فعال شد و فاکتور صادر شد.', tone: 'success' },
  already_paid: { title: 'این پرداخت قبلاً تأیید شده است', body: 'سفارش شما پیش‌تر فعال شده بود.', tone: 'success' },
  canceled: { title: 'پرداخت لغو شد', body: 'مبلغی از حساب شما کسر نشده است. اگر کسر شده باشد، حداکثر تا ۷۲ ساعت توسط بانک برمی‌گردد.', tone: 'warning' },
  failed: { title: 'پرداخت ناموفق بود', body: 'تراکنش توسط بانک تأیید نشد. اگر مبلغی کسر شده، حداکثر تا ۷۲ ساعت برمی‌گردد.', tone: 'danger' },
  error: { title: 'خطا در بررسی پرداخت', body: 'وضعیت پرداخت مشخص نشد. چند دقیقهٔ دیگر سوابق پرداخت را بررسی کنید یا با پشتیبانی تماس بگیرید.', tone: 'danger' },
};


export function PaymentResult() {
  const params = useSearchParams();
  const apis = useApis();
  const { wallet, reloadWallet } = useShell();
  const status = parseResultStatus(params.get('status'));
  const paymentId = params.get('paymentId');
  const refId = params.get('refId');
  const payment = useResource(() => apis.billing.payment(paymentId ?? ''), [paymentId, apis], { enabled: Boolean(paymentId) });
  const ok = status === 'paid' || status === 'already_paid';
  const copy = COPY[status];

  useEffect(() => {
    if (ok) void reloadWallet();
  }, [ok, reloadWallet]);

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-6 py-6 text-center" data-testid="payment-result" data-status={status}>
      <span
        className={cn(
          'grid size-20 place-items-center rounded-full text-white shadow-xl',
          copy.tone === 'success' ? 'bg-emerald-500 shadow-emerald-500/30' : copy.tone === 'warning' ? 'bg-amber-500 shadow-amber-500/30' : 'bg-red-500 shadow-red-500/30',
        )}
      >
        {copy.tone === 'success' ? <IconCheck size={40} /> : copy.tone === 'warning' ? <IconClose size={36} /> : <IconAlert size={36} />}
      </span>
      <div>
        <h1 className="text-2xl font-black">{copy.title}</h1>
        <p className="mt-2 leading-7 text-fg-muted">{copy.body}</p>
      </div>
      <div className="w-full rounded-2xl border border-border bg-surface p-5 text-start">
        {payment.loading && paymentId ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="flex flex-col gap-2.5">
            {payment.data ? <KeyValue label="مبلغ" value={toman(payment.data.amountRial)} /> : null}
            {payment.data ? <KeyValue label="بابت" value={payment.data.purpose === 'subscription' ? 'اشتراک' : payment.data.purpose === 'marketplace' ? 'بازارچه' : 'خرید توکن'} /> : null}
            {refId ? (
              <KeyValue
                label="کد پیگیری بانک"
                value={
                  <span dir="ltr" className="ltr-nums font-bold">
                    {refId}
                  </span>
                }
              />
            ) : null}
            {payment.data?.paidAt ? <KeyValue label="زمان" value={faDateTime(payment.data.paidAt)} /> : null}
            {ok && wallet ? <KeyValue label="موجودی فعلی" value={<span data-testid="result-balance">{faNum(wallet.available)} توکن</span>} /> : null}
          </div>
        )}
      </div>
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
        {ok ? (
          <>
            <LinkButton href="/dashboard">شروع ساخت ویدیو</LinkButton>
            {payment.data?.invoiceId ? (
              <LinkButton href={`/billing/invoices/${payment.data.invoiceId}`} variant="outline">
                مشاهدهٔ فاکتور
              </LinkButton>
            ) : (
              <LinkButton href="/wallet" variant="outline">
                کیف پول
              </LinkButton>
            )}
          </>
        ) : (
          <>
            <LinkButton href="/wallet">تلاش دوباره</LinkButton>
            <LinkButton href="/billing" variant="outline">
              سوابق پرداخت
            </LinkButton>
          </>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        سؤالی دارید؟{' '}
        <Link href="mailto:support@tadvingari.ir" className="underline">
          پشتیبانی
        </Link>
      </p>
    </div>
  );
}
