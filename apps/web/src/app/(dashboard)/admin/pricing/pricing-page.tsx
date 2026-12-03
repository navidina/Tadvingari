'use client';

import { useMemo, useState } from 'react';
import { applyDrafts, isPriceKey, parseDraftNumber, previewPricing, type PriceKey } from '@/components/admin/pricing-preview';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDate, faDateTime, faNum, faPercent, toman, tomanNumber } from '@/components/ui/format';
import { IconCoin } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Skeleton, Textarea } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { PricingConfigKey, TokenPricing } from '@/lib/api/admin';
import { StackTable } from '@/components/ui/stack-table';

const PRICE_ORDER: PriceKey[] = ['fx_rate_rial_per_usd', 'fx_buffer', 'margin', 'token_cost_usd'];
const PRICE_HINTS: Record<PriceKey, string> = {
  fx_rate_rial_per_usd: 'نرخ آزاد دلار به ریال',
  fx_buffer: 'مثلاً ۰٫۱۵ یعنی ۱۵٪ حاشیهٔ نوسان',
  margin: 'ضریب روی هزینه؛ ۲٫۵ ≈ ۶۰٪ حاشیهٔ ناخالص',
  token_cost_usd: 'میانگین هزینهٔ ارائه‌دهنده برای هر توکن',
};

function currentValue(key: PriceKey, p: TokenPricing): number {
  return key === 'fx_rate_rial_per_usd' ? p.fxRate : key === 'fx_buffer' ? p.fxBuffer : key === 'margin' ? p.margin : p.costUsdPerToken;
}

function OtherKey({ k, onSaved }: { k: PricingConfigKey; onSaved: () => void }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const isObject = k.value !== null && typeof k.value === 'object';
  const [draft, setDraft] = useState(k.value === null ? '' : isObject ? JSON.stringify(k.value, null, 2) : String(k.value));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    let value: unknown;
    if (isObject || draft.trim().startsWith('{')) {
      try {
        value = JSON.parse(draft);
      } catch {
        return toast('JSON معتبر نیست.', 'error');
      }
    } else {
      const n = parseDraftNumber(draft);
      if (n === null) return toast('عدد معتبر وارد کنید.', 'error');
      value = n;
    }
    setBusy(true);
    try {
      await apis.admin.setPricing(k.key, value);
      toast(`«${k.labelFa}» ذخیره شد.`, 'success');
      onSaved();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`cfg-${k.key}`} className="text-sm font-bold">
          {k.labelFa}
        </label>
        <code className="text-[0.7rem] text-fg-muted" dir="ltr">
          {k.key}
        </code>
      </div>
      <div className="flex items-start gap-2">
        {isObject ? (
          <Textarea id={`cfg-${k.key}`} dir="ltr" rows={5} value={draft} onChange={(e) => setDraft(e.target.value)} className="font-mono text-xs" />
        ) : (
          <Input id={`cfg-${k.key}`} dir="ltr" value={draft} placeholder="پیش‌فرض" onChange={(e) => setDraft(e.target.value)} className="h-9" />
        )}
        <Button size="sm" variant="outline" onClick={save} loading={busy}>
          ذخیره
        </Button>
      </div>
    </li>
  );
}

