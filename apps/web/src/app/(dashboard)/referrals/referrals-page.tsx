'use client';

import { useState, type FormEvent } from 'react';
import { toEnglishDigits, toPersianDigits } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDate, faNum, toman } from '@/components/ui/format';
import { IconGift, IconInstagram, IconShare, IconUsers } from '@/components/ui/icons';
import { copyText, CopyField } from '@/components/ui/misc';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Skeleton, StatCard, type BadgeTone } from '@/components/ui/primitives';
import type { RefereeView } from '@/lib/api/growth';

const REFEREE_STATUS: Record<RefereeView['status'], { label: string; tone: BadgeTone }> = {
  pending: { label: 'در انتظار اولین خرید', tone: 'warning' },
  qualified: { label: 'واجد شرایط', tone: 'info' },
  rewarded: { label: 'پاداش گرفت', tone: 'success' },
  rejected: { label: 'نامعتبر', tone: 'danger' },
};

function Affiliate() {
  const apis = useApis();
  const { toast } = useFeedback();
  const res = useResource(() => apis.growth.affiliate(), [apis]);
  const [form, setForm] = useState({ displayName: '', instagramHandle: '', desiredCode: '' });
  const [busy, setBusy] = useState(false);

  if (res.loading && !res.data && !res.error) return <Skeleton className="h-40 w-full rounded-2xl" />;
  if (res.data) {
    const { affiliate: a, link, summary } = res.data;
    return (
      <Card className="flex flex-col gap-4 p-5">
        <CardHeader title="برنامهٔ همکاری در فروش (اینفلوئنسرها)" description={`${faNum(a.commissionPercent)}٪ پورسانت از پرداخت‌های کاربران معرفی‌شده تا ${faNum(a.commissionDays)} روز`} actions={<Badge tone={a.status === 'active' ? 'success' : 'warning'}>{a.status === 'active' ? 'فعال' : a.status === 'paused' ? 'متوقف' : 'پایان‌یافته'}</Badge>} />
        <CopyField value={link} label="کپی پیوند همکاری" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="ثبت‌نام" value={faNum(summary.signups)} />
          <StatCard label="کاربر پرداخت‌کننده" value={faNum(summary.payingReferees)} tone="accent" />
          <StatCard label="پورسانت در انتظار" value={toman(summary.commissions.pendingRial + summary.commissions.approvedRial)} tone="neutral" />
          <StatCard label="واریزشده" value={toman(summary.commissions.paidRial)} tone="success" />
        </div>
        {!a.ibanMasked ? <Alert tone="info">برای دریافت پورسانت، شمارهٔ شبا را از پشتیبانی یا تنظیمات حساب ثبت کنید.</Alert> : <p className="text-sm text-fg-muted">شبای ثبت‌شده: <span dir="ltr">{a.ibanMasked}</span></p>}
      </Card>
    );
  }

  const apply = async (e: FormEvent) => {
    e.preventDefault();
    if (form.displayName.trim().length < 2) return toast('نام نمایشی را وارد کنید.', 'error');
    setBusy(true);
    try {
      const r = await apis.growth.applyAffiliate({
        displayName: form.displayName.trim(),
        ...(form.instagramHandle.trim() ? { instagramHandle: form.instagramHandle.trim().replace(/^@/, '') } : {}),
        ...(form.desiredCode.trim() ? { desiredCode: toEnglishDigits(form.desiredCode.trim()) } : {}),
      });
      toast(r.messageFa, 'success');
      await res.reload();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <CardHeader title="اینفلوئنسر یا مدرس هستید؟" description="با کد اختصاصی، از هر پرداخت کاربرانی که معرفی می‌کنید پورسانت ریالی بگیرید." />
      <form onSubmit={apply} className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="نام نمایشی" htmlFor="aff-name">
          <Input id="aff-name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} maxLength={80} />
        </Field>
        <Field label="اینستاگرام" htmlFor="aff-ig" optional>
          <Input id="aff-ig" dir="ltr" value={form.instagramHandle} onChange={(e) => setForm({ ...form, instagramHandle: e.target.value })} placeholder="@handle" />
        </Field>
        <Field label="کد دلخواه" htmlFor="aff-code" optional>
          <Input id="aff-code" dir="ltr" value={form.desiredCode} onChange={(e) => setForm({ ...form, desiredCode: e.target.value })} placeholder="SARA" maxLength={20} />
        </Field>
        <div className="sm:col-span-3">
          <Button type="submit" loading={busy}>
            <IconInstagram size={16} /> درخواست همکاری
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ReferralsPage() {
  const apis = useApis();
  const info = useResource(() => apis.growth.referral(), [apis]);
  const referees = useResource(() => apis.growth.referees(), [apis]);
  const r = info.data;
  const shareText = r ? `با تدوین‌گر زیرنویس فارسی خودکار و ریلز حرفه‌ای بساز. با کد ${r.code} ثبت‌نام کن و ${toPersianDigits(r.rewards.refereeTokens)} توکن هدیه بگیر:` : '';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="دعوت از دوستان" description="دوستانتان را دعوت کنید؛ هر دو توکن هدیه می‌گیرید." />
      {info.error ? <Alert tone="danger">{info.error}</Alert> : null}
      <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-br from-accent-400 via-accent-500 to-rose-500 p-6 text-[#3b1d04] shadow-[var(--shadow-card)]">
        <div aria-hidden="true" className="absolute -end-10 -top-10 size-48 rounded-full bg-white/25 blur-2xl" />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-white/40">
              <IconGift size={28} />
            </span>
            <div>
              <h2 className="text-xl font-black">{r ? `${faNum(r.rewards.referrerTokens)} توکن برای شما، ${faNum(r.rewards.refereeTokens)} توکن برای دوستتان` : 'هدیهٔ دعوت'}</h2>
              <p className="mt-1 text-sm opacity-85">{r?.messageFa ?? 'پس از اولین خرید دوستتان، پاداش به کیف پولتان اضافه می‌شود.'}</p>
            </div>
          </div>
          {r ? (
            <div className="rounded-2xl bg-white/45 px-5 py-3 text-center">
              <p className="text-xs font-bold opacity-80">کد معرف شما</p>
              <p className="font-mono text-2xl font-black tracking-widest" dir="ltr" data-testid="referral-code">
                {r.code}
              </p>
            </div>
          ) : (
            <Skeleton className="h-16 w-40 bg-white/40" />
          )}
        </div>
      </div>

      {r ? (
        <Card className="flex flex-col gap-4 p-5">
          <CopyField value={r.link} label="کپی پیوند دعوت" testId="referral-link" />
          <div className="flex flex-wrap gap-2">
            <a className="inline-flex h-9 items-center rounded-[var(--radius-control)] bg-[#229ED9] px-3 text-sm font-bold text-white" target="_blank" rel="noopener noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(r.link)}&text=${encodeURIComponent(shareText)}`}>
              تلگرام
            </a>
            <a className="inline-flex h-9 items-center rounded-[var(--radius-control)] bg-[#25D366] px-3 text-sm font-bold text-white" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${r.link}`)}`}>
              واتس‌اپ
            </a>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                if (navigator.share) await navigator.share({ title: 'تدوین‌گر', text: shareText, url: r.link }).catch(() => undefined);
                else await copyText(`${shareText} ${r.link}`);
              }}
            >
              <IconShare size={16} /> اشتراک‌گذاری
            </Button>
          </div>
          <p className="text-xs text-fg-muted">توکن‌های پاداش {faNum(r.rewards.bonusExpiryDays)} روز اعتبار دارند.</p>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="ثبت‌نام با کد شما" value={r ? faNum(r.stats.signups) : '…'} icon={<IconUsers size={18} />} />
        <StatCard label="در انتظار" value={r ? faNum(r.stats.pending) : '…'} tone="neutral" />
        <StatCard label="پاداش‌گرفته" value={r ? faNum(r.stats.rewarded) : '…'} tone="success" />
        <StatCard label="توکن دریافتی" value={r ? faNum(r.stats.tokensEarned) : '…'} tone="accent" />
      </div>

      <Card className="p-5">
        <CardHeader title="دوستان دعوت‌شده" />
        {referees.data?.items.length ? (
          <ul className="mt-3 divide-y divide-border">
            {referees.data.items.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="font-bold">{x.name ?? 'کاربر جدید'}</p>
                  <p className="ltr-nums text-xs text-fg-muted" dir="ltr">
                    {x.phoneMasked}
                  </p>
                </div>
                <span className="text-xs text-fg-muted">{faDate(x.createdAt)}</span>
                <Badge tone={REFEREE_STATUS[x.status].tone}>{REFEREE_STATUS[x.status].label}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-fg-muted">هنوز کسی با کد شما ثبت‌نام نکرده است.</p>
        )}
      </Card>

      <Affiliate />
    </div>
  );
}
