'use client';

/*
 * Phase-0 waitlist: phone (or email), name and role → POST /v1/waitlist. Captures UTM params and
 * `?ref=` from the landing URL; the success state shows the queue position and a share link.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { createGrowthApi, readReferralCode, rememberReferralCode, WAITLIST_ROLE_LABELS_FA, WAITLIST_ROLES, type WaitlistJoinResponse, type WaitlistRole } from '@/lib/api/growth';
import { formatPhoneInput, parsePhone, phoneError } from '../account/otp';
import { IconCheck, IconShare } from '../ui/icons';
import { CopyField, copyText } from '../ui/misc';
import { Alert, Button, Field, Input, Select } from '../ui/primitives';
import { waitlistShareLink } from './share';

export { waitlistShareLink };

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;

function readUtm(search: URLSearchParams): WaitlistUtm | undefined {
  const utm: WaitlistUtm = {};
  for (const k of UTM_KEYS) {
    const v = search.get(k)?.trim();
    if (v) utm[k] = v.slice(0, 100);
  }
  return Object.keys(utm).length ? utm : undefined;
}

type WaitlistUtm = Partial<Record<(typeof UTM_KEYS)[number], string>>;


export function WaitlistForm({ compact = false }: { compact?: boolean }) {
  const { client } = useAuth();
  const api = useMemo(() => createGrowthApi(client), [client]);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<WaitlistRole | ''>('');
  const [presale, setPresale] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WaitlistJoinResponse | null>(null);
  const [utm, setUtm] = useState<WaitlistUtm | undefined>(undefined);
  const [ref, setRef] = useState<string | null>(null);
  const [origin, setOrigin] = useState('https://tadvingari.ir');

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setUtm(readUtm(search));
    const r = search.get('ref');
    if (r) rememberReferralCode(r);
    setRef(r ?? readReferralCode());
    setOrigin(window.location.origin);
  }, []);

  const problem = phoneError(phone);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const p = parsePhone(phone);
    if (!p) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.joinWaitlist({
        phone: p,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(role ? { role } : {}),
        source: utm?.utm_source ?? 'landing',
        ...(utm ? { utm } : {}),
        ...(ref ? { referralCode: ref } : {}),
        ...(presale ? { presale: true } : {}),
      });
      setResult(r);
    } catch (err) {
      setError(isApiError(err) ? err.messageFa : 'ثبت‌نام انجام نشد؛ دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const link = waitlistShareLink(origin, ref);
    const shareText = 'تدوین‌گر: زیرنویس فارسی خودکار و قالب‌های نوروزی برای ریلز. من در لیست انتظار ثبت‌نام کردم؛ تو هم بیا!';
    return (
      <div className="flex flex-col gap-4" data-testid="waitlist-success" aria-live="polite">
        <div className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30">
            <IconCheck size={26} />
          </span>
          <div>
            <h3 className="text-lg font-black">{result.alreadyJoined ? 'شما در لیست هستید!' : 'به لیست انتظار پیوستید!'}</h3>
            {result.positionFa ? (
              <p className="text-sm text-fg-muted">
                نفر <span className="font-black text-brand-600 dark:text-brand-300">{result.positionFa}</span> لیست انتظار
              </p>
            ) : null}
          </div>
        </div>
        <p className="text-sm leading-7 text-fg-muted">{result.messageFa} دوستانتان را دعوت کنید تا زودتر شروع کنیم:</p>
        <CopyField value={link} label="کپی پیوند" testId="waitlist-share-link" />
        <div className="flex flex-wrap gap-2">
          <a className="inline-flex h-9 items-center rounded-[var(--radius-control)] bg-[#229ED9] px-3 text-sm font-bold text-white" target="_blank" rel="noopener noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`}>
            تلگرام
          </a>
          <a className="inline-flex h-9 items-center rounded-[var(--radius-control)] bg-[#25D366] px-3 text-sm font-bold text-white" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${link}`)}`}>
            واتس‌اپ
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              if (navigator.share) {
                await navigator.share({ title: 'تدوین‌گر', text: shareText, url: link }).catch(() => undefined);
              } else await copyText(`${shareText} ${link}`);
            }}
          >
            <IconShare size={16} />
            اشتراک‌گذاری
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-testid="waitlist-form">
      <div className={compact ? 'flex flex-col gap-3' : 'grid gap-3 sm:grid-cols-2'}>
        <Field label="شمارهٔ موبایل" htmlFor="wl-phone" error={touched && problem ? problem : null} className={compact ? undefined : 'sm:col-span-2'}>
          <Input
            id="wl-phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="۰۹۱۲ ۳۴۵ ۶۷۸۹"
            value={formatPhoneInput(phone)}
            onChange={(e) => setPhone(e.target.value)}
            onBlur={() => setTouched(true)}
            invalid={touched && Boolean(problem)}
            className="h-12 text-center text-lg font-bold tracking-wider"
          />
        </Field>
        <Field label="نام" htmlFor="wl-name" optional>
          <Input id="wl-name" autoComplete="name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="مثلاً سارا" />
        </Field>
        <Field label="چه کاری می‌کنید؟" htmlFor="wl-role" optional>
          <Select id="wl-role" value={role} onChange={(e) => setRole(e.target.value as WaitlistRole | '')}>
            <option value="">انتخاب کنید</option>
            {WAITLIST_ROLES.map((r) => (
              <option key={r} value={r}>
                {WAITLIST_ROLE_LABELS_FA[r]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm leading-6" htmlFor="wl-presale">
        <input id="wl-presale" type="checkbox" className="mt-1 size-4 accent-[var(--primary)]" checked={presale} onChange={(e) => setPresale(e.target.checked)} data-testid="waitlist-presale" />
        <span>
          آماده‌ام اشتراک حرفه‌ای را با تخفیف پیش‌خرید کنم
          <span className="block text-xs text-fg-muted">تعهدی ایجاد نمی‌کند؛ پیش از شروع نسخهٔ آزمایشی برای پیش‌خرید با شما تماس می‌گیریم.</span>
        </span>
      </label>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" variant="accent" size="lg" loading={busy} className="w-full">
        عضویت در لیست انتظار
      </Button>
      <p className="text-center text-xs text-fg-muted">فقط برای خبر شروع نسخهٔ آزمایشی پیامک می‌دهیم. بدون تبلیغ.</p>
    </form>
  );
}
