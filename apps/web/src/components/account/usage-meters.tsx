'use client';

import Link from 'next/link';
import { PLANS } from '@tadvingari/shared';
import type { UsageSummary } from '@/lib/api/billing';
import { faDate, faNum } from '../ui/format';
import { IconClock, IconCoin } from '../ui/icons';
import { Badge, Card, Meter, Skeleton } from '../ui/primitives';

/** Render minutes and token usage of the current period. */
export function UsageMeters({ usage, loading }: { usage: UsageSummary | undefined; loading: boolean }) {
  if (loading && !usage) {
    return (
      <Card className="flex flex-col gap-4 p-5">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-full" />
      </Card>
    );
  }
  if (!usage) return null;
  const tokenTotal = Math.max(usage.tokens.available + usage.tokens.spentThisPeriod, 1);
  return (
    <Card className="flex flex-col gap-5 p-5" data-testid="usage-meters">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-black">مصرف این دوره</h2>
        <Badge tone="brand">پلن {PLANS[usage.plan].nameFa}</Badge>
      </div>
      <Meter
        label={
          <span className="flex items-center gap-1.5">
            <IconClock size={16} /> دقیقهٔ رندر
          </span>
        }
        value={usage.renderMinutes.used}
        max={usage.renderMinutes.limit}
        detail={`${faNum(usage.renderMinutes.used, 1)} از ${faNum(usage.renderMinutes.limit)} دقیقه`}
      />
      <Meter
        tone="accent"
        label={
          <span className="flex items-center gap-1.5">
            <IconCoin size={16} /> توکن مصرف‌شده
          </span>
        }
        value={usage.tokens.spentThisPeriod}
        max={tokenTotal}
        detail={`${faNum(usage.tokens.spentThisPeriod)} مصرف · ${faNum(usage.tokens.available)} مانده`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span>
          {faNum(usage.exportsThisPeriod)} خروجی · تمدید {faDate(usage.periodEnd)}
        </span>
        {usage.plan === 'free' ? (
          <Link href="/billing" className="font-bold text-brand-600 dark:text-brand-300">
            ارتقای پلن
          </Link>
        ) : null}
      </div>
    </Card>
  );
}
