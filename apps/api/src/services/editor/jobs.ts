import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ensureMonthlyGrants, getBalance, getOrCreateWallet, holdRenderQuota, release, refundRenderHold, RENDER_QUOTA_INPUT_KEY, reserve, settle, settleRenderQuota, type RenderQuotaHold, type WalletRow } from '@tadvingari/billing';
import { and, desc, eq, inArray, isNull, schema, sql, type DbOrTx } from '@tadvingari/db';
import { getQueue, PRIORITY, publishProgress, removeQueuedJob, type PriorityLevel } from '@tadvingari/queue';
import {
  AppError,
  errorBody,
  isTerminalJobStatus,
  JOB_STATUS_LABELS_FA,
  JOB_TYPE_LABELS_FA,
  jobInputSchemas,
  OP_COSTS,
  queueForJobType,
  tokenOpForJobType,
  type JobDto,
  type JobInput,
  type JobStatus,
  type JobType,
} from '@tadvingari/shared';
import type { OwnerContext } from '../../lib/context';
import { assertResourceAccess, assertUuid, beforeCursor, decodeCursor, encodeCursor, page, rethrowInsufficient } from './common';

export type JobRow = typeof schema.jobs.$inferSelect;

const NOT_FOUND_FA = 'کار موردنظر پیدا نشد.';

export interface JobDownload {
  url: string;
  expiresAt: string;
  filename: string;
}

/** Wire shape of a job: the shared JobDto plus Persian labels and, for finished renders, a download link. */
export interface JobView extends JobDto {
  typeLabelFa: string;
  statusLabelFa: string;
  queuePriority: PriorityLevel;
  download: JobDownload | null;
}

function priorityLevel(p: number): PriorityLevel {
  if (p <= PRIORITY.high) return 'high';
  if (p >= PRIORITY.low) return 'low';
  return 'normal';
}

/** Signed download of a succeeded render (output.assetId → asset storage key). */
export async function renderDownload(app: FastifyInstance, job: JobRow): Promise<JobDownload | null> {
  if (job.type !== 'render' || job.status !== 'succeeded' || !job.output || typeof job.output.assetId !== 'string') return null;
  const assetId = job.output.assetId;
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return null;
  const [asset] = await app.db
    .select({ key: schema.assets.storageKey })
    .from(schema.assets)
    .where(and(eq(schema.assets.id, assetId), isNull(schema.assets.deletedAt)));
  if (!asset) return null;
  const ttl = app.env.SIGNED_URL_TTL_SEC;
  const quality = typeof job.output.quality === 'string' ? job.output.quality : 'video';
  const filename = `tadvingari-${quality}-${job.id.slice(0, 8)}.mp4`;
  const url = await app.storage.getSignedDownloadUrl(asset.key, { expiresInSec: ttl, filename });
  return { url, expiresAt: new Date(app.now().getTime() + ttl * 1000).toISOString(), filename };
}

export async function jobToDto(app: FastifyInstance, job: JobRow): Promise<JobView> {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    input: job.input,
    output: job.output ?? null,
    error: job.error ? { code: job.error.code, message: job.error.message, messageFa: job.error.messageFa } : null,
    projectId: job.projectId,
    tokensReserved: job.tokensReserved,
    tokensCharged: job.tokensCharged,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
    typeLabelFa: JOB_TYPE_LABELS_FA[job.type],
    statusLabelFa: JOB_STATUS_LABELS_FA[job.status],
    queuePriority: priorityLevel(job.priority),
    download: await renderDownload(app, job),
  };
}

/** Load a job the user may see (own personal job, or a job of a team they belong to). */
export async function loadJob(app: FastifyInstance, userId: string, id: string, permission: 'projects.view' | 'projects.edit' = 'projects.view'): Promise<JobRow> {
  assertUuid(id, NOT_FOUND_FA);
  const [job] = await app.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).limit(1);
  if (!job) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
  if (job.teamId) {
    // The creator may always act on their own job; other members need the team permission.
    if (job.userId !== userId) await assertResourceAccess(app.db, userId, { ownerType: 'team', userId: job.userId, teamId: job.teamId }, permission, NOT_FOUND_FA);
    else await assertResourceAccess(app.db, userId, { ownerType: 'team', userId: job.userId, teamId: job.teamId }, 'projects.view', NOT_FOUND_FA);
  } else if (job.userId !== userId) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
  return job;
}

