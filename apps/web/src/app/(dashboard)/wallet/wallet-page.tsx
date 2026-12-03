'use client';

import { useState } from 'react';
import { WALLET_TX_LABELS_FA, type TokenLotSource, type TokenPackageDto, type WalletTxType } from '@tadvingari/shared';
import { useShell } from '@/components/account/dashboard-shell';
import { useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { PackageCard, TokenCostTable } from '@/components/billing/catalog';
import { CheckoutModal, type CheckoutItem } from '@/components/billing/checkout';
import { daysUntil, faDate, faDateTime, faNum, signedTokens } from '@/components/ui/format';
import { IconClock, IconCoin, IconReceipt } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Skeleton, Tabs } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { WalletTransactionView } from '@/lib/api/billing';
import { StackTable } from '@/components/ui/stack-table';

type TxFilter = 'all' | 'in' | 'out';
const IN_TYPES: WalletTxType[] = ['purchase', 'grant', 'subscription_grant', 'refund', 'referral_bonus', 'marketplace_sale', 'adjust', 'release'];
const OUT_TYPES: WalletTxType[] = ['settle', 'reserve', 'expire', 'marketplace_payout'];

export function WalletPage() {
  const apis = useApis();
  const { teamId, team } = useWorkspace();
  const { wallet: shellWallet, reloadWallet } = useShell();
  const wallet = useResource(() => apis.billing.wallet(teamId), [teamId, apis]);
  const packages = useResource(() => apis.billing.packages(), [apis]);
  const pricing = useResource(() => apis.billing.pricing(), [apis]);
  const [filter, setFilter] = useState<TxFilter>('all');
  const [extra, setExtra] = useState<WalletTransactionView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const txTypes = filter === 'in' ? IN_TYPES : filter === 'out' ? OUT_TYPES : undefined;
  const tx = useResource(async () => {
    const page = await apis.billing.transactions(teamId, { limit: 20, type: txTypes });
    setExtra([]);
    setCursor(page.nextCursor);
    return page.items;
  }, [teamId, filter, apis]);
  const [checkout, setCheckout] = useState<CheckoutItem | null>(null);

  const w = wallet.data ?? shellWallet;
  const sources = Object.entries(w && 'bySource' in w ? w.bySource : {}).filter(([, v]) => (v ?? 0) > 0) as [TokenLotSource, number][];
  const rows = [...(tx.data ?? []), ...extra];
  const expiryDays = w?.nextExpiry ? daysUntil(w.nextExpiry.expiresAt) : null;

  const buy = (pkg: TokenPackageDto) =>
    setCheckout({
      title: `بستهٔ ${pkg.nameFa} — ${faNum(pkg.tokens)} توکن`,
      detail: `${team ? `کیف پول تیم «${team.name}»` : 'کیف پول شخصی'} · اعتبار ${faNum(pkg.expiresInDays)} روز`,
      amountRial: pkg.priceRial,
      start: (buyer) => apis.billing.buyPackage(teamId, pkg.id, buyer),
    });

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="کیف پول توکن" description={team ? `کیف پول مشترک تیم «${team.name}»` : 'توکن برای زیرنویس خودکار، کارگردان هوشمند و دیگر کارهای هوش مصنوعی.'} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-br from-[#2a1170] via-brand-700 to-brand-500 p-6 text-white shadow-[var(--shadow-card)]">
          <div aria-hidden="true" className="absolute -end-10 -top-16 size-56 rounded-full bg-accent-400/30 blur-3xl" />
          <p className="relative flex items-center gap-2 text-sm text-white/80">
            <IconCoin size={18} /> موجودی قابل استفاده
          </p>
          {w ? (
            <p className="relative mt-2 text-5xl font-black tracking-tight" data-testid="wallet-balance">
              {faNum(w.available)} <span className="text-lg font-bold text-white/80">توکن</span>
            </p>
          ) : (
            <Skeleton className="relative mt-3 h-12 w-40 bg-white/20" />
          )}
          {w ? (
            <div className="relative mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/85">
              <span>کل موجودی: {faNum(w.balance)}</span>
              {w.reserved > 0 ? <span>رزرو برای کارهای در جریان: {faNum(w.reserved)}</span> : null}
            </div>
          ) : null}
          <Button variant="accent" className="relative mt-6" onClick={() => document.getElementById('packages')?.scrollIntoView({ behavior: 'smooth' })}>
            خرید توکن
          </Button>
        </div>

        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-black">جزئیات اعتبار</h2>
          {w?.nextExpiry ? (
            <div className={cn('flex items-start gap-3 rounded-xl p-3', expiryDays !== null && expiryDays <= 14 ? 'bg-amber-50 dark:bg-amber-900/20' : 'bg-surface-muted/70')}>
              <IconClock size={20} className="mt-0.5 shrink-0 text-amber-600" />
              <div className="text-sm">
                <p className="font-bold">
                  {faNum(w.nextExpiry.tokens)} توکن تا {faDate(w.nextExpiry.expiresAt)} منقضی می‌شود
                </p>
                <p className="text-fg-muted">{expiryDays !== null && expiryDays >= 0 ? `${faNum(expiryDays)} روز دیگر` : ''} — اول توکن‌های زودانقضا مصرف می‌شوند.</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-fg-muted">توکنی در آستانهٔ انقضا ندارید.</p>
          )}
          {sources.length ? (
            <ul className="flex flex-col gap-2 text-sm">
              {sources.map(([src, n]) => (
                <li key={src} className="flex items-center justify-between border-b border-border/60 pb-2 last:border-0">
                  <span className="text-fg-muted">{WALLET_TX_LABELS_FA[src]}</span>
                  <span className="font-bold">{faNum(n)} توکن</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>

      <section id="packages" className="scroll-mt-24">
        <h2 className="text-lg font-black">بسته‌های توکن</h2>
        <p className="mt-1 text-sm text-fg-muted">هرچه بستهٔ بزرگ‌تری بخرید، هر توکن ارزان‌تر می‌شود. پرداخت با تمام کارت‌های عضو شتاب.</p>
        {packages.error ? <Alert tone="danger" className="mt-4">{packages.error}</Alert> : null}
        <div className="mt-4 grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {packages.data
            ? packages.data.items.map((pkg, i, all) => (
                <PackageCard
                  key={pkg.id}
                  pkg={pkg}
                  best={i === all.length - 2}
                  action={
                    <Button className="w-full" variant={i === all.length - 2 ? 'accent' : 'outline'} onClick={() => buy(pkg)} data-testid={`buy-${pkg.id}`}>
                      خرید
                    </Button>
                  }
                />
              ))
            : Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-64 rounded-[1.25rem]" />)}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="min-w-0 p-5">
          <CardHeader
            title="تاریخچهٔ تراکنش‌ها"
            actions={
              <Tabs
                label="نوع تراکنش"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'همه' },
                  { value: 'in', label: 'واریز' },
                  { value: 'out', label: 'مصرف' },
                ]}
              />
            }
          />
          {tx.error ? <Alert tone="danger">{tx.error}</Alert> : null}
          {tx.loading && !tx.data ? (
            <Skeleton className="mt-4 h-48 w-full" />
          ) : rows.length ? (
            <TableWrap className="mt-4">
              <StackTable>
                <thead>
                  <tr>
                    <th className={thClass}>نوع</th>
                    <th className={thClass}>مقدار</th>
                    <th className={thClass}>مانده</th>
                    <th className={thClass}>تاریخ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} data-testid="wallet-tx">
                      <td className={tdClass}>
                        <div className="font-medium">{t.typeLabelFa}</div>
                        {t.descriptionFa ? <div className="max-w-[16rem] truncate text-xs text-fg-muted">{t.descriptionFa}</div> : null}
                      </td>
                      <td className={tdClass}>
                        <span className={cn('font-bold', t.amount > 0 ? 'text-emerald-600 dark:text-emerald-400' : t.amount < 0 ? 'text-danger' : 'text-fg-muted')}>{t.amount === 0 && t.reservedDelta ? `${signedTokens(-t.reservedDelta)} (رزرو)` : signedTokens(t.amount)}</span>
                        {t.expiresAt ? <div className="text-xs text-fg-muted">انقضا {faDate(t.expiresAt)}</div> : null}
                      </td>
                      <td className={tdClass}>{faNum(t.balanceAfter)}</td>
                      <td className={cn(tdClass, 'text-fg-muted')}>{faDateTime(t.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </StackTable>
            </TableWrap>
          ) : (
            <EmptyState className="mt-4" icon={<IconReceipt size={24} />} title="تراکنشی ثبت نشده است" />
          )}
          {cursor ? (
            <div className="mt-4 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                loading={moreBusy}
                onClick={async () => {
                  setMoreBusy(true);
                  try {
                    const page = await apis.billing.transactions(teamId, { cursor, limit: 20, type: txTypes });
                    setExtra((e) => [...e, ...page.items]);
                    setCursor(page.nextCursor);
                  } finally {
                    setMoreBusy(false);
                  }
                }}
              >
                موارد بیشتر
              </Button>
            </div>
          ) : null}
        </Card>
        <div>
          <h2 className="mb-3 flex items-center gap-2 font-black">
            مصرف توکن هر کار <Badge tone="success">تدوین رایگان</Badge>
          </h2>
          <TokenCostTable ops={pricing.data?.ops} />
        </div>
      </div>

      <CheckoutModal
        item={checkout}
        onClose={() => {
          setCheckout(null);
          void reloadWallet();
        }}
      />
    </div>
  );
}
