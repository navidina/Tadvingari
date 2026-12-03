'use client';

import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  ASPECTS,
  OCCASION_LABELS_FA,
  OCCASIONS,
  TEMPLATE_CATEGORIES,
  TEMPLATE_CATEGORY_LABELS_FA,
  toEnglishDigits,
  type Aspect,
  type Occasion,
  type TemplateCategory,
} from '@tadvingari/shared';
import { useShell } from '@/components/account/dashboard-shell';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { ASPECT_LABELS_FA, faDate, faNum, toman } from '@/components/ui/format';
import { IconCoin, IconSearch, IconStore, IconUpload } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, LinkButton, PageHeader, Select, Skeleton, StatCard, Tabs, Textarea, type BadgeTone } from '@/components/ui/primitives';
import type { MarketplaceListing, MarketplaceStatus, PayoutStatus } from '@/lib/api/marketplace';
import { isValidSheba } from '@/components/account/validators';
import { StackTable } from '@/components/ui/stack-table';

export { isValidSheba };

type Tab = 'browse' | 'purchases' | 'designer';

const STATUS: Record<MarketplaceStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: 'پیش‌نویس', tone: 'neutral' },
  review: { label: 'در حال بررسی', tone: 'warning' },
  approved: { label: 'منتشرشده', tone: 'success' },
  rejected: { label: 'ردشده', tone: 'danger' },
  archived: { label: 'بایگانی', tone: 'neutral' },
};
const PAYOUT_STATUS: Record<PayoutStatus, { label: string; tone: BadgeTone }> = {
  requested: { label: 'درخواست‌شده', tone: 'warning' },
  approved: { label: 'تأییدشده', tone: 'info' },
  paid: { label: 'واریز شد', tone: 'success' },
  rejected: { label: 'رد شد', tone: 'danger' },
};

/** Validates an IR IBAN (شبا): IR + 24 digits with the ISO 7064 mod-97 checksum. */

function ListingCard({ t, onOpen }: { t: MarketplaceListing; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface text-start transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)]" data-testid="market-card">
        <div className="grid aspect-[4/5] place-items-center bg-gradient-to-br from-fuchsia-500 via-brand-600 to-[#1d0b4a] p-4 text-center">
          <span className="text-lg font-black leading-snug text-white">{t.meta.nameFa}</span>
        </div>
        <div className="flex flex-col gap-1 p-3">
          <p className="truncate text-sm font-bold">{t.meta.nameFa}</p>
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>{TEMPLATE_CATEGORY_LABELS_FA[t.meta.category]}</span>
            <span className="inline-flex items-center gap-1 font-bold text-accent-700 dark:text-accent-300">
              {t.priceTokens > 0 ? (
                <>
                  <IconCoin size={13} /> {faNum(t.priceTokens)}
                </>
              ) : (
                'رایگان'
              )}
            </span>
          </div>
          <p className="text-xs text-fg-muted">{faNum(t.salesCount)} فروش</p>
        </div>
      </button>
    </li>
  );
}

