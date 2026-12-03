'use client';

import { useState } from 'react';
import type { BillingPeriod } from '@tadvingari/shared';
import { defaultPackages, defaultPlans, PackageCard, PlanCard, TokenCostTable } from '../billing/catalog';
import { LinkButton } from '../ui/primitives';

export function PeriodToggle({ value, onChange }: { value: BillingPeriod; onChange: (p: BillingPeriod) => void }) {
  return (
    <div role="radiogroup" aria-label="دورهٔ پرداخت" className="inline-flex rounded-full border border-border bg-surface p-1 shadow-sm">
      {(['monthly', 'yearly'] as const).map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={value === p}
          onClick={() => onChange(p)}
          className={
            value === p
              ? 'rounded-full bg-brand-600 px-5 py-2 text-sm font-bold text-white shadow'
              : 'rounded-full px-5 py-2 text-sm font-medium text-fg-muted hover:text-fg'
          }
        >
          {p === 'monthly' ? 'ماهانه' : 'سالانه (۲ ماه رایگان)'}
        </button>
      ))}
    </div>
  );
}

/** Landing pricing: plans (period toggle), token packages and per-operation token costs. */
export function PricingSection() {
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const plans = defaultPlans();
  const packages = defaultPackages();
  return (
    <div className="flex flex-col gap-14">
      <div className="flex flex-col items-center gap-8">
        <PeriodToggle value={period} onChange={setPeriod} />
        <div className="grid w-full gap-6 pt-2 md:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              period={period}
              highlighted={plan.id === 'pro'}
              action={
                <LinkButton href={plan.id === 'free' ? '/login' : `/login?next=${encodeURIComponent(`/billing?plan=${plan.id}&period=${period}`)}`} variant={plan.id === 'pro' ? 'primary' : 'outline'} className="w-full">
                  {plan.id === 'free' ? 'شروع رایگان' : plan.id === 'business' ? 'شروع پلن کسب‌وکار' : 'ارتقا به حرفه‌ای'}
                </LinkButton>
              }
            />
          ))}
        </div>
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
        <div>
          <h3 className="text-xl font-black">بسته‌های توکن</h3>
          <p className="mt-1.5 text-sm leading-7 text-fg-muted">ویرایش و خروجی معمولی همیشه رایگان است. توکن فقط برای کارهای هوش مصنوعی مصرف می‌شود؛ هرچه بیشتر بخرید، ارزان‌تر.</p>
          <div className="mt-5 grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
            {packages.map((pkg) => (
              <PackageCard key={pkg.id} pkg={pkg} best={pkg.id === 'growth'} />
            ))}
          </div>
        </div>
        <div>
          <h3 className="text-xl font-black">هر کار چند توکن؟</h3>
          <p className="mt-1.5 text-sm leading-7 text-fg-muted">قبل از هر عملیات، هزینهٔ دقیق را می‌بینید و تأیید می‌کنید.</p>
          <TokenCostTable className="mt-5" />
        </div>
      </div>
    </div>
  );
}