export async function listJobs(
  app: FastifyInstance,
  ctx: OwnerContext,
  q: { projectId?: string; type?: JobType; status?: JobStatus; cursor?: string; limit: number },
): Promise<{ items: JobRow[]; nextCursor: string | null }> {
  const cursor = decodeCursor(q.cursor);
  if (q.projectId) assertUuid(q.projectId);
  const rows = await app.db
    .select()
    .from(schema.jobs)
    .where(
      and(
        ctx.teamId ? eq(schema.jobs.teamId, ctx.teamId) : and(eq(schema.jobs.userId, ctx.userId), isNull(schema.jobs.teamId)),
        q.projectId ? eq(schema.jobs.projectId, q.projectId) : undefined,
        q.type ? eq(schema.jobs.type, q.type) : undefined,
        q.status ? eq(schema.jobs.status, q.status) : undefined,
        beforeCursor(cursor, schema.jobs.createdAt, schema.jobs.id),
      ),
    )
    .orderBy(desc(schema.jobs.createdAt), desc(schema.jobs.id))
    .limit(q.limit + 1);
  return page(rows, q.limit, (r) => encodeCursor(r));
}

// ---------------------------------------------------------------------------------------------
// Wallet helpers
// ---------------------------------------------------------------------------------------------

/** Wallet of the context after issuing any due monthly grant. */
export async function contextWallet(app: FastifyInstance, ctx: { userId: string; teamId: string | null }): Promise<WalletRow> {
  const owner = ctx.teamId ? ({ type: 'team', teamId: ctx.teamId } as const) : ({ type: 'user', userId: ctx.userId } as const);
  await ensureMonthlyGrants(app.db, { owner, now: app.now() });
  return getOrCreateWallet(app.db, owner);
}

export async function availableTokens(db: DbOrTx, walletId: string, now: Date): Promise<number> {
  return (await getBalance(db, walletId, { now })).available;
}

// ---------------------------------------------------------------------------------------------
// Create + enqueue
// ---------------------------------------------------------------------------------------------

export interface CreateJobParams<T extends JobType> {
  type: T;
  input: JobInput<T>;
  ctx: { userId: string; teamId: string | null };
  projectId: string | null;
  /** Tokens to reserve now (0 = free or charged later, e.g. on confirm). */
  reserveTokens: number;
  priority: PriorityLevel;
  /** Wallet that pays (required when reserveTokens > 0). */
  wallet: WalletRow | null;
  apiKeyId?: string | null;
  /** Extra fields stored on the DB row's `input` (not sent to the worker). */
  rowInputExtra?: Record<string, unknown>;
  /**
   * Render seconds to take from the monthly render quota atomically with the job (renders): the
   * hold is stored on the row and reconciled by the worker (true-up on success, refund on
   * cancel / failure).
   */
  renderQuota?: { userId: string; teamId: string | null; seconds: number };
}

export interface CreatedJob {
  job: JobRow;
  reservedTokens: number;
}

/**
 * Reserve tokens (402 with a Persian top-up hint when insufficient), insert the `jobs` row and
 * enqueue it on its BullMQ queue (job id = row id). If enqueueing fails the reservation is released
 * and the row marked failed (503).
 */