function Browse() {
  const apis = useApis();
  const { teamId } = useWorkspace();
  const { reloadWallet } = useShell();
  const { toast } = useFeedback();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<TemplateCategory | ''>('');
  const [openId, setOpenId] = useState<string | null>(params.get('item'));
  const [buying, setBuying] = useState(false);
  const list = useResource(() => apis.marketplace.browse({ q: query || undefined, category: category || undefined, limit: 48 }), [query, category, apis]);
  const detail = useResource(() => apis.marketplace.detail(openId ?? ''), [openId, apis], { enabled: Boolean(openId) });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row">
        <form
          role="search"
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <label htmlFor="mp-search" className="sr-only">
            جست‌وجو در بازارچه
          </label>
          <IconSearch size={17} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted" />
          <Input id="mp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجوی قالب طراحان" className="ps-9" />
        </form>
        <Select aria-label="دسته‌بندی" value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory | '')} className="sm:w-48">
          <option value="">همهٔ دسته‌ها</option>
          {TEMPLATE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {TEMPLATE_CATEGORY_LABELS_FA[c]}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? <Alert tone="danger">{list.error}</Alert> : null}
      {list.loading && !list.data ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i}>
              <Skeleton className="aspect-[4/5] w-full rounded-2xl" />
            </li>
          ))}
        </ul>
      ) : list.data?.items.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {list.data.items.map((t) => (
            <ListingCard key={t.id} t={t} onOpen={() => setOpenId(t.id)} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={<IconStore size={26} />} title="هنوز قالبی در بازارچه منتشر نشده" body="طراح هستید؟ از زبانهٔ «طراحان» اولین قالب را ثبت کنید." />
      )}

      <Modal open={Boolean(openId)} onClose={() => setOpenId(null)} title={detail.data?.meta.nameFa ?? 'قالب بازارچه'} description={detail.data?.meta.descriptionFa} size="md">
        {detail.data ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="brand">{TEMPLATE_CATEGORY_LABELS_FA[detail.data.meta.category]}</Badge>
              {detail.data.meta.occasion ? <Badge tone="accent">{OCCASION_LABELS_FA[detail.data.meta.occasion]}</Badge> : null}
              {detail.data.meta.aspects.map((a) => (
                <Badge key={a}>{ASPECT_LABELS_FA[a]}</Badge>
              ))}
            </div>
            <p className="text-sm text-fg-muted">{faNum(detail.data.salesCount)} بار خریداری شده · مدت {faNum(detail.data.meta.defaultDuration)} ثانیه</p>
            {detail.data.purchased || detail.data.priceTokens === 0 ? (
              <>
                <Alert tone="success">{detail.data.purchased ? 'این قالب را خریده‌اید.' : 'این قالب رایگان است.'} در کتابخانهٔ قالب و ویرایشگر در دسترس است.</Alert>
                <LinkButton href={`/templates?q=${encodeURIComponent(detail.data.meta.nameFa)}`}>رفتن به کتابخانهٔ قالب</LinkButton>
              </>
            ) : (
              <Button
                size="lg"
                variant="accent"
                loading={buying}
                onClick={async () => {
                  setBuying(true);
                  try {
                    const r = await apis.marketplace.purchase(teamId, detail.data!.id);
                    toast(`قالب خریداری شد. موجودی: ${faNum(r.balanceAfter)} توکن`, 'success');
                    void reloadWallet();
                    await detail.reload();
                  } catch (err) {
                    toast(errorText(err), 'error');
                  } finally {
                    setBuying(false);
                  }
                }}
              >
                <IconCoin size={18} /> خرید با {faNum(detail.data.priceTokens)} توکن
              </Button>
            )}
          </div>
        ) : detail.error ? (
          <Alert tone="danger">{detail.error}</Alert>
        ) : (
          <Skeleton className="h-32 w-full" />
        )}
      </Modal>
    </div>
  );
}

function Purchases() {
  const apis = useApis();
  const res = useResource(() => apis.marketplace.purchases(), [apis]);
  if (res.error) return <Alert tone="danger">{res.error}</Alert>;
  if (!res.data) return <Skeleton className="h-32 w-full" />;
  if (!res.data.items.length) return <EmptyState icon={<IconStore size={26} />} title="هنوز قالبی نخریده‌اید" />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {res.data.items.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
          <div>
            <p className="font-bold">{p.template.meta.nameFa}</p>
            <p className="text-xs text-fg-muted">
              {faDate(p.createdAt)} · {faNum(p.priceTokens)} توکن
            </p>
          </div>
          <LinkButton size="sm" variant="outline" href={`/templates?q=${encodeURIComponent(p.template.meta.nameFa)}`}>
            استفاده
          </LinkButton>
        </li>
      ))}
    </ul>
  );
}

