import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Queue, Worker, type Job } from 'bullmq';
import { approveDueCommissions, processAccountDeletions } from '@tadvingari/api/maintenance';
import { ensureMonthlyGrants, release, runBillingMaintenance, settle, type WalletOwner } from '@tadvingari/billing';
import { and, asc, eq, gt, inArray, isNull, lt, schema } from '@tadvingari/db';
import { getQueue, type JobPayload } from '@tadvingari/queue';
import { queueForJobType } from '@tadvingari/shared';
import { failLostJob } from './runner';
import type { WorkerRuntimeWithBilling } from './runtime';
import type { WorkerRuntime } from './types';

/** BullMQ queue (same prefix as the job queues) that runs the repeatable maintenance tasks. */
export const MAINTENANCE_QUEUE = 'maintenance';

export const MAINTENANCE_TASKS = ['billing-maintenance', 'monthly-grants', 'temp-cleanup', 'account-deletions', 'affiliate-commissions', 'stuck-jobs', 'stale-uploads'] as const;
export type MaintenanceTask = (typeof MAINTENANCE_TASKS)[number];

/** Repeat interval of each task (ms). */
export const MAINTENANCE_EVERY: Record<MaintenanceTask, number> = {
  /** Expire grants/subscriptions, release stale reservations, subscription cycle grants. */
  'billing-maintenance': 10 * 60_000,
  /** Free monthly gifts and plan grants without a subscription (Jalali month; idempotent). */
  'monthly-grants': 6 * 3600_000,
  /** Leftover job/render temp dirs (crashed processes). */
  'temp-cleanup': 3600_000,
  /** Anonymize accounts whose 14-day deletion grace period ended (apps/api account-deletion). */
  'account-deletions': 24 * 3600_000,
  /** Approve affiliate commissions past their hold period (apps/api referrals). */
  'affiliate-commissions': 24 * 3600_000,
  /** Fail jobs whose BullMQ job is gone or finished while the row still says queued/running. */
  'stuck-jobs': 10 * 60_000,
  /** Fail uploads that were never completed and delete their staged objects. */
  'stale-uploads': 3600_000,
};

/** A queued/running row untouched (no progress) for this long is checked against BullMQ. */
export const STUCK_JOB_MS = 15 * 60_000;
/** Uploads still pending/processing after this long are abandoned. */
export const STALE_UPLOAD_MS = 24 * 3600_000;

/** Temp dirs older than this are removed by `temp-cleanup` (longer than any render timeout). */
export const TEMP_MAX_AGE_MS = 6 * 3600_000;
/** Users/teams processed per page by `monthly-grants`. */
const GRANT_PAGE = 500;

export interface MaintenanceOptions {
  /** temp-cleanup: directories to sweep (default: OS tmp `tadv-*` dirs + RENDER_WORKDIR). */
  tempRoots?: { dir: string; prefix?: string }[];
  tempMaxAgeMs?: number;
}

