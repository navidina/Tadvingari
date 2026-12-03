'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PLAN_IDS, PLANS, type BillingPeriod, type PaymentDto, type PlanEntitlements, type PlanId } from '@tadvingari/shared';
import { useResource, errorText } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { defaultPlans, PlanCard, planViewFromDto } from '@/components/billing/catalog';
import { CheckoutModal, type CheckoutItem } from '@/components/billing/checkout';
import { PeriodToggle } from '@/components/marketing/pricing-section';
import { faDate, faDateTime, faNum, toman } from '@/components/ui/format';
import { IconCheck, IconClose, IconReceipt } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Skeleton, type BadgeTone } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { StackTable } from '@/components/ui/stack-table';

const PAYMENT_STATUS: Record<PaymentDto['status'], { label: string; tone: BadgeTone }> = {
  pending: { label: 'در انتظار پرداخت', tone: 'warning' },
  paid: { label: 'پرداخت‌شده', tone: 'success' },
  failed: { label: 'ناموفق', tone: 'danger' },
  canceled: { label: 'لغو شده', tone: 'neutral' },
  refunded: { label: 'بازگشت وجه', tone: 'info' },
};

const PURPOSE_LABELS: Record<PaymentDto['purpose'], string> = {
  token_package: 'خرید توکن',
  subscription: 'اشتراک',
  marketplace: 'بازارچه',
};

const MB = 1024 * 1024;

/** Rows of the plan comparison table. */
export const COMPARISON_ROWS: { label: string; value: (e: PlanEntitlements) => string | boolean }[] = [
  { label: 'کیفیت خروجی', value: (e) => (e.maxQuality === '1080p' ? '1080p' : e.maxQuality) },
  { label: 'بدون واترمارک', value: (e) => !e.watermark },
  { label: 'دقیقهٔ رندر در ماه', value: (e) => faNum(e.renderMinutesPerMonth) },
  { label: 'توکن هدیهٔ ماهانه', value: (e) => faNum(e.monthlyTokens) },
  { label: 'قالب‌های ویژه', value: (e) => e.premiumTemplates },
  { label: 'صف رندر سریع', value: (e) => e.priorityQueue },
  { label: 'حداکثر طول آپلود', value: (e) => `${faNum(Math.round(e.maxUploadSeconds / 60))} دقیقه` },
  { label: 'حجم آپلود', value: (e) => (e.maxUploadBytes >= 1024 * MB ? `${faNum(e.maxUploadBytes / (1024 * MB), 1)} گیگابایت` : `${faNum(Math.round(e.maxUploadBytes / MB))} مگابایت`) },
  { label: 'تیم و کیف پول مشترک', value: (e) => (e.teams ? `تا ${faNum(e.maxTeamMembers)} نفر` : false) },
  { label: 'کیت برند', value: (e) => e.brandKit },
  { label: 'دسترسی API', value: (e) => e.apiAccess },
  { label: 'تاریخچهٔ نسخه‌ها', value: (e) => `${faNum(e.versionHistoryDays)} روز` },
];

function Cell({ v }: { v: string | boolean }) {
  if (v === true) return <IconCheck size={18} className="mx-auto text-emerald-600" aria-label="دارد" />;
  if (v === false) return <IconClose size={16} className="mx-auto text-fg-muted/60" aria-label="ندارد" />;
  return <span>{v}</span>;
}

