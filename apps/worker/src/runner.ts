import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { eq, schema } from '@tadvingari/db';
import { createQueueWorker, type JobPayload, type TadvJob, type TadvWorker } from '@tadvingari/queue';
import { AppError, jobInputSchemas, type ApiErrorBody, type JobType, type QueueName } from '@tadvingari/shared';
import { classifyError, JobCanceledError, WorkerShutdownError } from './errors';
import { afterJob, waitForPendingHooks, type FinishedJob } from './hooks';
import {
  getJobStatus,
  markAwaitingConfirmation,
  markFailed,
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

  if (!(await markRunning(deps, jobId, type, attempt))) {
    const status = await getJobStatus(runtime.db, jobId);
    log.warn({ status }, 'job not runnable; skipping');
    if (status === 'canceled') await releaseReservation('canceled');
    return status === 'canceled' ? 'canceled' : 'skipped';
  }

  const controller = new AbortController();
  const onShutdown = () => controller.abort(new WorkerShutdownError());
  if (o.shutdownSignal?.aborted) onShutdown();
  o.shutdownSignal?.addEventListener('abort', onShutdown, { once: true });
  let workDir: string | undefined;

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
        if (controller.signal.aborted) throw controller.signal.reason ?? new JobCanceledError(jobId);
        const ok = await reportProgress(deps, jobId, type, percent, messageFa);
        if (!ok) {
          controller.abort(new JobCanceledError(jobId));
          throw new JobCanceledError(jobId);
        }
        await job.updateProgress(Math.round(percent)).catch(() => undefined);
      },
      async workDir() {
        workDir ??= await mkdtemp(path.join(tmpdir(), `tadv-${type}-`));
        return workDir;
      },
    } as ProcessorContext;

    const processor = registry[type] as JobProcessor<JobType>;
    const result: ProcessorResult = await processor(ctx);
    if (controller.signal.aborted) throw controller.signal.reason ?? new JobCanceledError(jobId);

    if (result.status === 'awaiting_confirmation') {
      await markAwaitingConfirmation(deps, jobId, type, result);
      return 'awaiting_confirmation';
    }

    const [row] = await runtime.db
      .select({ tokensReserved: schema.jobs.tokensReserved })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId))
      .limit(1);
    const reserved = row?.tokensReserved ?? 0;
    const tokensCharged = Math.max(0, Math.min(result.tokensCharged ?? reserved, reserved));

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
    if (payload.reservationId) {
      // Never fail (and thus retry) a finished job because of billing; reconciliation sweeps stale reservations.
      try {
        await runtime.billing.settle(runtime.db, payload.reservationId, tokensCharged);
      } catch (err) {
        log.error({ err, reservationId: payload.reservationId }, 'failed to settle reservation');
      }
    }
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
