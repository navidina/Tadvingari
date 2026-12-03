import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { UnrecoverableError } from 'bullmq';
import { eq, schema } from '@tadvingari/db';
import { createQueueWorker, type JobPayload, type TadvJob, type TadvWorker } from '@tadvingari/queue';
import {
  AppError,
  errorBody,
  isAppError,
  jobInputSchemas,
  type ApiErrorBody,
  type JobType,
  type QueueName,
} from '@tadvingari/shared';
import { JobCanceledError } from './errors';
import { getJobStatus, markAwaitingConfirmation, markFailed, markRunning, markSucceeded, reportProgress, type LifecycleDeps } from './lifecycle';
import { processors as defaultProcessors } from './processors/index';
import type { WorkerRuntimeWithBilling } from './runtime';
import type { JobProcessor, ProcessorContext, ProcessorRegistry, ProcessorResult } from './types';

export type RunOutcome = 'succeeded' | 'awaiting_confirmation' | 'skipped' | 'canceled';

function toErrorBody(err: unknown): ApiErrorBody {
  if (isAppError(err)) return (err as AppError).toJSON().error;
  const message = err instanceof Error ? err.message : String(err);
  return errorBody('INTERNAL', { message });
}

/** 4xx AppErrors (bad input, insufficient tokens, …) will not succeed on retry. */
function isRetryable(err: unknown): boolean {
  if (err instanceof UnrecoverableError) return false;
  if (isAppError(err)) return (err as AppError).status >= 500;
  return true;
}

/**
 * Run one BullMQ job through its processor with the full lifecycle:
 * running → progress… → succeeded / awaiting_confirmation (settle tokens) or failed (release tokens).
 */
export async function runJob(runtime: WorkerRuntimeWithBilling, job: TadvJob, registry: ProcessorRegistry = defaultProcessors, shutdownSignal?: AbortSignal): Promise<RunOutcome> {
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

  if (!(await markRunning(deps, jobId, type, attempt))) {
    const status = await getJobStatus(runtime.db, jobId);
    log.warn({ status }, 'job not runnable; skipping');
    if (status === 'canceled') await releaseReservation('canceled');
    return status === 'canceled' ? 'canceled' : 'skipped';
  }

  const controller = new AbortController();
  const onShutdown = () => controller.abort(new Error('worker shutting down'));
  shutdownSignal?.addEventListener('abort', onShutdown, { once: true });
  let workDir: string | undefined;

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
    return 'succeeded';
  } catch (err) {
    if (err instanceof JobCanceledError) {
      log.info('job canceled');
      await releaseReservation('canceled');
      return 'canceled';
    }
    const retryable = isRetryable(err);
    const final = !retryable || attempt >= maxAttempts;
    const body = toErrorBody(err);
    log[final ? 'error' : 'warn']({ err, final }, 'job failed');
    await markFailed(deps, jobId, type, body, final);
    if (final) await releaseReservation('failed');
    if (!retryable) throw new UnrecoverableError(body.message);
    throw err;
  } finally {
    shutdownSignal?.removeEventListener('abort', onShutdown);
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface StartWorkersOptions {
  queues?: QueueName[];
  processors?: Partial<ProcessorRegistry>;
  concurrency?: Partial<Record<QueueName, number>>;
}

export interface RunningWorkers {
  workers: TadvWorker[];
  close(): Promise<void>;
}

/** Start BullMQ workers for the given queues (default: both pools). */
export function startWorkers(runtime: WorkerRuntimeWithBilling, opts: StartWorkersOptions = {}): RunningWorkers {
  const registry = { ...defaultProcessors, ...opts.processors } as ProcessorRegistry;
  const queues = opts.queues ?? ['render', 'ai'];
  const shutdown = new AbortController();
  const workers = queues.map((name) => {
    const concurrency = opts.concurrency?.[name] ?? (name === 'render' ? runtime.env.RENDER_CONCURRENCY : runtime.env.AI_CONCURRENCY);
    const worker = createQueueWorker(name, runtime.redis, (job) => runJob(runtime, job, registry, shutdown.signal), {
      prefix: runtime.queuePrefix,
      concurrency,
      worker: name === 'render' ? { lockDuration: 120_000 } : {},
    });
    worker.on('error', (err) => runtime.log.error({ err, queue: name }, 'worker error'));
    return worker;
  });
  return {
    workers,
    async close() {
      shutdown.abort();
      await Promise.all(workers.map((w) => w.close()));
    },
  };
}