/** Banner: is the monthly token-price review due? One click records the sign-off. */
function ReviewCadence({ onReviewed }: { onReviewed: () => void }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const review = useResource(() => apis.admin.pricingReview(), [apis]);
  const [busy, setBusy] = useState(false);
  const r = review.data?.review;
  if (!r) return null;
  const below = r.opsBelowTarget.length ? ` · زیر حاشیهٔ هدف: ${r.opsBelowTarget.join('، ')}` : '';
  const text = r.lastReviewedAt
    ? `آخرین بازبینی ${faNum(r.daysSince ?? 0)} روز پیش (${faDate(r.lastReviewedAt)})${below}`
    : `نرخ‌ها هنوز بازبینی نشده‌اند${below}`;
  return (
    <Alert
      tone={r.due ? 'warning' : 'success'}
      action={
        <Button
          size="sm"
          variant={r.due ? 'primary' : 'outline'}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await apis.admin.acknowledgePricingReview();
              toast('بازبینی ماهانه ثبت شد.', 'success');
              await review.reload();
              onReviewed();
            } catch (err) {
              toast(errorText(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          نرخ‌ها را بازبینی کردم
        </Button>
      }
    >
      <span data-testid="pricing-review-cadence">
        {r.due ? 'بازبینی ماهانهٔ نرخ توکن (نرخ ارز، بافر نوسان، حاشیه) سررسید شده است. ' : 'بازبینی ماهانهٔ نرخ‌ها به‌روز است. '}
        {text}
      </span>
    </Alert>
  );
}

export function PricingPage() {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const res = useResource(() => apis.admin.pricing(), [apis]);
  const history = useResource(() => apis.admin.pricingHistory(), [apis]);
  const [drafts, setDrafts] = useState<Partial<Record<PriceKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const current = res.data?.tokenPricing;

  const base = useMemo(() => (current ? { costUsdPerToken: current.costUsdPerToken, fxRate: current.fxRate, fxBuffer: current.fxBuffer, margin: current.margin } : null), [current]);
  const draftInput = base ? applyDrafts(base, drafts) : null;
  const before = base ? previewPricing(base) : null;
  const after = draftInput ? previewPricing(draftInput) : null;
  const changed = PRICE_ORDER.filter((k) => drafts[k] !== undefined && base && parseDraftNumber(drafts[k] ?? '') !== null && parseDraftNumber(drafts[k] ?? '') !== currentValue(k, current!));
  const invalid = PRICE_ORDER.filter((k) => drafts[k] !== undefined && drafts[k] !== '' && parseDraftNumber(drafts[k] ?? '') === null);

  const saveAll = async () => {
    if (!after || !before || !changed.length) return;
    const ok = await confirm({
      title: 'اعمال قیمت جدید توکن؟',
      body: `قیمت هر توکن از ${toman(before.pricePerTokenRial)} به ${toman(after.pricePerTokenRial)} تغییر می‌کند و بسته‌ها بازقیمت‌گذاری می‌شوند.`,
      confirmLabel: 'اعمال',
    });
    if (!ok) return;
    setSaving(true);
    try {
      let repriced = 0;
      for (const key of changed) {
        const r = await apis.admin.setPricing(key, parseDraftNumber(drafts[key] ?? ''));
        repriced = r.packagesRepriced;
      }
      toast(`قیمت‌گذاری به‌روز شد؛ ${faNum(repriced)} بسته بازقیمت‌گذاری شد.`, 'success');
      setDrafts({});
      await Promise.all([res.reload(), history.reload()]);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={<Badge tone="danger">مدیریت</Badge>} title="پیکربندی قیمت‌گذاری" description="قیمت توکن = هزینهٔ دلاری × نرخ ارز × (۱ + بافر) × ضریب سود، گرد به ۱۰ ریال" />
      {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
      <ReviewCadence key={history.data?.items[0]?.changedAt ?? 'none'} onReviewed={() => void history.reload()} />
      {!current || !before || !after ? (
        <Skeleton className="h-72 w-full rounded-2xl" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card className="flex flex-col gap-5 p-5">
            <CardHeader title="ورودی‌های قیمت توکن" />
            <div className="grid gap-4 sm:grid-cols-2">
              {PRICE_ORDER.map((key) => {
                const label = res.data?.keys.find((k) => k.key === key)?.labelFa ?? key;
                const draft = drafts[key];
                const bad = draft !== undefined && draft !== '' && parseDraftNumber(draft) === null;
                return (
                  <Field key={key} label={label} htmlFor={`price-${key}`} hint={PRICE_HINTS[key]} error={bad ? 'عدد معتبر نیست.' : null}>
                    <Input
                      id={`price-${key}`}
                      dir="ltr"
                      inputMode="decimal"
                      value={draft ?? String(currentValue(key, current))}
                      onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                      invalid={bad}
                      className={cn(changed.includes(key) && 'border-accent-400 ring-2 ring-accent-200 dark:ring-accent-900')}
                    />
                  </Field>
                );
              })}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {Object.keys(drafts).length ? (
                <Button variant="ghost" onClick={() => setDrafts({})}>
                  بازنشانی
                </Button>
              ) : null}
              <Button onClick={saveAll} loading={saving} disabled={!changed.length || invalid.length > 0} data-testid="pricing-save">
                ذخیرهٔ تغییرات ({faNum(changed.length)})
              </Button>
            </div>
          </Card>

          <Card className="flex flex-col gap-4 p-5 lg:sticky lg:top-24 lg:self-start" data-testid="pricing-preview">
            <p className="flex items-center gap-2 text-sm font-bold text-fg-muted">
              <IconCoin size={18} /> پیش‌نمایش زنده
            </p>
            <div>
              <p className="text-xs text-fg-muted">قیمت هر توکن</p>
              <p className="text-3xl font-black" data-testid="pricing-preview-price">
                {faNum(after.pricePerTokenRial)} <span className="text-base font-bold text-fg-muted">ریال</span>
              </p>
              {after.pricePerTokenRial !== before.pricePerTokenRial ? (
                <p className="mt-1 text-sm">
                  <span className="text-fg-muted line-through">{faNum(before.pricePerTokenRial)}</span>{' '}
                  <Badge tone={after.pricePerTokenRial > before.pricePerTokenRial ? 'warning' : 'success'}>
                    {after.pricePerTokenRial > before.pricePerTokenRial ? '+' : '−'}
                    {faPercent(Math.abs(after.pricePerTokenRial / before.pricePerTokenRial - 1), 1)}
                  </Badge>
                </p>
              ) : (
                <p className="mt-1 text-xs text-fg-muted">قیمت فعلی: {faNum(current.pricePerTokenRial)} ریال</p>
              )}
            </div>
            <div className="flex items-center justify-between rounded-xl bg-surface-muted/70 px-3 py-2 text-sm">
              <span>حاشیهٔ ناخالص</span>
              <Badge tone={after.grossMargin >= 0.6 ? 'success' : 'danger'}>{faPercent(after.grossMargin, 1)}</Badge>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-fg-muted">
                  <th className="pb-1 text-start font-medium">بسته</th>
                  <th className="pb-1 text-start font-medium">فعلی</th>
                  <th className="pb-1 text-start font-medium">جدید (تومان)</th>
                </tr>
              </thead>
              <tbody>
                {after.packages.map((p, i) => (
                  <tr key={p.id} className="border-t border-border/60">
                    <td className="py-1.5">
                      {p.nameFa} <span className="text-xs text-fg-muted">({faNum(p.tokens)})</span>
                    </td>
                    <td className="py-1.5 text-fg-muted">{tomanNumber(before.packages[i]?.priceRial ?? 0)}</td>
                    <td className="py-1.5 font-bold">{tomanNumber(p.priceRial)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {res.data ? (
        <Card className="p-5">
          <CardHeader title="سایر تنظیمات اقتصادی" description="هزینهٔ توکنی عملیات، سهم طراحان، مالیات و پاداش‌ها" />
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {res.data.keys
              .filter((k) => !isPriceKey(k.key))
              .map((k) => (
                <OtherKey key={`${k.key}-${JSON.stringify(k.value)}`} k={k} onSaved={() => void Promise.all([res.reload(), history.reload()])} />
              ))}
          </ul>
        </Card>
      ) : null}

      <Card className="p-5">
        <CardHeader title="تاریخچهٔ تغییرات" />
        {history.data?.items.length ? (
          <TableWrap className="mt-3">
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>کلید</th>
                  <th className={thClass}>قبلی</th>
                  <th className={thClass}>جدید</th>
                  <th className={thClass}>زمان</th>
                </tr>
              </thead>
              <tbody>
                {history.data.items.map((h) => (
                  <tr key={h.id} data-testid="pricing-history-row">
                    <td className={tdClass}>
                      <code dir="ltr" className="text-xs">
                        {h.key}
                      </code>
                    </td>
                    <td className={cn(tdClass, 'max-w-[10rem] truncate text-fg-muted')} dir="ltr">
                      {JSON.stringify(h.previousValue) ?? '—'}
                    </td>
                    <td className={cn(tdClass, 'max-w-[10rem] truncate font-bold')} dir="ltr">
                      {JSON.stringify(h.value)}
                    </td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{faDateTime(h.changedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : (
          <p className="mt-3 text-sm text-fg-muted">هنوز تغییری ثبت نشده است.</p>
        )}
      </Card>
    </div>
  );
}