export function BillingPage() {
  const apis = useApis();
  const { teamId, team } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const params = useSearchParams();
  const [period, setPeriod] = useState<BillingPeriod>(params.get('period') === 'yearly' ? 'yearly' : 'monthly');
  const plansRes = useResource(() => apis.billing.plans(), [apis]);
  const ent = useResource(() => apis.billing.entitlements(teamId), [teamId, apis]);
  const subs = useResource(() => apis.billing.subscriptions(teamId), [teamId, apis]);
  const payments = useResource(() => apis.billing.payments(teamId), [teamId, apis]);
  const [checkout, setCheckout] = useState<CheckoutItem | null>(null);
  const autoOpened = useRef(false);

  const plans = useMemo(() => (plansRes.data ? plansRes.data.items.map(planViewFromDto) : defaultPlans()), [plansRes.data]);
  const current: PlanId = ent.data?.plan ?? 'free';
  const activeSub = subs.data?.items.find((s) => s.status === 'active' || s.status === 'past_due');

  const subscribe = (planId: Exclude<PlanId, 'free'>, p: BillingPeriod) => {
    const plan = plans.find((x) => x.id === planId);
    if (!plan) return;
    setCheckout({
      title: `اشتراک ${plan.nameFa} — ${p === 'yearly' ? 'سالانه' : 'ماهانه'}`,
      detail: team ? `برای تیم «${team.name}»` : 'برای حساب شخصی',
      amountRial: p === 'yearly' ? plan.priceRial.yearly : plan.priceRial.monthly,
      start: (buyer) => apis.billing.subscribe(teamId, planId, p, buyer),
    });
  };

  useEffect(() => {
    if (autoOpened.current || !plansRes.data || !ent.data) return;
    const want = params.get('plan');
    if ((want === 'pro' || want === 'business') && current !== want) {
      autoOpened.current = true;
      subscribe(want, period);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plansRes.data, ent.data]);

  const toggleCancel = async () => {
    if (!activeSub) return;
    const resuming = activeSub.cancelAtPeriodEnd;
    if (!resuming && !(await confirm({ title: 'لغو تمدید اشتراک؟', body: `اشتراک تا ${faDate(activeSub.currentPeriodEnd)} فعال می‌ماند و بعد به پلن رایگان برمی‌گردید.`, confirmLabel: 'لغو تمدید', danger: true }))) return;
    try {
      if (resuming) await apis.billing.resumeSubscription(teamId, activeSub.id);
      else await apis.billing.cancelSubscription(teamId, activeSub.id);
      toast(resuming ? 'تمدید خودکار دوباره فعال شد.' : 'تمدید اشتراک لغو شد.', 'success');
      await subs.reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="اشتراک و پرداخت‌ها"
        description={team ? `پلن و پرداخت‌های تیم «${team.name}»` : 'پلن حساب شخصی، تمدید و سوابق پرداخت'}
        actions={
          <Link href="/billing/invoices" className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-border px-4 text-sm font-bold hover:bg-surface-muted">
            <IconReceipt size={18} /> فاکتورها
          </Link>
        }
      />

      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        {ent.data ? (
          <div>
            <p className="text-sm text-fg-muted">پلن فعلی</p>
            <p className="mt-1 text-2xl font-black" data-testid="current-plan">
              {PLANS[current].nameFa}
            </p>
            <p className="mt-1 text-sm text-fg-muted">
              {ent.data.periodEnd ? `${activeSub?.cancelAtPeriodEnd ? 'پایان' : 'تمدید'} در ${faDate(ent.data.periodEnd)} · ` : ''}
              رندر این ماه: {faNum(Math.round(ent.data.renderQuota.usedSec / 60))} از {faNum(Math.round(ent.data.renderQuota.limitSec / 60))} دقیقه
            </p>
          </div>
        ) : (
          <Skeleton className="h-16 w-56" />
        )}
        {activeSub ? (
          <Button variant={activeSub.cancelAtPeriodEnd ? 'primary' : 'ghost'} onClick={toggleCancel}>
            {activeSub.cancelAtPeriodEnd ? 'فعال‌سازی دوبارهٔ تمدید' : 'لغو تمدید خودکار'}
          </Button>
        ) : null}
      </Card>

      <section aria-labelledby="plans-title" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="plans-title" className="text-lg font-black">
            مقایسه و انتخاب پلن
          </h2>
          <PeriodToggle value={period} onChange={setPeriod} />
        </div>
        {plansRes.error ? <Alert tone="danger">{plansRes.error}</Alert> : null}
        <div className="grid gap-5 md:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              period={period}
              current={plan.id === current}
              highlighted={plan.id === 'pro' && current === 'free'}
              action={
                plan.id === 'free' ? null : plan.id === current ? (
                  <Button variant="outline" className="w-full" onClick={() => subscribe(plan.id as Exclude<PlanId, 'free'>, period)}>
                    تمدید / پیش‌پرداخت
                  </Button>
                ) : PLAN_IDS.indexOf(plan.id) > PLAN_IDS.indexOf(current) ? (
                  <Button className="w-full" variant={plan.id === 'pro' ? 'primary' : 'accent'} onClick={() => subscribe(plan.id as Exclude<PlanId, 'free'>, period)} data-testid={`subscribe-${plan.id}`}>
                    ارتقا به {plan.nameFa}
                  </Button>
                ) : null
              }
            />
          ))}
        </div>
        {plansRes.data ? (
          <Card className="p-5">
          <TableWrap>
            <table className="w-full text-center">
              <caption className="sr-only">مقایسهٔ امکانات پلن‌ها</caption>
              <thead>
                <tr>
                  <th className={cn(thClass, 'text-start')}>امکانات</th>
                  {plansRes.data.items.map((p) => (
                    <th key={p.id} className={cn(thClass, 'text-center', p.id === current && 'text-brand-600')}>
                      {p.nameFa}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.label}>
                    <td className={cn(tdClass, 'text-start font-medium')}>{row.label}</td>
                    {plansRes.data!.items.map((p) => (
                      <td key={p.id} className={tdClass}>
                        <Cell v={row.value(p.entitlements as unknown as PlanEntitlements)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          </Card>
        ) : null}
      </section>

      <Card className="p-5">
        <CardHeader title="سوابق پرداخت" description="همهٔ پرداخت‌های بانکی این فضای کاری" />
        {payments.error ? <Alert tone="danger">{payments.error}</Alert> : null}
        {payments.loading && !payments.data ? (
          <Skeleton className="mt-4 h-32 w-full" />
        ) : payments.data?.items.length ? (
          <TableWrap className="mt-4">
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>بابت</th>
                  <th className={thClass}>مبلغ</th>
                  <th className={thClass}>وضعیت</th>
                  <th className={thClass}>کد پیگیری</th>
                  <th className={thClass}>تاریخ</th>
                  <th className={thClass}>فاکتور</th>
                </tr>
              </thead>
              <tbody>
                {payments.data.items.map((p) => (
                  <tr key={p.id} data-testid="payment-row">
                    <td className={tdClass}>{PURPOSE_LABELS[p.purpose]}</td>
                    <td className={tdClass}>{toman(p.amountRial)}</td>
                    <td className={tdClass}>
                      <Badge tone={PAYMENT_STATUS[p.status].tone}>{PAYMENT_STATUS[p.status].label}</Badge>
                    </td>
                    <td className={cn(tdClass, 'ltr-nums')} dir="ltr">
                      {p.refId ?? '—'}
                    </td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{faDateTime(p.paidAt ?? p.createdAt)}</td>
                    <td className={tdClass}>
                      {p.invoiceId ? (
                        <Link href={`/billing/invoices/${p.invoiceId}`} className="font-bold text-brand-600 dark:text-brand-300">
                          مشاهده
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : (
          <EmptyState className="mt-4" icon={<IconReceipt size={24} />} title="هنوز پرداختی ندارید" />
        )}
      </Card>

      <CheckoutModal item={checkout} onClose={() => setCheckout(null)} />
    </div>
  );
}
