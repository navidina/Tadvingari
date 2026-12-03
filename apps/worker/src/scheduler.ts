import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Queue, Worker, type Job } from 'bullmq';
import { ensureMonthlyGrants, runBillingMaintenance, type WalletOwner } from '@tadvingari/billing';
import { and, asc, eq, gt, isNull, schema } from '@tadvingari/db';
import type { WorkerRuntime } from './types';

/** BullMQ queue (same prefix as the job queues) that runs the repeatable maintenance tasks. */
export const MAINTENANCE_QUEUE = 'maintenance';

export const MAINTENANCE_TASKS = ['billing-maintenance', 'monthly-grants', 'temp-cleanup'] as const;
export type MaintenanceTask = (typeof MAINTENANCE_TASKS)[number];

/** Repeat interval of each task (ms). */
export const MAINTENANCE_EVERY: Record<MaintenanceTask, number> = {
  /** Expire grants/subscriptions, release stale reservations, subscription cycle grants. */
  'billing-maintenance': 10 * 60_000,
  /** Free monthly gifts and plan grants without a subscription (Jalali month; idempotent). */
  'monthly-grants': 6 * 3600_000,
  /** Leftover job/render temp dirs (crashed processes). */
  'temp-cleanup': 3600_000,
};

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

/** Run one maintenance task now (used by the repeatable job and by tests/ops scripts). */
export async function runMaintenanceTask(runtime: WorkerRuntime, task: MaintenanceTask, opts: MaintenanceOptions = {}): Promise<Record<string, unknown>> {
  switch (task) {
    case 'billing-maintenance':
      return { ...(await runBillingMaintenance(runtime.db, runtime.now())) };
    case 'monthly-grants':
      return await runMonthlyGrants(runtime);
    case 'temp-cleanup':
      return { removed: await cleanupTempDirs(runtime, opts) };
  }
}

export interface RunningScheduler {
  queue: Queue;
  worker: Worker;
  close(): Promise<void>;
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
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