async function sweep(root: { dir: string; prefix?: string }, cutoff: number): Promise<number> {
  let entries: string[];
  try {
    entries = await readdir(root.dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of entries) {
    if (root.prefix && !name.startsWith(root.prefix)) continue;
    const full = path.join(root.dir, name);
    try {
      const st = await stat(full);
      if (st.mtimeMs > cutoff) continue;
      await rm(full, { recursive: true, force: true });
      removed += 1;
    } catch {
      // vanished or not ours to delete: skip
    }
  }
  return removed;
}

/** Remove stale job/render temp directories. Returns the number removed. */
export async function cleanupTempDirs(runtime: Pick<WorkerRuntime, 'env' | 'now'>, opts: MaintenanceOptions = {}): Promise<number> {
  const cutoff = runtime.now().getTime() - (opts.tempMaxAgeMs ?? TEMP_MAX_AGE_MS);
  const roots = opts.tempRoots ?? [
    { dir: tmpdir(), prefix: 'tadv-' },
    { dir: path.join(tmpdir(), 'tadvingari-render') },
    { dir: path.resolve(runtime.env.RENDER_WORKDIR) },
  ];
  let removed = 0;
  for (const root of roots) removed += await sweep(root, cutoff);
  return removed;
}

/**
 * Make sure every active user and team got this month's tokens (free monthly gift, plan grants
 * for plans set without a subscription, due subscription cycles). `ensureMonthlyGrants` is
 * idempotent per owner and Jalali month, so running this often is safe.
 */
export async function runMonthlyGrants(runtime: Pick<WorkerRuntime, 'db' | 'log' | 'now'>): Promise<{ owners: number; grants: number; failures: number }> {
  const now = runtime.now();
  let owners = 0;
  let grants = 0;
  let failures = 0;
  const grant = async (owner: WalletOwner) => {
    owners += 1;
    try {
      grants += (await ensureMonthlyGrants(runtime.db, { owner, now })).filter((g) => !g.duplicate).length;
    } catch (err) {
      failures += 1;
      runtime.log.warn({ err, owner }, 'monthly grant failed');
    }
  };
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const rows = await runtime.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.status, 'active'), gt(schema.users.id, after)))
      .orderBy(asc(schema.users.id))
      .limit(GRANT_PAGE);
    for (const r of rows) await grant({ type: 'user', userId: r.id });
    if (rows.length < GRANT_PAGE) break;
    after = rows.at(-1)!.id;
  }
  after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const rows = await runtime.db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(and(isNull(schema.teams.deletedAt), gt(schema.teams.id, after)))
      .orderBy(asc(schema.teams.id))
      .limit(GRANT_PAGE);
    for (const r of rows) await grant({ type: 'team', teamId: r.id });
    if (rows.length < GRANT_PAGE) break;
    after = rows.at(-1)!.id;
  }
  return { owners, grants, failures };
}

/**
 * Jobs whose row is still queued/running but that no worker will ever finish: the BullMQ job was
 * lost (Redis flush, removed) or ended without the runner's bookkeeping (stalled past the limit
 * while no worker listened). They are failed, their tokens released and their hooks run.
 */
export async function failStuckJobs(runtime: WorkerRuntime): Promise<{ checked: number; failed: number }> {
  const cutoff = new Date(runtime.now().getTime() - STUCK_JOB_MS);
  const rows = await runtime.db
    .select()
    .from(schema.jobs)
    .where(and(inArray(schema.jobs.status, ['queued', 'running']), lt(schema.jobs.updatedAt, cutoff)))
    .orderBy(asc(schema.jobs.updatedAt))
    .limit(200);
  const withBilling: WorkerRuntimeWithBilling = 'billing' in runtime ? (runtime as WorkerRuntimeWithBilling) : { ...runtime, billing: { settle, release } };
  let failed = 0;
  for (const row of rows) {
    const job = await getQueue(queueForJobType(row.type), runtime.redis, { prefix: runtime.queuePrefix }).getJob(row.id);
    const state = job ? await job.getState() : 'missing';
    if (state !== 'missing' && state !== 'failed' && state !== 'completed' && state !== 'unknown') continue;
    const payload: JobPayload = job?.data ?? {
      jobId: row.id,
      type: row.type,
      input: row.input as JobPayload['input'],
      userId: row.userId,
      teamId: row.teamId,
      projectId: row.projectId,
      walletId: row.walletId,
      reservationId: row.reservationId,
      apiKeyId: row.apiKeyId,
      requestedAt: row.createdAt.toISOString(),
    };
    if (await failLostJob(withBilling, payload)) {
      failed += 1;
      runtime.log.error({ jobId: row.id, type: row.type, state }, 'stuck job failed by maintenance');
    }
  }
  return { checked: rows.length, failed };
}

