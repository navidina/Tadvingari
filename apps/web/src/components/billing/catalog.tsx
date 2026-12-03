/*
 * Plan / token package / token cost presentation shared by the landing pricing section (static
 * defaults from @tadvingari/shared) and the billing pages (live prices from the API).
 */
import type { ReactNode } from 'react';
import {
  DEFAULT_TOKEN_PACKAGES,
  DEFAULT_TOKEN_PRICING,
  OP_COSTS,
  packagePriceRial,
  PLANS,
  PLAN_IDS,
  priceTokenRial,
  TOKEN_OPS,
  type BillingPeriod,
  type PlanDto,
  type PlanId,
  type TokenPackageDto,
} from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { faNum, tomanNumber } from '../ui/format';
import { IconCheck, IconCoin, IconCrown } from '../ui/icons';
import { Badge } from '../ui/primitives';
import { defaultOpCosts, defaultPackages, defaultPlans, planViewFromDto, yearlySavingMonths, type OpCostRow, type PlanView } from './plans';

export { defaultOpCosts, defaultPackages, defaultPlans, planViewFromDto, yearlySavingMonths, type OpCostRow, type PlanView };


const PLAN_ACCENT: Record<PlanId, { ring: string; chip: string }> = {
  free: { ring: 'border-border', chip: 'bg-surface-muted text-fg-muted' },
  pro: { ring: 'border-brand-400 ring-4 ring-brand-500/10 dark:border-brand-500', chip: 'bg-brand-600 text-white' },
  business: { ring: 'border-border', chip: 'bg-accent-100 text-accent-800 dark:bg-accent-900/40 dark:text-accent-200' },
};

export function PlanCard({
  plan,
  period,
  current,
  highlighted,
  action,
}: {
  plan: PlanView;
  period: BillingPeriod;
  current?: boolean;
  highlighted?: boolean;
  action?: ReactNode;
}) {
  const price = period === 'yearly' ? plan.priceRial.yearly : plan.priceRial.monthly;
  const saving = yearlySavingMonths(plan);
  return (
    <article
      data-testid={`plan-${plan.id}`}
      className={cn(
        'relative flex flex-col gap-5 rounded-[1.25rem] border bg-surface p-6 shadow-[var(--shadow-card)]',
        highlighted ? PLAN_ACCENT.pro.ring : PLAN_ACCENT[plan.id].ring,
      )}
    >
      {highlighted ? (
        <span className="absolute -top-3 start-6 inline-flex items-center gap-1 rounded-full bg-gradient-to-l from-brand-500 to-brand-700 px-3 py-1 text-xs font-bold text-white shadow">
          <IconCrown size={14} /> محبوب‌ترین
        </span>
      ) : null}
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xl font-black">{plan.nameFa}</h3>
          {current ? <Badge tone="success">پلن فعلی</Badge> : null}
        </div>
        <p className="mt-1.5 min-h-12 text-sm leading-6 text-fg-muted">{plan.descriptionFa}</p>
      </div>
      <div className="flex items-baseline gap-2">
        {price === 0 ? (
          <span className="text-3xl font-black">رایگان</span>
        ) : (
          <>
            <span className="text-3xl font-black tracking-tight">{tomanNumber(price)}</span>
            <span className="text-sm text-fg-muted">تومان / {period === 'yearly' ? 'سال' : 'ماه'}</span>
          </>
        )}
      </div>
      {period === 'yearly' && saving > 0 ? <Badge tone="success" className="-mt-3 self-start">{faNum(saving)} ماه رایگان در خرید سالانه</Badge> : null}
      <ul className="flex flex-1 flex-col gap-2.5 text-sm">
        {plan.featuresFa.map((f) => (
          <li key={f} className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
              <IconCheck size={13} />
            </span>
            <span className="leading-6">{f}</span>
          </li>
        ))}
      </ul>
      {action}
    </article>
  );
}

export function PackageCard({ pkg, action, best }: { pkg: TokenPackageDto; action?: ReactNode; best?: boolean }) {
  const perToken = pkg.tokens > 0 ? pkg.priceRial / pkg.tokens : 0;
  return (
    <article
      data-testid={`package-${pkg.id}`}
      className={cn('relative flex flex-col gap-4 rounded-[1.25rem] border bg-surface p-5 shadow-[var(--shadow-card)]', best ? 'border-accent-300 dark:border-accent-700' : 'border-border')}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">{pkg.nameFa}</h3>
          <p className="mt-0.5 text-xs text-fg-muted">اعتبار {faNum(pkg.expiresInDays)} روز</p>
        </div>
        {pkg.discountPercent > 0 ? <Badge tone="accent">{faNum(pkg.discountPercent)}٪ تخفیف</Badge> : null}
      </div>
      <div className="flex items-center gap-2.5">
        <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-accent-300 to-accent-500 text-[#3b1d04] shadow-inner">
          <IconCoin size={22} />
        </span>
        <div>
          <div className="text-2xl font-black leading-none">{faNum(pkg.tokens)}</div>
          <div className="text-xs text-fg-muted">توکن</div>
        </div>
      </div>
      <div>
        {pkg.listPriceRial > pkg.priceRial ? <div className="text-sm text-fg-muted line-through decoration-danger/60">{tomanNumber(pkg.listPriceRial)} تومان</div> : null}
        <div className="text-lg font-black">
          {tomanNumber(pkg.priceRial)} <span className="text-sm font-medium text-fg-muted">تومان</span>
        </div>
        <div className="text-xs text-fg-muted">هر توکن حدود {tomanNumber(perToken)} تومان</div>
      </div>
      {action}
    </article>
  );
}


export function TokenCostTable({ className, ops }: { className?: string; ops?: OpCostRow[] }) {
  const rows = ops ?? defaultOpCosts();
  return (
    <div className={cn('overflow-hidden rounded-[1.25rem] border border-border bg-surface', className)}>
      <table className="w-full text-sm">
        <caption className="sr-only">مصرف توکن هر عملیات</caption>
        <thead className="bg-surface-muted/70">
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-bold">عملیات</th>
            <th scope="col" className="px-4 py-3 text-start font-bold">توکن</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            return (
              <tr key={c.op} className="border-t border-border/70">
                <td className="px-4 py-3">{c.labelFa}</td>
                <td className="px-4 py-3">
                  {c.tokens === 0 ? (
                    <Badge tone="success">رایگان</Badge>
                  ) : (
                    <span>
                      <span className="font-black">{faNum(c.tokens)}</span> <span className="text-fg-muted">{c.unitLabelFa === '—' ? '' : c.unitLabelFa}</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
