import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { settleRenderQuota } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { createQueueWorker, type JobPayload, type TadvJob, type TadvWorker } from '@tadvingari/queue';
import { AppError, jobInputSchemas, type ApiErrorBody, type JobType, type QueueName } from '@tadvingari/shared';
import { classifyError, JobCanceledError, WorkerShutdownError } from './errors';
import { afterJob, waitForPendingHooks, type FinishedJob } from './hooks';
import {
  getJobStatus,
  markAwaitingConfirmation,
  markFailed,
  markFinalizing,
  markRequeued,
  markRunning,
  markSucceeded,
  reportProgress,
  type LifecycleDeps,
} from './lifecycle';
import { processors as defaultProcessors } from './processors/index';
import type { WorkerRuntimeWithBilling } from './runtime';
import type { JobProcessor, ProcessorContext, ProcessorRegistry, ProcessorResult } from './types';

export type RunOutcome = 'succeeded' | 'awaiting_confirmation' | 'skipped' | 'canceled';

/** Back-off between settle attempts after a job succeeded (ms). */
const SETTLE_RETRY_MS = [200, 1000, 3000];

/** How often a running job checks whether the user canceled it (ms). */
export const DEFAULT_CANCEL_POLL_MS = 2000;

export interface RunJobOptions {
  /** Aborted when the worker shuts down: running jobs are re-queued (not failed). */
  shutdownSignal?: AbortSignal;
  /** BullMQ lock token (needed to re-queue on shutdown). */
  token?: string;
  cancelPollMs?: number;
}

/**
 * Run one BullMQ job through its processor with the full lifecycle:
 * running → progress… → succeeded / awaiting_confirmation (settle tokens) or failed (release tokens).
 * A user cancel (row status 'canceled') aborts the processor's signal within `cancelPollMs`; a
 * worker shutdown re-queues the job without consuming an attempt.
 */
