'use client';

/*
 * Export: 720p free with watermark, or 1080p (included in Pro, or paid with tokens after an explicit
 * confirmation). Shows the price/quota quote first, follows the render live (SSE), then offers the
 * download and sharing.
 */
import { useEffect, useMemo, useState } from 'react';
import { formatDuration, formatTokens, toPersianDigits, type Quality } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { TopUpCta } from './AiActionBar';
import type { ExportQuote, JobDownload } from './api';
import { FlushError } from './autosave';
import { useEditor } from './editor-context';
import { IconAlert, IconCheck, IconDownload, IconLink, IconShare } from './icons';
import { Button, Dialog, percentFa, ProgressBar, Spinner, useToast } from './ui';
import type { AiOpError } from './use-ai-op';

const QUALITY_INFO: Record<Quality, { title: string; sub: string }> = {
  '720p': { title: 'کیفیت ۷۲۰p', sub: 'مناسب اینستاگرام و تلگرام' },
  '1080p': { title: 'کیفیت ۱۰۸۰p (Full HD)', sub: 'بدون واترمارک، برای آپارات و تبلیغات' },
};

type Phase = 'choose' | 'rendering' | 'done' | 'failed';

export function ExportDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const { api, project, flush, jobs, trackJob, clearJob, refreshWallet } = useEditor();
  const toast = useToast();
  const [quality, setQuality] = useState<Quality>('720p');
  const [quotes, setQuotes] = useState<Partial<Record<Quality, ExportQuote>>>({});
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [confirmPay, setConfirmPay] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<AiOpError | null>(null);
  const [download, setDownload] = useState<JobDownload | null>(null);
  const job = jobs.render;
  const phase: Phase = !job ? 'choose' : job.status === 'succeeded' ? 'done' : job.status === 'failed' || job.status === 'canceled' ? 'failed' : 'rendering';

  // Quotes for both qualities (after saving, so the duration matches what will be rendered).
  useEffect(() => {
    if (!open || job) return;
    let alive = true;
    setQuoteError(null);
    void (async () => {
      try {
        await flush();
        const [q720, q1080] = await Promise.all([api.exportEstimate(project.id, '720p'), api.exportEstimate(project.id, '1080p')]);
        if (alive) setQuotes({ '720p': q720, '1080p': q1080 });
      } catch (err) {
        if (alive) setQuoteError(err instanceof FlushError || isApiError(err) ? err.messageFa : 'برآورد هزینه دریافت نشد.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, job, api, project.id, flush]);

  useEffect(() => setConfirmPay(false), [quality]);

  // Signed download URL once the render succeeds.
  useEffect(() => {
    if (phase !== 'done' || !job || download) return;
    let alive = true;
    api
      .getJob(job.jobId)
      .then(async ({ job: full }) => {
        const d = full.download ?? (await api.jobDownload(job.jobId));
        if (alive) setDownload(d);
      })
      .catch(() => alive && toast.show('لینک دانلود دریافت نشد؛ دوباره تلاش کنید.', 'error'));
    return () => {
      alive = false;
    };
  }, [phase, job, api, download, toast]);

  const quote = quotes[quality];
  const needsTokens = !!quote && quote.requiresTokens;
  const insufficient = needsTokens && quote.available < quote.tokens;

  const start = async () => {
    setStarting(true);
    setError(null);
    setDownload(null);
    try {
      await flush();
      const res = await api.startExport(project.id, { quality, ...(needsTokens ? { payWithTokens: true } : {}) });
      trackJob(res.job, res.reservedTokens);
      if (res.reservedTokens) void refreshWallet();
    } catch (err) {
      if (err instanceof FlushError) setError({ code: 'UNSAVED', messageFa: err.messageFa });
      else if (isApiError(err)) {
        if (err.code === 'CONFIRMATION_REQUIRED') setConfirmPay(false);
        const d = (err.details ?? {}) as { required?: number; available?: number; topUp?: { webPath?: string } };
        setError({
          code: err.code,
          messageFa: err.messageFa,
          ...(err.status === 402 ? { topUpPath: d.topUp?.webPath ?? '/wallet', ...(d.required !== undefined ? { required: d.required } : {}), ...(d.available !== undefined ? { available: d.available } : {}) } : {}),
        });
      } else setError({ code: 'INTERNAL', messageFa: 'خروجی شروع نشد؛ دوباره تلاش کنید.' });
    } finally {
      setStarting(false);
    }
  };

  const reset = () => {
    clearJob('render');
    setDownload(null);
    setError(null);
  };

  const share = async () => {
    if (!download) return;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: project.title, text: 'ویدیوی من با تدوین‌گر', url: download.url });
        return;
      }
      await navigator.clipboard.writeText(download.url);
      toast.show('لینک ویدیو کپی شد.', 'success');
    } catch (err) {
      if ((err as { name?: string }).name !== 'AbortError') toast.show('اشتراک‌گذاری انجام نشد.', 'error');
    }
  };

  const canStart = !!quote && quote.allowed && quote.quota.enough && !insufficient && (!needsTokens || confirmPay);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={phase === 'done' ? 'ویدیو آماده است' : 'خروجی گرفتن'}
      testId="export-dialog"
      footer={
        phase === 'choose' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              انصراف
            </Button>
            <Button variant="primary" size="lg" loading={starting} disabled={!canStart || starting} onClick={() => void start()} data-testid="export-start">
              {needsTokens ? `خروجی با ${formatTokens(quote.tokens)}` : 'شروع خروجی'}
            </Button>
          </>
        ) : phase === 'rendering' ? (
          <Button variant="secondary" onClick={onClose}>
            ادامهٔ ویرایش (رندر ادامه دارد)
          </Button>
        ) : (
          <Button variant="ghost" onClick={reset}>
            خروجی دوباره
          </Button>
        )
      }
    >
      {phase === 'choose' ? (
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="کیفیت خروجی" className="flex flex-col gap-2.5">
            {(['720p', '1080p'] as const).map((q) => {
              const qq = quotes[q];
              const selected = quality === q;
              return (
                <button
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setQuality(q)}
                  data-testid={`export-quality-${q}`}
                  className={cn('flex items-start gap-3 rounded-xl border-2 p-3 text-start transition', selected ? 'border-primary bg-brand-50 dark:bg-brand-950/40' : 'border-border hover:border-primary/40')}
                >
                  <span className={cn('mt-1 grid size-4 shrink-0 place-items-center rounded-full border-2', selected ? 'border-primary' : 'border-border')}>
                    {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-bold">
                      {QUALITY_INFO[q].title}
                      {qq ? (
                        !qq.allowed ? (
                          <span className="rounded-full bg-accent-500 px-2 py-0.5 text-[10px] text-white">پلن حرفه‌ای</span>
                        ) : qq.requiresTokens ? (
                          <span className="rounded-full bg-accent-100 px-2 py-0.5 text-[11px] text-accent-800 dark:bg-accent-900/40 dark:text-accent-200">{formatTokens(qq.tokens)}</span>
                        ) : (
                          <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] text-success">رایگان</span>
                        )
                      ) : null}
                      {qq?.watermark ? <span className="text-[11px] font-normal text-fg-muted">با واترمارک</span> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-fg-muted">{qq?.messageFa ?? QUALITY_INFO[q].sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {quoteError ? <p className="rounded-lg bg-danger/10 p-3 text-xs leading-6 text-danger">{quoteError}</p> : !quote ? (
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <Spinner className="size-3.5" /> در حال محاسبهٔ هزینه…
            </div>
          ) : (
            <QuoteDetails quote={quote} />
          )}
          {quote && !quote.allowed ? (
            <a href="/billing" className="rounded-xl bg-accent-500 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-accent-600">
              ارتقا به پلن حرفه‌ای
            </a>
          ) : null}
          {needsTokens && quote.allowed && !insufficient ? (
            <label className="flex items-start gap-2 rounded-xl border border-accent-300 bg-accent-50 p-3 text-xs leading-6 dark:border-accent-800 dark:bg-accent-900/20">
              <input type="checkbox" className="mt-1 accent-[var(--primary)]" checked={confirmPay} onChange={(e) => setConfirmPay(e.target.checked)} data-testid="export-confirm-pay" />
              <span>
                تأیید می‌کنم {formatTokens(quote.tokens)} از کیف پول برای این خروجی کسر شود. اگر رندر انجام نشود، توکن‌ها برمی‌گردند.
              </span>
            </label>
          ) : null}
          {insufficient ? (
            <TopUpCta error={{ code: 'INSUFFICIENT_TOKENS', messageFa: `این خروجی ${formatTokens(quote.tokens)} لازم دارد و موجودی قابل‌استفادهٔ شما ${formatTokens(Math.max(0, quote.available))} است.`, required: quote.tokens, available: quote.available, topUpPath: '/wallet' }} />
          ) : null}
          {error ? (
            error.topUpPath ? (
              <TopUpCta error={error} />
            ) : (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger/10 p-2.5 text-xs leading-6 text-danger">
                <IconAlert size={16} className="mt-0.5 shrink-0" />
                {error.messageFa}
              </p>
            )
          ) : null}
        </div>
      ) : phase === 'rendering' && job ? (
        <div className="flex flex-col gap-3 py-2" data-testid="export-progress">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-medium">
              <Spinner className="size-4 text-primary" />
              {job.messageFa ?? (job.status === 'queued' ? 'در صف رندر…' : 'در حال ساخت ویدیو…')}
            </span>
            <span className="tabular-nums text-fg-muted">{percentFa(job.progress)}</span>
          </div>
          <ProgressBar value={job.status === 'queued' ? 2 : job.progress} label="پیشرفت رندر" />
          <p className="text-xs leading-6 text-fg-muted">می‌توانید این پنجره را ببندید و به ویرایش ادامه دهید؛ وقتی آماده شد خبرتان می‌کنیم.</p>
          <button type="button" className="self-start text-xs text-fg-muted underline-offset-4 hover:text-danger hover:underline" onClick={() => void api.cancelJob(job.jobId).catch(() => undefined)}>
            لغو رندر
          </button>
        </div>
      ) : phase === 'done' ? (
        <div className="flex flex-col items-center gap-4 py-2 text-center" data-testid="export-done">
          <span className="grid size-14 place-items-center rounded-full bg-success/15 text-success">
            <IconCheck size={30} />
          </span>
          <p className="text-sm leading-7 text-fg-muted">ویدیوی شما ساخته شد. دانلود کنید یا مستقیم به اشتراک بگذارید.</p>
          {download ? (
            <div className="flex w-full flex-col gap-2 sm:flex-row">
              <a
                href={download.url}
                download={download.filename}
                data-testid="export-download"
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-primary px-4 text-sm font-semibold text-white hover:opacity-90"
              >
                <IconDownload size={18} /> دانلود ویدیو
              </a>
              <Button size="lg" variant="secondary" className="flex-1 justify-center" onClick={() => void share()}>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? <IconShare size={18} /> : <IconLink size={18} />}
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? 'اشتراک‌گذاری' : 'کپی لینک'}
              </Button>
            </div>
          ) : (
            <Spinner />
          )}
          {download ? <p className="text-[11px] text-fg-muted">لینک دانلود موقت است؛ هر وقت لازم شد از همین‌جا دوباره بگیرید.</p> : null}
        </div>
      ) : (
        <div role="alert" className="flex flex-col gap-2 rounded-lg bg-danger/10 p-3 text-sm leading-7 text-danger" data-testid="export-failed">
          <span className="flex items-center gap-2 font-semibold">
            <IconAlert size={18} /> {job?.status === 'canceled' ? 'رندر لغو شد.' : 'رندر انجام نشد.'}
          </span>
          <span className="text-xs">{job?.error?.messageFa ?? 'لطفاً دوباره تلاش کنید.'} اگر توکنی رزرو شده بود، برگشت داده شد.</span>
        </div>
      )}
    </Dialog>
  );
}

function QuoteDetails({ quote }: { quote: ExportQuote }) {
  const rows = useMemo(
    () => [
      { label: 'مدت ویدیو', value: formatDuration(quote.durationSec) },
      { label: 'سهمیهٔ رندر باقی‌مانده این ماه', value: `${toPersianDigits(Math.floor(quote.quota.remainingSec / 60))} دقیقه` },
      ...(quote.requiresTokens ? [{ label: 'موجودی کیف پول', value: formatTokens(quote.available) }] : []),
    ],
    [quote],
  );
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 rounded-xl bg-surface-muted p-3 text-xs" data-testid="export-quote">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-fg-muted">{r.label}</dt>
          <dd className="font-semibold tabular-nums">{r.value}</dd>
        </div>
      ))}
      {!quote.quota.enough ? <p className="col-span-2 mt-1 text-danger">{quote.messageFa}</p> : null}
    </dl>
  );
}
