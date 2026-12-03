'use client';

import type { ReactNode } from 'react';
import { formatTokens } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { useEditor, type TrackedJob } from './editor-context';
import { IconAlert, IconCheck, IconCoin } from './icons';
import { Button, percentFa, ProgressBar, Spinner, TokenCost } from './ui';
import type { AiOpError, AiOpState } from './use-ai-op';

/** «Not enough tokens» card with a link to the wallet. */
export function TopUpCta({ error, className }: { error: AiOpError; className?: string }) {
  const short = error.required !== undefined && error.available !== undefined ? Math.max(0, error.required - error.available) : null;
  return (
    <div role="alert" data-testid="topup-cta" className={cn('flex flex-col gap-2 rounded-xl border border-accent-300 bg-accent-50 p-3 text-sm dark:border-accent-800 dark:bg-accent-900/20', className)}>
      <p className="flex items-start gap-2 leading-6 text-accent-900 dark:text-accent-100">
        <IconCoin size={18} className="mt-0.5 shrink-0" />
        <span>{error.messageFa}</span>
      </p>
      <div className="flex items-center gap-2">
        <a
          href={error.topUpPath ?? '/wallet'}
          className="inline-flex h-9 items-center rounded-[var(--radius-control)] bg-accent-500 px-4 text-sm font-semibold text-white hover:bg-accent-600"
        >
          {short ? `خرید توکن (حداقل ${formatTokens(short)})` : 'خرید توکن'}
        </a>
        <span className="text-xs text-fg-muted">پس از خرید، دوباره همین دکمه را بزنید.</span>
      </div>
    </div>
  );
}

export function JobProgress({ job, onCancel, labelFa }: { job: TrackedJob; onCancel?: () => void; labelFa: string }) {
  const queued = job.status === 'queued';
  return (
    <div className="flex flex-col gap-2" data-testid={`job-progress-${job.type}`} data-status={job.status}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 font-medium">
          <Spinner className="size-3.5 text-primary" />
          {job.messageFa ?? (queued ? 'در صف پردازش…' : `${labelFa} در حال انجام…`)}
        </span>
        <span className="tabular-nums text-fg-muted">{percentFa(job.progress)}</span>
      </div>
      <ProgressBar value={queued ? 2 : job.progress} label={labelFa} />
      {onCancel ? (
        <button type="button" onClick={onCancel} className="self-start text-xs text-fg-muted underline-offset-4 hover:text-danger hover:underline">
          لغو و بازگشت توکن
        </button>
      ) : null}
    </div>
  );
}

/**
 * Cost line + run button + live progress for an AI op. `children` renders the successful result.
 */
export function AiActionBar({
  state,
  runLabel,
  labelFa,
  disabledReason,
  success,
  className,
  testId,
}: {
  state: AiOpState;
  runLabel: string;
  labelFa: string;
  /** Shown instead of the run button when the request is incomplete. */
  disabledReason?: string | null;
  success?: (job: TrackedJob) => ReactNode;
  className?: string;
  testId?: string;
}) {
  const { wallet, api, clearJob } = useEditor();
  const { estimate, estimating, estimateError, starting, error, job, running } = state;
  const insufficient = estimate ? !estimate.sufficient : false;
  const done = job && !running ? job : null;

  return (
    <div className={cn('flex flex-col gap-3', className)} data-testid={testId}>
      {!running ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
          <span className="flex items-center gap-1.5" data-testid={testId ? `${testId}-cost` : undefined}>
            هزینه:
            {estimating && !estimate ? <Spinner className="size-3.5" /> : estimate ? <TokenCost tokens={estimate.tokens} /> : <span>—</span>}
            {estimate?.requiresConfirmation ? <span className="text-[11px]">(پس از دیدن پیش‌نمایش)</span> : null}
            {estimate?.previewTokens ? (
              <span className="text-[11px]" data-testid={testId ? `${testId}-preview-cost` : undefined}>
                + پیش‌نمایش {formatTokens(estimate.previewTokens)}
              </span>
            ) : null}
          </span>
          <span>
            موجودی: <span className="font-semibold text-fg">{wallet ? formatTokens(wallet.available) : estimate ? formatTokens(estimate.available) : '…'}</span>
          </span>
        </div>
      ) : null}

      {estimateError && !running ? <p className="text-xs leading-6 text-danger">{estimateError.messageFa}</p> : null}
      {error?.topUpPath || (insufficient && estimate) ? (
        <TopUpCta
          error={
            error?.topUpPath
              ? error
              : {
                  code: 'INSUFFICIENT_TOKENS',
                  messageFa: `برای «${labelFa}» ${formatTokens(estimate!.tokens + (estimate!.previewTokens ?? 0))} لازم است ولی موجودی قابل‌استفادهٔ شما ${formatTokens(Math.max(0, estimate!.available))} است.`,
                  required: estimate!.tokens + (estimate!.previewTokens ?? 0),
                  available: estimate!.available,
                  topUpPath: '/wallet',
                }
          }
        />
      ) : error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger/10 p-2.5 text-xs leading-6 text-danger">
          <IconAlert size={16} className="mt-0.5 shrink-0" />
          {error.messageFa}
        </p>
      ) : null}

      {running && job ? (
        <JobProgress job={job} labelFa={labelFa} onCancel={() => void api.cancelJob(job.jobId).catch(() => undefined)} />
      ) : (
        <Button
          variant="primary"
          size="lg"
          className="w-full justify-center"
          loading={starting}
          disabled={!!disabledReason || insufficient || !!estimateError || (!estimate && !estimating) || starting}
          onClick={() => void state.run()}
          data-testid={testId ? `${testId}-run` : undefined}
        >
          {disabledReason ?? runLabel}
        </Button>
      )}

      {done?.status === 'failed' || done?.status === 'canceled' ? (
        <div role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-danger/10 p-2.5 text-xs leading-6 text-danger">
          <span className="flex items-start gap-2">
            <IconAlert size={16} className="mt-0.5 shrink-0" />
            {done.status === 'canceled' ? 'لغو شد؛ توکن‌های رزروشده برگشت داده شد.' : `${done.error?.messageFa ?? `${labelFa} انجام نشد.`} توکنی کسر نشد.`}
          </span>
          <button type="button" className="shrink-0 font-semibold underline" onClick={() => clearJob(done.type)}>
            بستن
          </button>
        </div>
      ) : null}
      {done?.status === 'succeeded' ? (
        <div className="flex flex-col gap-2 rounded-lg bg-success/10 p-2.5 text-xs leading-6 text-success" data-testid={testId ? `${testId}-done` : undefined}>
          <span className="flex items-center gap-2 font-semibold">
            <IconCheck size={16} /> {labelFa} انجام شد.
          </span>
          {success ? <div className="text-fg">{success(done)}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