export async function createAndEnqueueJob<T extends JobType>(app: FastifyInstance, p: CreateJobParams<T>): Promise<CreatedJob> {
  const now = app.now();
  const jobId = randomUUID();
  const input = jobInputSchemas[p.type].parse(p.input) as JobInput<T>;
  let reservationId: string | null = null;
  if (p.reserveTokens > 0) {
    if (!p.wallet) throw new Error('wallet required to reserve tokens');
    try {
      const r = await reserve(app.db, { walletId: p.wallet.id, amount: p.reserveTokens, op: tokenOpForJobType(p.type), jobId, userId: p.ctx.userId, now });
      reservationId = r.id;
    } catch (err) {
      rethrowInsufficient(err, { op: p.type });
    }
  }
  let hold: RenderQuotaHold | null = null;
  if (p.renderQuota) {
    try {
      hold = await holdRenderQuota(app.db, { ...p.renderQuota, now });
    } catch (err) {
      if (reservationId) await release(app.db, reservationId, 'quota_exceeded').catch(() => undefined);
      throw err;
    }
  }
  let job: JobRow;
  try {
    const [row] = await app.db
      .insert(schema.jobs)
      .values({
        id: jobId,
        type: p.type,
        status: 'queued',
        queue: queueForJobType(p.type),
        priority: PRIORITY[p.priority],
        userId: p.ctx.userId,
        teamId: p.ctx.teamId,
        projectId: p.projectId,
        walletId: p.wallet?.id ?? null,
        apiKeyId: p.apiKeyId ?? null,
        input: { ...(input as Record<string, unknown>), ...(p.rowInputExtra ?? {}), ...(hold ? { [RENDER_QUOTA_INPUT_KEY]: hold } : {}) },
        reservationId,
        tokensReserved: p.reserveTokens,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    job = row!;
  } catch (err) {
    if (reservationId) await release(app.db, reservationId, 'job_insert_failed').catch(() => undefined);
    if (hold) await refundRenderHold(app.db, hold).catch(() => undefined);
    throw err;
  }
  await enqueueRow(app, job, input, p.priority);
  return { job, reservedTokens: p.reserveTokens };
}

async function enqueueRow<T extends JobType>(app: FastifyInstance, job: JobRow, input: JobInput<T>, priority: PriorityLevel): Promise<void> {
  try {
    await app.enqueue(
      {
        jobId: job.id,
        type: job.type as T,
        input,
        userId: job.userId,
        teamId: job.teamId,
        projectId: job.projectId,
        walletId: job.walletId,
        reservationId: job.reservationId,
        apiKeyId: job.apiKeyId,
        requestedAt: app.now().toISOString(),
      },
      { priority },
    );
  } catch (err) {
    app.log.error({ err, jobId: job.id }, 'enqueue failed');
    if (job.reservationId) await release(app.db, job.reservationId, 'enqueue_failed').catch(() => undefined);
    await settleRenderQuota(app.db, job.id, null).catch(() => undefined);
    await app.db
      .update(schema.jobs)
      .set({ status: 'failed', error: errorBody('SERVICE_UNAVAILABLE'), finishedAt: app.now() })
      .where(eq(schema.jobs.id, job.id));
    throw new AppError('SERVICE_UNAVAILABLE', { messageFa: 'صف پردازش در دسترس نیست؛ کمی بعد دوباره تلاش کنید. توکنی از شما کسر نشد.' });
  }
}

// ---------------------------------------------------------------------------------------------
// Cancel / confirm
// ---------------------------------------------------------------------------------------------

const CANCELABLE: JobStatus[] = ['queued', 'running', 'awaiting_confirmation'];

/**
 * Cancel a job that has not finished. Waiting BullMQ jobs are removed; a running job notices the
 * status change at its next progress report (the worker never resurrects a canceled row). Any
 * token reservation is released (idempotent with the worker's own release).
 */
export async function cancelJob(app: FastifyInstance, job: JobRow): Promise<JobRow> {
  if (isTerminalJobStatus(job.status)) throw new AppError('JOB_NOT_CANCELABLE', { details: { status: job.status } });
  const now = app.now();
  const rows = await app.db
    .update(schema.jobs)
    .set({ status: 'canceled', finishedAt: now })
    .where(
      and(
        eq(schema.jobs.id, job.id),
        inArray(schema.jobs.status, CANCELABLE),
        // Past the worker's commit point the paid output is being stored: canceling would refund
        // the tokens while the result stays in the library.
        sql`coalesce((${schema.jobs.input} ->> 'finalizing')::boolean, false) = false`,
      ),
    )
    .returning();
  if (rows.length === 0) {
    const [cur] = await app.db.select({ status: schema.jobs.status, input: schema.jobs.input }).from(schema.jobs).where(eq(schema.jobs.id, job.id)).limit(1);
    if (cur?.status === 'running' && (cur.input as Record<string, unknown>).finalizing === true) {
      throw new AppError('JOB_NOT_CANCELABLE', { messageFa: 'خروجی این کار در حال ذخیره است و دیگر لغو نمی‌شود.', details: { status: cur.status, finalizing: true } });
    }
    throw new AppError('JOB_NOT_CANCELABLE');
  }
  const canceled = rows[0]!;
  await removeQueuedJob(app.redis, job.type, job.id, { prefix: app.deps.queuePrefix }).catch((err: unknown) => app.log.warn({ err, jobId: job.id }, 'removing queued job failed'));
  if (job.reservationId) await release(app.db, job.reservationId, 'canceled').catch((err: unknown) => app.log.error({ err, jobId: job.id }, 'release on cancel failed'));
  await settleRenderQuota(app.db, job.id, null).catch((err: unknown) => app.log.error({ err, jobId: job.id }, 'render quota refund on cancel failed'));
  await publishProgress(app.redis, { jobId: job.id, type: job.type, status: 'canceled', progress: canceled.progress, messageFa: 'لغو شد', ts: now.getTime() }).catch((err: unknown) =>
    app.log.warn({ err, jobId: job.id }, 'publishing cancel event failed'),
  );
  return canceled;
}

/** Tokens an awaiting job costs on confirmation (from its stored estimate). */
export function confirmationCost(job: JobRow): number {
  const v = (job.input as Record<string, unknown>).estimatedTokens;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

/**
 * Confirm an expensive operation after its preview (`awaiting_confirmation`): reserve the
 * estimated tokens (402 if insufficient — the job stays awaiting so the user can top up and retry),
 * mark the input confirmed and enqueue the final run.
 */
export async function confirmJob(app: FastifyInstance, job: JobRow, userId: string): Promise<CreatedJob> {
  if (job.status !== 'awaiting_confirmation') {
    throw new AppError('CONFLICT', { messageFa: 'این کار منتظر تأیید نیست.', details: { status: job.status } });
  }
  const op = tokenOpForJobType(job.type);
  if (!OP_COSTS[op].requiresConfirmation) throw new AppError('CONFLICT', { messageFa: 'این نوع کار نیاز به تأیید ندارد.' });
  const tokens = confirmationCost(job);
  const ctx = { userId: job.userId ?? userId, teamId: job.teamId };
  // Same owner as at creation → same wallet (also issues any monthly grant that became due).
  const wallet = await contextWallet(app, ctx);
  const input = { ...(job.input as Record<string, unknown>), confirmed: true, confirmedAt: app.now().toISOString(), confirmedBy: userId };
  // Lock the job row, re-check its status, reserve and transition in ONE transaction. Two
  // overlapping confirms used to both reserve (reserve() is idempotent per jobId and returned the
  // winner's reservation to the loser), and the loser then released the winner's live reservation
  // ('confirm_race') — the confirmed job ran without ever being charged.
  const updated = await app.db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ status: schema.jobs.status, reservationId: schema.jobs.reservationId, tokensReserved: schema.jobs.tokensReserved })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, job.id))
      .for('update');
    if (!locked || locked.status !== 'awaiting_confirmation') {
      throw new AppError('CONFLICT', { messageFa: 'وضعیت این کار تغییر کرده است.', details: { status: locked?.status ?? null } });
    }
    // The paid preview's hold is normally settled by the worker before the job parks; if it is
    // still open, the preview was delivered — charge it now so reserve() below (idempotent per
    // job on active holds) opens a fresh reservation for the final run.
    if (locked.reservationId) {
      await settle(tx, locked.reservationId, locked.tokensReserved).catch((err: unknown) => {
        if (!(err instanceof AppError && err.code === 'CONFLICT')) throw err;
      });
    }
    let reservationId: string | null = null;
    if (tokens > 0) {
      try {
        reservationId = (await reserve(tx, { walletId: wallet.id, amount: tokens, op, jobId: job.id, userId, now: app.now() })).id;
      } catch (err) {
        rethrowInsufficient(err, { op, jobId: job.id });
      }
    }
    const rows = await tx
      .update(schema.jobs)
      .set({ status: 'queued', progress: 0, input, reservationId, tokensReserved: tokens, walletId: wallet.id, error: null, finishedAt: null })
      .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.status, 'awaiting_confirmation')))
      .returning();
    if (rows.length === 0) throw new AppError('CONFLICT', { messageFa: 'وضعیت این کار تغییر کرده است.' });
    return rows[0]!;
  });
  // The preview run left a finished BullMQ job with the same id; remove it so the id can be reused.
  const queue = getQueue(queueForJobType(job.type), app.redis, { prefix: app.deps.queuePrefix });
  const previous = await queue.getJob(job.id);
  if (previous) await previous.remove().catch((err: unknown) => app.log.warn({ err, jobId: job.id }, 'removing preview job failed'));
  const workerInput = jobInputSchemas[job.type].parse(input) as JobInput;
  await enqueueRow(app, updated, workerInput, priorityLevel(updated.priority));
  await publishProgress(app.redis, { jobId: job.id, type: job.type, status: 'queued', progress: 0, messageFa: 'تأیید شد؛ در صف پردازش', ts: app.now().getTime() }).catch(() => undefined);
  return { job: updated, reservedTokens: tokens };
}