function SubmitForm({ onDone }: { onDone: () => void }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const [f, setF] = useState({ slug: '', nameFa: '', descriptionFa: '', kind: 'scene' as 'scene' | 'motion', category: 'occasion' as TemplateCategory, occasion: '' as Occasion | '', tags: '', duration: '8', price: '20', source: '' });
  const [aspects, setAspects] = useState<Aspect[]>(['9:16']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const slug = f.slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,48}$/.test(slug)) return setError('شناسه فقط حروف کوچک لاتین، عدد و خط تیره (۳ تا ۴۹ کاراکتر).');
    if (f.nameFa.trim().length < 2) return setError('نام قالب را بنویسید.');
    if (!aspects.length) return setError('حداقل یک ابعاد انتخاب کنید.');
    if (!f.source.trim()) return setError('فایل HTML قالب (HyperFrames) را بارگذاری کنید.');
    setBusy(true);
    setError(null);
    try {
      await apis.marketplace.submit({
        slug,
        priceTokens: Number(toEnglishDigits(f.price)) || 0,
        sourceHtml: f.source,
        meta: {
          kind: f.kind,
          category: f.category,
          ...(f.occasion ? { occasion: f.occasion } : {}),
          nameFa: f.nameFa.trim(),
          descriptionFa: f.descriptionFa.trim(),
          tags: f.tags.split(/[,،]/).map((t) => t.trim()).filter(Boolean).slice(0, 30),
          premium: false,
          aspects,
          params: [],
          defaultDuration: Number(toEnglishDigits(f.duration)) || 8,
        },
      });
      toast('قالب برای بررسی ارسال شد.', 'success');
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" data-testid="market-submit">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="نام قالب" htmlFor="mp-name">
          <Input id="mp-name" value={f.nameFa} onChange={set('nameFa')} maxLength={80} />
        </Field>
        <Field label="شناسهٔ لاتین" htmlFor="mp-slug" hint="مثلاً nowruz-cafe-greeting">
          <Input id="mp-slug" dir="ltr" value={f.slug} onChange={set('slug')} maxLength={49} />
        </Field>
        <Field label="توضیح" htmlFor="mp-desc" className="sm:col-span-2">
          <Textarea id="mp-desc" rows={2} value={f.descriptionFa} onChange={set('descriptionFa')} maxLength={500} />
        </Field>
        <Field label="نوع" htmlFor="mp-kind">
          <Select id="mp-kind" value={f.kind} onChange={set('kind')}>
            <option value="scene">صحنهٔ کامل</option>
            <option value="motion">متن متحرک</option>
          </Select>
        </Field>
        <Field label="دسته‌بندی" htmlFor="mp-cat">
          <Select id="mp-cat" value={f.category} onChange={set('category')}>
            {TEMPLATE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {TEMPLATE_CATEGORY_LABELS_FA[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="مناسبت" htmlFor="mp-occ" optional>
          <Select id="mp-occ" value={f.occasion} onChange={set('occasion')}>
            <option value="">بدون مناسبت</option>
            {OCCASIONS.map((o) => (
              <option key={o} value={o}>
                {OCCASION_LABELS_FA[o]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="برچسب‌ها" htmlFor="mp-tags" hint="با ویرگول جدا کنید" optional>
          <Input id="mp-tags" value={f.tags} onChange={set('tags')} />
        </Field>
        <Field label="مدت (ثانیه)" htmlFor="mp-dur">
          <Input id="mp-dur" inputMode="numeric" value={f.duration} onChange={set('duration')} />
        </Field>
        <Field label="قیمت (توکن)" htmlFor="mp-price" hint="۰ تا ۱۰۰۰؛ سهم طراح پس از فروش به ریال محاسبه می‌شود">
          <Input id="mp-price" inputMode="numeric" value={f.price} onChange={set('price')} />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-bold">ابعاد پشتیبانی‌شده</legend>
        <div className="flex flex-wrap gap-3">
          {ASPECTS.map((a) => (
            <label key={a} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={aspects.includes(a)} onChange={(e) => setAspects((x) => (e.target.checked ? [...x, a] : x.filter((y) => y !== a)))} />
              {ASPECT_LABELS_FA[a]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-border p-4 text-sm hover:border-brand-400">
        <IconUpload size={22} className="text-brand-600" />
        <span className="flex-1">{f.source ? `فایل قالب بارگذاری شد (${faNum(Math.round(f.source.length / 1024))} کیلوبایت)` : 'فایل HTML قالب (HyperFrames، حداکثر ۲۵۶ کیلوبایت)'}</span>
        <input
          type="file"
          accept=".html,text/html"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 256 * 1024) return setError('حجم فایل بیش از ۲۵۶ کیلوبایت است.');
            setF((x) => ({ ...x, source: '' }));
            const text = await file.text();
            setF((x) => ({ ...x, source: text }));
          }}
        />
      </label>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" loading={busy}>
        ارسال برای بررسی
      </Button>
    </form>
  );
}

function Designer() {
  const apis = useApis();
  const { toast } = useFeedback();
  const mine = useResource(() => apis.marketplace.mine(), [apis]);
  const earnings = useResource(() => apis.marketplace.earnings(), [apis]);
  const payouts = useResource(() => apis.marketplace.payouts(), [apis]);
  const [submitting, setSubmitting] = useState(false);
  const [payout, setPayout] = useState(false);
  const [iban, setIban] = useState('');
  const [holder, setHolder] = useState('');
  const [busy, setBusy] = useState(false);
  const s = earnings.data?.summary;
  const canPayout = s ? s.availableRial >= s.minPayoutRial && s.availableRial > 0 : false;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="قابل برداشت" value={s ? toman(s.availableRial) : '…'} tone="success" />
        <StatCard label="در انتظار تسویه" value={s ? toman(s.pendingRial) : '…'} hint="پس از پایان دورهٔ نگهداری" />
        <StatCard label="واریزشده" value={s ? toman(s.paidRial) : '…'} tone="neutral" />
        <StatCard label="تعداد فروش" value={s ? faNum(s.sales) : '…'} tone="accent" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setSubmitting(true)}>
          <IconUpload size={16} /> ثبت قالب جدید
        </Button>
        <Button variant="outline" disabled={!canPayout} onClick={() => setPayout(true)}>
          درخواست تسویه
        </Button>
        {s && !canPayout ? <span className="self-center text-xs text-fg-muted">حداقل مبلغ تسویه {toman(s.minPayoutRial)}</span> : null}
      </div>

      <Card className="p-5">
        <CardHeader title="قالب‌های من" />
        {mine.data?.items.length ? (
          <TableWrap className="mt-3">
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>نام</th>
                  <th className={thClass}>وضعیت</th>
                  <th className={thClass}>قیمت</th>
                  <th className={thClass}>فروش</th>
                  <th className={thClass}>سهم شما</th>
                </tr>
              </thead>
              <tbody>
                {mine.data.items.map((t) => (
                  <tr key={t.id}>
                    <td className={tdClass}>
                      <div className="font-bold">{t.meta.nameFa}</div>
                      {t.status === 'rejected' && t.rejectionReason ? <div className="max-w-xs whitespace-normal text-xs text-danger">{t.rejectionReason}</div> : null}
                    </td>
                    <td className={tdClass}>
                      <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
                    </td>
                    <td className={tdClass}>{faNum(t.priceTokens)} توکن</td>
                    <td className={tdClass}>{faNum(t.salesCount)}</td>
                    <td className={tdClass}>{faNum(t.authorSharePercent)}٪</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : mine.data ? (
          <p className="mt-3 text-sm text-fg-muted">هنوز قالبی ثبت نکرده‌اید. قالب‌های مناسبتی و فروشگاهی بیشترین فروش را دارند.</p>
        ) : (
          <Skeleton className="mt-3 h-24" />
        )}
      </Card>

      {payouts.data?.items.length ? (
        <Card className="p-5">
          <CardHeader title="درخواست‌های تسویه" />
          <ul className="mt-3 flex flex-col gap-2">
            {payouts.data.items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-muted/60 px-3 py-2 text-sm">
                <span className="font-bold">{toman(p.amountRial)}</span>
                <span className="text-fg-muted">{faDate(p.createdAt)}</span>
                <Badge tone={PAYOUT_STATUS[p.status].tone}>{PAYOUT_STATUS[p.status].label}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Modal open={submitting} onClose={() => setSubmitting(false)} title="ثبت قالب در بازارچه" description="پس از بررسی محتوا و کیفیت، قالب منتشر می‌شود." size="lg">
        <SubmitForm
          onDone={() => {
            setSubmitting(false);
            void mine.reload();
          }}
        />
      </Modal>
      <Modal open={payout} onClose={() => setPayout(false)} title="درخواست تسویه" size="sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!isValidSheba(iban)) return toast('شمارهٔ شبا معتبر نیست.', 'error');
            setBusy(true);
            try {
              const normalized = toEnglishDigits(iban).replace(/[\s-]/g, '').toUpperCase();
              await apis.marketplace.requestPayout(normalized.startsWith('IR') ? normalized : `IR${normalized}`, holder.trim());
              toast('درخواست تسویه ثبت شد.', 'success');
              setPayout(false);
              void payouts.reload();
              void earnings.reload();
            } catch (err) {
              toast(errorText(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-sm text-fg-muted">مبلغ قابل برداشت: {s ? toman(s.availableRial) : '…'}</p>
          <Field label="شمارهٔ شبا" htmlFor="sheba">
            <Input id="sheba" dir="ltr" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="IR000000000000000000000000" />
          </Field>
          <Field label="نام صاحب حساب" htmlFor="holder">
            <Input id="holder" value={holder} onChange={(e) => setHolder(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy}>
            ثبت درخواست
          </Button>
        </form>
      </Modal>
    </div>
  );
}

export function MarketplacePage() {
  const params = useSearchParams();
  const initial = params.get('tab');
  const [tab, setTab] = useState<Tab>(initial === 'designer' || initial === 'purchases' ? initial : 'browse');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="بازارچهٔ قالب" description="قالب‌های طراحان ایرانی را بخرید، یا قالب خودتان را بفروشید و درآمد ریالی بگیرید." />
      <Tabs
        label="بخش بازارچه"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'browse', label: 'مرور قالب‌ها' },
          { value: 'purchases', label: 'خریدهای من' },
          { value: 'designer', label: 'پنل طراحان' },
        ]}
      />
      {tab === 'browse' ? <Browse /> : tab === 'purchases' ? <Purchases /> : <Designer />}
    </div>
  );
}
