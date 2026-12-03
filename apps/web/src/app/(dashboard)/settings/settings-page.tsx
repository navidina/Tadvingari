'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { PLANS } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { LegalInfoForm } from '@/components/billing/legal-form';
import { faDate, faDateTime } from '@/components/ui/format';
import { IconGlobe, IconLogout } from '@/components/ui/icons';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, Field, Input, KeyValue, PageHeader, Skeleton, Textarea } from '@/components/ui/primitives';
import { ThemeToggle } from '@/components/theme-toggle';
import { describeUserAgent } from '@/lib/api/account';
import { useAuth } from '@/lib/auth-context';

function Profile() {
  const apis = useApis();
  const { user, reload } = useAuth();
  const { toast } = useFeedback();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const em = email.trim();
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('ایمیل معتبر نیست.');
    setBusy(true);
    setError(null);
    try {
      await apis.account.updateMe({ ...(name.trim() ? { name: name.trim() } : {}), ...(em ? { email: em } : {}) });
      await reload();
      toast('پروفایل ذخیره شد.', 'success');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <CardHeader title="پروفایل" />
      <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="نام" htmlFor="me-name">
          <Input id="me-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        <Field label="ایمیل" htmlFor="me-email" optional hint="برای ارسال فاکتور و اطلاعیه‌های مهم">
          <Input id="me-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <KeyValue label="شمارهٔ موبایل" value={<span dir="ltr" className="ltr-nums">{user?.phone}</span>} />
        <KeyValue label="پلن" value={<Badge tone="brand">{PLANS[user?.plan ?? 'free'].nameFa}</Badge>} />
        {error ? <Alert tone="danger" className="sm:col-span-2">{error}</Alert> : null}
        <div className="sm:col-span-2">
          <Button type="submit" loading={busy}>
            ذخیره
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Legal() {
  const apis = useApis();
  const { toast } = useFeedback();
  const res = useResource(() => apis.billing.legal(), [apis]);
  return (
    <Card className="scroll-mt-24 p-5" id="legal">
      <CardHeader title="اطلاعات حقوقی برای فاکتور رسمی" description="در فاکتورهای بعدی به‌طور خودکار درج می‌شود." />
      <div className="mt-4">
        {res.data ? (
          <LegalInfoForm
            key={res.data.legalInfo ? 'saved' : 'empty'}
            initial={res.data.legalInfo}
            onSubmit={async (v) => {
              const r = await apis.billing.saveLegal(v);
              res.setData({ legalInfo: r.legalInfo });
              toast('اطلاعات حقوقی ذخیره شد.', 'success');
            }}
            onClear={async () => {
              await apis.billing.clearLegal();
              res.setData({ legalInfo: null });
              toast('اطلاعات حقوقی حذف شد.', 'success');
            }}
          />
        ) : res.error ? (
          <Alert tone="danger">{res.error}</Alert>
        ) : (
          <Skeleton className="h-48 w-full" />
        )}
      </div>
    </Card>
  );
}

function Sessions() {
  const apis = useApis();
  const router = useRouter();
  const { logout } = useAuth();
  const { toast, confirm } = useFeedback();
  const res = useResource(() => apis.account.sessions(), [apis]);
  return (
    <Card className="p-5">
      <CardHeader
        title="دستگاه‌های واردشده"
        actions={
          <Button
            size="sm"
            variant="ghost"
            className="text-danger"
            onClick={async () => {
              if (!(await confirm({ title: 'خروج از همهٔ دستگاه‌ها؟', body: 'در همهٔ دستگاه‌ها، از جمله همین دستگاه، از حساب خارج می‌شوید.', confirmLabel: 'خروج از همه', danger: true }))) return;
              await apis.account.logoutAll().catch(() => undefined);
              await logout();
              router.replace('/login');
            }}
          >
            <IconLogout size={16} /> خروج از همه
          </Button>
        }
      />
      {res.data ? (
        <ul className="mt-3 divide-y divide-border">
          {res.data.items.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <IconGlobe size={20} className="text-fg-muted" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">
                  {describeUserAgent(s.userAgent)} {s.current ? <Badge tone="success">همین دستگاه</Badge> : null}
                </p>
                <p className="text-xs text-fg-muted">
                  {faDateTime(s.lastUsedAt)}
                  {s.ip ? (
                    <>
                      {' · '}
                      <span dir="ltr">{s.ip}</span>
                    </>
                  ) : null}
                </p>
              </div>
              {!s.current ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await apis.account.revokeSession(s.id);
                      await res.reload();
                    } catch (err) {
                      toast(errorText(err), 'error');
                    }
                  }}
                >
                  خروج
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Skeleton className="mt-3 h-24 w-full" />
      )}
    </Card>
  );
}

/** Opt-in: keep caption corrections as Persian speech-to-text training samples (privacy §3.4). */
function DataDonation() {
  const apis = useApis();
  const { toast } = useFeedback();
  const res = useResource(() => apis.account.dataConsent(), [apis]);
  const [busy, setBusy] = useState(false);
  const on = res.data?.captionCorrections ?? false;
  return (
    <Card className="p-5" id="data-consent">
      <CardHeader
        title="کمک به بهبود زیرنویس فارسی"
        description="اختیاری و جدا از پذیرش شرایط: اگر فعال باشد، اصلاح‌هایی که در زیرنویس پروژه‌های شخصی‌تان انجام می‌دهید همراه صدای همان بخش برای بهبود دقت مدل گفتار فارسی نگه‌داری می‌شود. پروژه‌های تیمی هرگز استفاده نمی‌شوند."
      />
      {res.data ? (
        <label className="mt-3 flex items-start gap-3 text-sm leading-6" htmlFor="caption-consent">
          <input
            id="caption-consent"
            type="checkbox"
            className="mt-1 size-4 accent-[var(--primary)]"
            checked={on}
            disabled={busy}
            data-testid="caption-consent"
            onChange={async (e) => {
              setBusy(true);
              try {
                const r = await apis.account.setDataConsent(e.target.checked);
                toast(r.messageFa, 'success');
                await res.reload();
              } catch (err) {
                toast(errorText(err), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
          <span>
            {on ? 'فعال است' : 'غیرفعال است'}
            {on && res.data.grantedAt ? <span className="block text-xs text-fg-muted">از {faDate(res.data.grantedAt)} · با غیرفعال کردن، اصلاح‌های ذخیره‌شده فوراً حذف می‌شوند.</span> : null}
          </span>
        </label>
      ) : (
        <Skeleton className="mt-3 h-10 w-full" />
      )}
    </Card>
  );
}

function DangerZone() {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const me = useResource(() => apis.account.me(), [apis]);
  const [reason, setReason] = useState('');
  const pending = me.data?.deletionScheduledFor;
  return (
    <Card className="border-red-200 p-5 dark:border-red-900/60">
      <CardHeader title="حذف حساب" description="پروژه‌ها، فایل‌ها و توکن‌های باقی‌مانده پس از دورهٔ مهلت برای همیشه حذف می‌شوند." />
      {pending ? (
        <div className="mt-4 flex flex-col gap-3">
          <Alert tone="warning">حساب شما در {faDate(pending)} حذف می‌شود. تا آن زمان می‌توانید درخواست را لغو کنید.</Alert>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await apis.account.cancelDeletion();
                toast('درخواست حذف لغو شد.', 'success');
                await me.reload();
              } catch (err) {
                toast(errorText(err), 'error');
              }
            }}
          >
            لغو درخواست حذف
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          <Field label="دلیل (اختیاری)" htmlFor="del-reason" optional>
            <Textarea id="del-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          </Field>
          <div>
            <Button
              variant="danger"
              onClick={async () => {
                if (!(await confirm({ title: 'حساب حذف شود؟', body: 'پس از پایان دورهٔ مهلت، اطلاعات قابل بازیابی نیست.', confirmLabel: 'درخواست حذف', danger: true }))) return;
                try {
                  const r = await apis.account.requestDeletion(reason.trim() || undefined);
                  toast(r.messageFa, 'success');
                  await me.reload();
                } catch (err) {
                  toast(errorText(err), 'error');
                }
              }}
            >
              درخواست حذف حساب
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="تنظیمات حساب" />
      <Profile />
      <Card className="flex items-center justify-between gap-3 p-5">
        <div>
          <p className="font-black">ظاهر</p>
          <p className="text-sm text-fg-muted">روشن، تیره یا هماهنگ با سیستم</p>
        </div>
        <ThemeToggle />
      </Card>
      <Legal />
      <Sessions />
      <DataDonation />
      <DangerZone />
    </div>
  );
}
