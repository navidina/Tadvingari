'use client';

/*
 * Phone + OTP login: Iranian mobile validation → SMS code (6 boxes, paste/WebOTP autofill,
 * countdown + resend) → auto-submit → redirect to `?next=` (same-origin) or the dashboard.
 */
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { toPersianDigits } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { readReferralCode } from '@/lib/api/growth';
import { cn } from '@/lib/cn';
import { faClock } from '../ui/format';
import { IconArrowLeft, IconPhone, IconShield } from '../ui/icons';
import { Alert, Button, Spinner } from '../ui/primitives';
import { applyOtpInput, digitsOnly, formatPhoneInput, isOtpComplete, OTP_LENGTH, otpValue, parsePhone, phoneError, safeNextPath } from './otp';

type Step = 'phone' | 'code';

interface OtpCredential extends Credential {
  code: string;
}

export function LoginFlow() {
  const router = useRouter();
  const params = useSearchParams();
  const { status, requestOtp, verifyOtp } = useAuth();
  const next = safeNextPath(params.get('next'));

  const [step, setStep] = useState<Step>('phone');
  const [phoneText, setPhoneText] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [cells, setCells] = useState<string[]>(() => Array.from({ length: OTP_LENGTH }, () => ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [devCode, setDevCode] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const submitting = useRef(false);

  useEffect(() => {
    if (status === 'authenticated' && !done) router.replace(next);
  }, [status, done, next, router]);

  useEffect(() => {
    if (step !== 'code') return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [step]);

  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const expiresIn = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const phoneProblem = phoneError(phoneText);

  const sendCode = useCallback(
    async (target: string) => {
      setBusy(true);
      setError(null);
      try {
        const r = await requestOtp(target);
        const t = Date.now();
        setResendAt(t + r.resendInSec * 1000);
        setExpiresAt(t + r.expiresInSec * 1000);
        setNow(t);
        setDevCode(r.devCode ?? null);
        setCells(Array.from({ length: OTP_LENGTH }, () => ''));
        setStep('code');
        window.setTimeout(() => boxes.current[0]?.focus(), 30);
      } catch (err) {
        setError(isApiError(err) ? err.messageFa : 'ارسال کد ممکن نشد؛ دوباره تلاش کنید.');
      } finally {
        setBusy(false);
      }
    },
    [requestOtp],
  );

  const onPhoneSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const p = parsePhone(phoneText);
    if (!p) return;
    setPhone(p);
    await sendCode(p);
  };

  const submitCode = useCallback(
    async (code: string) => {
      if (!phone || submitting.current) return;
      submitting.current = true;
      setBusy(true);
      setError(null);
      try {
        const referralCode = readReferralCode() ?? undefined;
        const r = await verifyOtp({ phone, code, ...(referralCode ? { referralCode } : {}) });
        setDone(true);
        router.replace(r.isNewUser && next === '/dashboard' ? '/dashboard?welcome=1' : next);
      } catch (err) {
        setError(isApiError(err) ? err.messageFa : 'کد تأیید نشد؛ دوباره تلاش کنید.');
        setCells(Array.from({ length: OTP_LENGTH }, () => ''));
        window.setTimeout(() => boxes.current[0]?.focus(), 30);
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
    [phone, verifyOtp, router, next],
  );

  // Android Chrome: read the SMS code automatically (WebOTP) when the message carries our origin.
  useEffect(() => {
    if (step !== 'code' || typeof window === 'undefined' || !('OTPCredential' in window)) return;
    const ac = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ['sms'] }, signal: ac.signal } as CredentialRequestOptions)
      .then((cred) => {
        const code = digitsOnly((cred as OtpCredential | null)?.code ?? '');
        if (code.length === OTP_LENGTH) {
          setCells(code.split(''));
          void submitCode(code);
        }
      })
      .catch(() => undefined);
    return () => ac.abort();
  }, [step, submitCode]);

  const setCellText = (index: number, text: string) => {
    const r = applyOtpInput(cells, index, text);
    setCells(r.cells);
    boxes.current[r.focus]?.focus();
    if (isOtpComplete(r.cells)) void submitCode(otpValue(r.cells));
  };

  const onCellKey = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !cells[index] && index > 0) {
      e.preventDefault();
      const nextCells = [...cells];
      nextCells[index - 1] = '';
      setCells(nextCells);
      boxes.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index > 0) {
      boxes.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index < OTP_LENGTH - 1) {
      boxes.current[index + 1]?.focus();
    }
  };

  if (status === 'loading' || (status === 'authenticated' && !done)) {
    return (
      <div className="grid min-h-60 place-items-center text-fg-muted">
        <Spinner />
      </div>
    );
  }

  if (step === 'phone') {
    return (
      <form onSubmit={onPhoneSubmit} noValidate className="flex flex-col gap-6" data-testid="login-phone-step">
        <div>
          <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-300">
            <IconPhone size={24} />
          </span>
          <h1 className="text-2xl font-black">ورود یا ثبت‌نام</h1>
          <p className="mt-2 leading-7 text-fg-muted">شمارهٔ موبایلتان را وارد کنید تا کد یک‌بارمصرف برایتان پیامک شود. حساب تازه‌کارها خودکار ساخته می‌شود.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="phone" className="text-sm font-bold">
            شمارهٔ موبایل
          </label>
          <div className="relative">
            <input
              id="phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="۰۹۱۲ ۳۴۵ ۶۷۸۹"
              value={formatPhoneInput(phoneText)}
              onChange={(e) => {
                setPhoneText(e.target.value);
                setError(null);
              }}
              onBlur={() => setTouched(true)}
              aria-invalid={touched && phoneProblem ? true : undefined}
              aria-describedby="phone-help"
              autoFocus
              className={cn(
                'block h-14 w-full rounded-[var(--radius-control)] border border-border bg-surface px-4 text-center text-xl font-bold tracking-[0.12em] text-fg transition placeholder:font-normal placeholder:tracking-normal placeholder:text-fg-muted/60',
                'focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/15 aria-[invalid=true]:border-danger',
              )}
            />
          </div>
          <p id="phone-help" className={cn('text-sm', touched && phoneProblem ? 'text-danger' : 'text-fg-muted')}>
            {touched && phoneProblem ? phoneProblem : 'مثلاً ۰۹۱۲۳۴۵۶۷۸۹ — ارقام فارسی هم پذیرفته می‌شود.'}
          </p>
        </div>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Button type="submit" size="lg" loading={busy} disabled={busy} className="w-full">
          دریافت کد تأیید
          <IconArrowLeft size={18} />
        </Button>
        <p className="text-center text-xs leading-6 text-fg-muted">
          ورود شما به معنی پذیرش{' '}
          <Link href="/terms" className="font-bold text-brand-600 underline-offset-4 hover:underline dark:text-brand-300">
            قوانین و حریم خصوصی
          </Link>{' '}
          تدوین‌گر است.
        </p>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (isOtpComplete(cells)) void submitCode(otpValue(cells));
      }}
      className="flex flex-col gap-6"
      data-testid="login-code-step"
    >
      <div>
        <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-accent-50 text-accent-600 dark:bg-accent-900/30 dark:text-accent-300">
          <IconShield size={24} />
        </span>
        <h1 className="text-2xl font-black">کد تأیید را وارد کنید</h1>
        <p className="mt-2 leading-7 text-fg-muted">
          کد {toPersianDigits(OTP_LENGTH)} رقمی به شمارهٔ{' '}
          <span className="ltr-nums inline-block font-bold text-fg">{toPersianDigits(formatPhoneInput(phone ?? ''))}</span> پیامک شد.{' '}
          <button
            type="button"
            className="font-bold text-brand-600 underline-offset-4 hover:underline dark:text-brand-300"
            onClick={() => {
              setStep('phone');
              setError(null);
            }}
          >
            ویرایش شماره
          </button>
        </p>
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">کد تأیید</legend>
        <div className="flex justify-center gap-2 sm:gap-2.5" dir="ltr">
          {cells.map((c, i) => (
            <input
              key={i}
              ref={(el) => {
                boxes.current[i] = el;
              }}
              data-testid={`otp-${i}`}
              aria-label={`رقم ${toPersianDigits(i + 1)} کد`}
              type="text"
              inputMode="numeric"
              autoComplete={i === 0 ? 'one-time-code' : 'off'}
              maxLength={i === 0 ? OTP_LENGTH : 1}
              value={c ? toPersianDigits(c) : ''}
              disabled={busy}
              onChange={(e) => setCellText(i, e.target.value.slice(c ? 1 : 0) || e.target.value)}
              onPaste={(e) => {
                e.preventDefault();
                setCellText(i, e.clipboardData.getData('text'));
              }}
              onKeyDown={(e) => onCellKey(i, e)}
              onFocus={(e) => e.target.select()}
              className={cn(
                'h-14 w-11 rounded-[var(--radius-control)] border bg-surface text-center text-2xl font-black text-fg transition sm:h-16 sm:w-13',
                'focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/20 disabled:opacity-60',
                c ? 'border-brand-300 dark:border-brand-700' : 'border-border',
                error ? 'border-danger' : '',
              )}
            />
          ))}
        </div>
        <div className="flex items-center justify-between text-sm text-fg-muted">
          <span>{expiresIn > 0 ? <>اعتبار کد: <span className="ltr-nums inline-block font-bold">{faClock(expiresIn)}</span></> : 'کد منقضی شد؛ کد تازه بگیرید.'}</span>
          {resendIn > 0 ? (
            <span>
              ارسال دوباره تا <span className="ltr-nums inline-block font-bold">{faClock(resendIn)}</span>
            </span>
          ) : (
            <button type="button" disabled={busy || !phone} onClick={() => phone && void sendCode(phone)} className="font-bold text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-300">
              ارسال دوبارهٔ کد
            </button>
          )}
        </div>
      </fieldset>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {devCode ? (
        <p className="rounded-[var(--radius-control)] border border-dashed border-border px-3 py-2 text-center text-xs text-fg-muted" data-testid="dev-code">
          محیط توسعه — کد آزمایشی: <span className="ltr-nums inline-block font-bold">{devCode}</span>
        </p>
      ) : null}
      <Button type="submit" size="lg" loading={busy} disabled={busy || !isOtpComplete(cells)} className="w-full">
        ورود
      </Button>
    </form>
  );
}
