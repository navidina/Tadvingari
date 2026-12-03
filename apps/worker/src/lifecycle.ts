import { and, eq, inArray, schema, sql, type DbOrTx } from '@tadvingari/db';
import { publishProgress } from '@tadvingari/queue';
import type { Redis } from 'ioredis';
import type { ApiErrorBody, JobOutputMap, JobStatus, JobType } from '@tadvingari/shared';

/*
 * Job lifecycle helpers: every state change updates the `jobs` row AND publishes a progress event
 * on `job:<id>` so SSE clients see it. Status transitions are guarded in SQL so a canceled job is
 * never resurrected by a late worker update.
 */

export interface LifecycleDeps {
  db: DbOrTx;
  redis: Redis;
  now?: () => Date;
}

const ACTIVE: JobStatus[] = ['queued', 'running'];

/**
 * Key set in `jobs.input` once a running job reached its commit point (ProcessorContext.commit):
 * from then on its paid output is being stored, so the API refuses to cancel it (a cancel here used
 * to refund the tokens while the stored output stayed in the user's library).
 */
export const FINALIZING_KEY = 'finalizing';

/** running → running + finalizing flag. False if the job is no longer running (canceled meanwhile). */
export async function markFinalizing(deps: LifecycleDeps, jobId: string): Promise<boolean> {
  const rows = await deps.db
    .update(schema.jobs)
    .set({ input: sql`${schema.jobs.input} || jsonb_build_object(${FINALIZING_KEY}::text, true)` })
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'running')))
    .returning({ id: schema.jobs.id });
  return rows.length > 0;
}

function clampProgress(p: number): number {
  return Math.max(0, Math.min(100, Math.round(p * 10) / 10));
}

/** queued/running → running (attempt counter++). Returns false if the job is not runnable (canceled/finished). */
export async function markRunning(deps: LifecycleDeps, jobId: string, type: JobType, attempt: number): Promise<boolean> {
  const now = deps.now?.() ?? new Date();
  const rows = await deps.db
    .update(schema.jobs)
    // A new attempt starts cancelable again (an earlier attempt may have reached its commit point).
    .set({ status: 'running', attempts: attempt, startedAt: sql`coalesce(${schema.jobs.startedAt}, ${now})`, error: null, input: sql`${schema.jobs.input} - ${FINALIZING_KEY}::text` })
    .where(and(eq(schema.jobs.id, jobId), inArray(schema.jobs.status, ACTIVE)))
    .returning({ progress: schema.jobs.progress });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status: 'running', progress: rows[0]!.progress, ts: now.getTime() });
  return true;
}

/** Update progress of a running job. Returns false if the job is no longer running (e.g. canceled). */
export async function reportProgress(deps: LifecycleDeps, jobId: string, type: JobType, progress: number, messageFa?: string): Promise<boolean> {
  const p = clampProgress(progress);
  const rows = await deps.db
    .update(schema.jobs)
    .set({ progress: p })
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'running')))
    .returning({ id: schema.jobs.id });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status: 'running', progress: p, ...(messageFa ? { messageFa } : {}) });
  return true;
}

export interface SucceedInput<T extends JobType> {
  output: JobOutputMap[T];
  tokensCharged: number;
  provider?: string;
  providerCostUsd?: number;
}

export async function markSucceeded<T extends JobType>(deps: LifecycleDeps, jobId: string, type: T, input: SucceedInput<T>): Promise<boolean> {
  const now = deps.now?.() ?? new Date();
  const rows = await deps.db
    .update(schema.jobs)
    .set({
      status: 'succeeded',
      progress: 100,
      output: input.output as unknown as Record<string, unknown>,
      tokensCharged: input.tokensCharged,
      provider: input.provider ?? null,
      providerCostUsd: input.providerCostUsd ?? null,
      finishedAt: now,
      error: null,
    })
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'running')))
    .returning({ id: schema.jobs.id });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status: 'succeeded', progress: 100, output: input.output, ts: now.getTime() });
  return true;
}

export async function markAwaitingConfirmation<T extends JobType>(
  deps: LifecycleDeps,
  jobId: string,
  type: T,
  input: { output: JobOutputMap[T]; provider?: string; providerCostUsd?: number; tokensCharged?: number },
): Promise<boolean> {
  const rows = await deps.db
    .update(schema.jobs)
    .set({
      status: 'awaiting_confirmation',
      progress: 100,
      output: input.output as unknown as Record<string, unknown>,
      provider: input.provider ?? null,
      providerCostUsd: input.providerCostUsd ?? null,
      // The preview's hold (if any) was settled by the runner; confirmation opens a new one.
      reservationId: null,
      tokensReserved: 0,
      tokensCharged: input.tokensCharged ?? 0,
    })
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'running')))
    .returning({ id: schema.jobs.id });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status: 'awaiting_confirmation', progress: 100, output: input.output });
  return true;
}

/**
 * Record a failure. `final` = no retries left → status 'failed'; otherwise the job goes back
 * to 'queued' (BullMQ will retry) and subscribers see the transient error.
 */
export async function markFailed(deps: LifecycleDeps, jobId: string, type: JobType, error: ApiErrorBody, final: boolean): Promise<boolean> {
  const now = deps.now?.() ?? new Date();
  const status: JobStatus = final ? 'failed' : 'queued';
  const rows = await deps.db
    .update(schema.jobs)
    .set({ status, error, ...(final ? { finishedAt: now } : {}) })
    .where(and(eq(schema.jobs.id, jobId), inArray(schema.jobs.status, ACTIVE)))
    .returning({ progress: schema.jobs.progress });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status, progress: rows[0]!.progress, error, ts: now.getTime() });
  return true;
}

/**
 * Put a running job back to 'queued' without counting a failure (worker shutdown): BullMQ
 * re-delivers it to another worker.
 */
export async function markRequeued(deps: LifecycleDeps, jobId: string, type: JobType): Promise<boolean> {
  const rows = await deps.db
    .update(schema.jobs)
    .set({ status: 'queued' })
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'running')))
    .returning({ progress: schema.jobs.progress });
  if (rows.length === 0) return false;
  await publishProgress(deps.redis, { jobId, type, status: 'queued', progress: rows[0]!.progress, messageFa: 'در صف ادامهٔ پردازش' });
  return true;
}

/** Current status of a job row (null if missing). */
export async function getJobStatus(db: DbOrTx, jobId: string): Promise<JobStatus | null> {
  const [row] = await db.select({ status: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
  return row?.status ?? null;
}