export async function runJob(
  runtime: WorkerRuntimeWithBilling,
  job: TadvJob,
  registry: ProcessorRegistry = defaultProcessors,
  opts: RunJobOptions | AbortSignal = {},
): Promise<RunOutcome> {
  const o: RunJobOptions = opts instanceof AbortSignal ? { shutdownSignal: opts } : opts;
  const payload = job.data as JobPayload;
  const { jobId, type } = payload;
  const attempt = job.attemptsMade + 1;
  const maxAttempts = job.opts.attempts ?? 1;
  const log = runtime.log.child({ jobId, type, attempt });
  const deps: LifecycleDeps = { db: runtime.db, redis: runtime.redis, now: runtime.now };

  const releaseReservation = async (reason: string) => {
    // Nothing was produced: the render-quota hold taken at enqueue goes back too (no-op without one).
    if (type === 'render') await settleRenderQuota(runtime.db, jobId, null).catch((err: unknown) => log.error({ err }, 'failed to refund render quota'));
    if (!payload.reservationId) return;
    try {
      await runtime.billing.release(runtime.db, payload.reservationId, reason);
    } catch (err) {
      log.error({ err, reservationId: payload.reservationId }, 'failed to release reservation');
    }
  };
  const finished = async (f: Omit<FinishedJob, 'payload'>) => {
    try {
      await afterJob(runtime, { payload, ...f });
    } catch (err) {
      log.warn({ err }, 'after-job hooks failed');
    }
  };

  const settleReservation = async (tokens: number) => {
    if (!payload.reservationId) return;
    // Never fail (and thus retry) a finished job because of billing. Transient errors are retried
    // here; whatever is left is reconciled from jobs.tokens_charged by the stale-reservation sweep
    // (settled, not refunded — see expireStaleReservations).
    for (let i = 0; ; i += 1) {
      try {
        await runtime.billing.settle(runtime.db, payload.reservationId, tokens);
        return;
      } catch (err) {
        const conflict = err instanceof AppError && err.code === 'CONFLICT';
        if (conflict || i >= SETTLE_RETRY_MS.length) {
          log.error({ err, reservationId: payload.reservationId }, 'failed to settle reservation');
          return;
        }
        await new Promise((r) => setTimeout(r, SETTLE_RETRY_MS[i]));
      }
    }
  };

  if (!(await markRunning(deps, jobId, type, attempt))) {
    const status = await getJobStatus(runtime.db, jobId);
    log.warn({ status }, 'job not runnable; skipping');
    if (status === 'canceled') await releaseReservation('canceled');
    if (status === 'succeeded') {
      // Re-delivered after the process died between markSucceeded and settle: charge it now.
      const [row] = await runtime.db.select({ tokensCharged: schema.jobs.tokensCharged }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
      await settleReservation(row?.tokensCharged ?? 0);
    }
    return status === 'canceled' ? 'canceled' : 'skipped';
  }

  const controller = new AbortController();
  const onShutdown = () => controller.abort(new WorkerShutdownError());
  if (o.shutdownSignal?.aborted) onShutdown();
  o.shutdownSignal?.addEventListener('abort', onShutdown, { once: true });
  let workDir: string | undefined;
  /** Set once the processor passed its commit point (see ProcessorContext.commit). */
  let committed = false;

  // Cancel watcher: the API marks the row 'canceled'; abort the processor promptly.
  const pollMs = o.cancelPollMs ?? runtime.cancelPollMs ?? DEFAULT_CANCEL_POLL_MS;
  let polling = false;
  const poll = setInterval(() => {
    if (polling || controller.signal.aborted) return;
    polling = true;
    getJobStatus(runtime.db, jobId)
      .then((status) => {
        if (status === 'canceled') controller.abort(new JobCanceledError(jobId));
      })
      .catch((err: unknown) => log.debug({ err }, 'cancel poll failed'))
      .finally(() => {
        polling = false;
      });
  }, pollMs);
  poll.unref();

  try {
    const parsed = jobInputSchemas[type].safeParse(payload.input);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', { details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
    }

    const ctx: ProcessorContext = {
      jobId,
      type,
      input: parsed.data,
      payload,
      attempt,
      runtime,
      log,
      signal: controller.signal,
      async progress(percent, messageFa) {
        // Past the commit point the output is being stored: finish (shutdown waits for it).
        if (controller.signal.aborted && !committed) throw controller.signal.reason ?? new JobCanceledError(jobId);
        const ok = await reportProgress(deps, jobId, type, percent, messageFa);
        if (!ok && !committed) {
          controller.abort(new JobCanceledError(jobId));
          throw new JobCanceledError(jobId);
        }
        await job.updateProgress(Math.round(percent)).catch(() => undefined);
      },
      async commit(percent, messageFa) {
        if (committed) return ctx.progress(percent, messageFa);
        await ctx.progress(percent, messageFa);
        if (!(await markFinalizing(deps, jobId))) {
          controller.abort(new JobCanceledError(jobId));
          throw new JobCanceledError(jobId);
        }
        committed = true;
      },
      async workDir() {
        workDir ??= await mkdtemp(path.join(tmpdir(), `tadv-${type}-`));
        return workDir;
      },
    } as ProcessorContext;

    const processor = registry[type] as JobProcessor<JobType>;
    const result: ProcessorResult = await processor(ctx);
    if (controller.signal.aborted && !committed) throw controller.signal.reason ?? new JobCanceledError(jobId);

    if (result.status === 'awaiting_confirmation') {
      // A generated preview is paid (reserved at creation); a preview of the user's own image is
      // free (settle 0 releases the hold).
      const [held] = await runtime.db.select({ tokensReserved: schema.jobs.tokensReserved }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
      const previewCharge = Math.max(0, Math.min(result.tokensCharged ?? 0, held?.tokensReserved ?? 0));
      if (await markAwaitingConfirmation(deps, jobId, type, { ...result, tokensCharged: previewCharge })) {
        await settleReservation(previewCharge);
        return 'awaiting_confirmation';
      }
      await releaseReservation('canceled');
      return 'canceled';
    }

    const [row] = await runtime.db
      .select({ tokensReserved: schema.jobs.tokensReserved })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId))
      .limit(1);
    const reserved = row?.tokensReserved ?? 0;
    const tokensCharged = Math.max(0, Math.min(result.tokensCharged ?? reserved, reserved));
    if ((result.tokensCharged ?? 0) > reserved) {
      // Processors check the real media length against the reservation before spending
      // (assertReservationCovers); getting here means an estimate drifted — make it visible.
      log.warn({ reserved, actual: result.tokensCharged }, 'job cost more than its reservation; charge capped');
    }

    const stored = await markSucceeded(deps, jobId, type, {
      output: result.output,
      tokensCharged,
      provider: result.provider,
      providerCostUsd: result.providerCostUsd,
    });
    if (!stored) {
      // Canceled while finishing: do not charge.
      await releaseReservation('canceled');
      return 'canceled';
    }
    await settleReservation(tokensCharged);
    await finished({ status: 'succeeded', output: result.output, tokensCharged });
    return 'succeeded';
  } catch (err) {
    const reason: unknown = controller.signal.aborted ? controller.signal.reason : undefined;
    if (err instanceof JobCanceledError || reason instanceof JobCanceledError) {
      log.info('job canceled');
      await releaseReservation('canceled');
      await finished({ status: 'canceled' });
      return 'canceled';
    }
    if (reason instanceof WorkerShutdownError && o.token) {
      log.info('worker shutting down; re-queueing job');
      await markRequeued(deps, jobId, type);
      await job.moveToDelayed(Date.now() + 1000, o.token);
      throw new DelayedError();
    }
    const { body, retryable } = reason instanceof WorkerShutdownError ? { body: shutdownBody(), retryable: true } : classifyError(err);
    const final = !retryable || attempt >= maxAttempts;
    log[final ? 'error' : 'warn']({ err, final }, 'job failed');
    await markFailed(deps, jobId, type, body, final);
    if (final) {
      await releaseReservation('failed');
      await finished({ status: 'failed', error: body });
    }
    if (!retryable) throw new UnrecoverableError(body.message);
    throw err instanceof Error ? err : new Error(body.message);
  } finally {
    clearInterval(poll);
    o.shutdownSignal?.removeEventListener('abort', onShutdown);
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Error stored on jobs that BullMQ gave up on outside runJob (stalled limit, lost lock, lost job). */
export function lostJobBody(): ApiErrorBody {
  return {
    code: 'SERVICE_UNAVAILABLE',
    message: 'job was lost by the worker (stalled or crashed)',
    messageFa: 'پردازش این کار متوقف شد و انجام نشد؛ توکنی از شما کسر نشد. دوباره تلاش کنید.',
  };
}

/**
 * Fail a job whose processing ended without runJob's own bookkeeping: only if its row is still
 * queued/running (markFailed is guarded, so a job runJob already finished is left alone), then
 * release its reservation and run the after-job hooks (webhook, analytics). Returns true if it
 * changed the row.
 */
export async function failLostJob(runtime: WorkerRuntimeWithBilling, payload: JobPayload, body: ApiErrorBody = lostJobBody()): Promise<boolean> {
  const deps: LifecycleDeps = { db: runtime.db, redis: runtime.redis, now: runtime.now };
  if (!(await markFailed(deps, payload.jobId, payload.type, body, true))) return false;
  if (payload.type === 'render') {
    await settleRenderQuota(runtime.db, payload.jobId, null).catch((err: unknown) => runtime.log.error({ err, jobId: payload.jobId }, 'failed to refund render quota of a lost job'));
  }
  if (payload.reservationId) {
    await runtime.billing.release(runtime.db, payload.reservationId, 'failed').catch((err: unknown) => runtime.log.error({ err, jobId: payload.jobId }, 'failed to release reservation of a lost job'));
  }
  await afterJob(runtime, { payload, status: 'failed', error: body }).catch((err: unknown) => runtime.log.warn({ err, jobId: payload.jobId }, 'after-job hooks of a lost job failed'));
  return true;
}

/**
 * BullMQ `failed` listener: a job failed for the last time. runJob already finalized jobs it
 * processed; this catches failures that never reached it — above all "job stalled more than
 * allowable limit" (the worker process died twice mid-job, e.g. OOM-killed by Chrome/ffmpeg).
 */
export async function onQueueJobFailed(runtime: WorkerRuntimeWithBilling, job: TadvJob | undefined, err: Error | undefined): Promise<boolean> {
  if (!job?.data) return false;
  const stalled = /stalled more than allowable limit/i.test(err?.message ?? '');
  const final = stalled || err?.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
  if (!final) return false;
  const changed = await failLostJob(runtime, job.data as JobPayload);
  if (changed) runtime.log.error({ err, jobId: (job.data as JobPayload).jobId, stalled }, 'job failed outside the runner; finalized');
  return changed;
}

function shutdownBody(): ApiErrorBody {
  return { code: 'SERVICE_UNAVAILABLE', message: 'worker shut down during the job', messageFa: 'پردازش متوقف شد و دوباره تلاش می‌شود.' };
}

export interface StartWorkersOptions {
  queues?: QueueName[];
  processors?: Partial<ProcessorRegistry>;
  concurrency?: Partial<Record<QueueName, number>>;
}

export interface CloseOptions {
  /** Time running jobs get to finish before they are aborted and re-queued (ms, default 30 s). */
  graceMs?: number;
}

export interface RunningWorkers {
  workers: TadvWorker[];
  close(opts?: CloseOptions): Promise<void>;
}

/** Start BullMQ workers for the given queues (default: both pools). */
export function startWorkers(runtime: WorkerRuntimeWithBilling, opts: StartWorkersOptions = {}): RunningWorkers {
  const registry = { ...defaultProcessors, ...opts.processors } as ProcessorRegistry;
  const queues = opts.queues ?? ['render', 'ai'];
  const shutdown = new AbortController();
  const workers = queues.map((name) => {
    const concurrency = opts.concurrency?.[name] ?? (name === 'render' ? runtime.env.RENDER_CONCURRENCY : runtime.env.AI_CONCURRENCY);
    const worker = createQueueWorker(name, runtime.redis, (job, token) => runJob(runtime, job, registry, { shutdownSignal: shutdown.signal, token }), {
      prefix: runtime.queuePrefix,
      concurrency,
      // Renders hold the lock for minutes; BullMQ renews it every lockDuration/2.
      worker: name === 'render' ? { lockDuration: 120_000, stalledInterval: 60_000 } : { lockDuration: 60_000 },
    });
    worker.on('error', (err) => runtime.log.error({ err, queue: name }, 'worker error'));
    worker.on('failed', (job, err) => {
      onQueueJobFailed(runtime, job, err).catch((e: unknown) => runtime.log.error({ err: e, queue: name }, 'finalizing a failed job failed'));
    });
    return worker;
  });
  let closing: Promise<void> | null = null;
  return {
    workers,
    close(closeOpts: CloseOptions = {}) {
      closing ??= (async () => {
        const grace = setTimeout(() => shutdown.abort(new WorkerShutdownError()), closeOpts.graceMs ?? 30_000);
        try {
          await Promise.all(workers.map((w) => w.close()));
        } finally {
          clearTimeout(grace);
          shutdown.abort(new WorkerShutdownError());
        }
        await waitForPendingHooks();
      })();
      return closing;
    },
  };
}