/** Abandoned uploads: pending (never completed) or stuck processing → failed, objects deleted. */
export async function failStaleUploads(runtime: Pick<WorkerRuntime, 'db' | 'storage' | 'log' | 'now'>): Promise<{ failed: number }> {
  const cutoff = new Date(runtime.now().getTime() - STALE_UPLOAD_MS);
  const rows = await runtime.db
    .update(schema.assets)
    .set({ status: 'failed' })
    .where(and(inArray(schema.assets.status, ['pending', 'processing']), lt(schema.assets.updatedAt, cutoff), isNull(schema.assets.deletedAt)))
    .returning({ id: schema.assets.id, storageKey: schema.assets.storageKey, meta: schema.assets.meta });
  for (const r of rows) {
    const staged = typeof r.meta?.uploadKey === 'string' ? r.meta.uploadKey : null;
    for (const key of [r.storageKey, staged]) {
      if (key) await runtime.storage.deleteObject(key).catch((err: unknown) => runtime.log.warn({ err, key }, 'deleting abandoned upload failed'));
    }
  }
  return { failed: rows.length };
}

/** Run one maintenance task now (used by the repeatable job and by tests/ops scripts). */
export async function runMaintenanceTask(runtime: WorkerRuntime, task: MaintenanceTask, opts: MaintenanceOptions = {}): Promise<Record<string, unknown>> {
  switch (task) {
    case 'billing-maintenance':
      return { ...(await runBillingMaintenance(runtime.db, runtime.now())) };
    case 'monthly-grants':
      return await runMonthlyGrants(runtime);
    case 'temp-cleanup':
      return { removed: await cleanupTempDirs(runtime, opts) };
    case 'account-deletions': {
      const ids = await processAccountDeletions(runtime.db, runtime.now());
      return { anonymized: ids.length };
    }
    case 'affiliate-commissions':
      return { approved: await approveDueCommissions(runtime.db, { now: runtime.now() }) };
    case 'stuck-jobs':
      return await failStuckJobs(runtime);
    case 'stale-uploads':
      return await failStaleUploads(runtime);
  }
}

export interface RunningScheduler {
  queue: Queue;
  worker: Worker;
  /**
   * Stop taking maintenance jobs. A task still running after `timeoutMs` (default: wait) is
   * abandoned (every task is idempotent and runs again on its next occurrence).
   */
  close(opts?: { timeoutMs?: number }): Promise<void>;
}

/**
 * Register the repeatable maintenance jobs (BullMQ job schedulers: one per task, upserted so
 * several worker processes never duplicate them) and start a concurrency-1 worker for them.
 */
export async function startScheduler(runtime: WorkerRuntime, opts: MaintenanceOptions & { every?: Partial<Record<MaintenanceTask, number>> } = {}): Promise<RunningScheduler> {
  const prefix = runtime.queuePrefix;
  const queue = new Queue(MAINTENANCE_QUEUE, { connection: runtime.redis, prefix });
  for (const task of MAINTENANCE_TASKS) {
    await queue.upsertJobScheduler(
      task,
      { every: opts.every?.[task] ?? MAINTENANCE_EVERY[task] },
      { name: task, data: { task }, opts: { removeOnComplete: 50, removeOnFail: 100 } },
    );
  }
  const worker = new Worker(
    MAINTENANCE_QUEUE,
    async (job: Job<{ task: MaintenanceTask }>) => {
      const task = job.data.task;
      if (!(MAINTENANCE_TASKS as readonly string[]).includes(task)) throw new Error(`unknown maintenance task ${String(task)}`);
      const started = Date.now();
      const result = await runMaintenanceTask(runtime, task, opts);
      runtime.log.info({ task, ms: Date.now() - started, ...result }, 'maintenance task done');
      return result;
    },
    { connection: runtime.redis, prefix, concurrency: 1, lockDuration: 10 * 60_000 },
  );
  worker.on('failed', (job, err) => runtime.log.error({ err, task: job?.data.task }, 'maintenance task failed'));
  return {
    queue,
    worker,
    async close(closeOpts: { timeoutMs?: number } = {}) {
      const graceful = worker.close();
      if (closeOpts.timeoutMs !== undefined) {
        let timer: NodeJS.Timeout | undefined;
        const timedOut = await Promise.race([
          graceful.then(() => false),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(true), closeOpts.timeoutMs);
          }),
        ]);
        clearTimeout(timer);
        if (timedOut) await worker.close(true);
      } else {
        await graceful;
      }
      await queue.close();
    },
  };
}
