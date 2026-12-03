/*
 * Re-enqueue DB jobs that are `queued` in Postgres but missing from BullMQ (e.g. after a Redis
 * restart without AOF, a flush, or a failover). Postgres `jobs` is the source of truth and the
 * BullMQ job id equals `jobs.id`, so re-adding is idempotent: a job that already exists in BullMQ
 * is never duplicated.
 *
 *   pnpm --filter @tadvingari/ops-check requeue            # dry run: list orphans
 *   pnpm --filter @tadvingari/ops-check requeue --apply    # re-enqueue them
 *   flags: --limit N (default 1000), --older-than SEC (default 60; skips jobs the API may still be enqueueing)
 *
 * Jobs stuck in `running` are not touched: whether a half-finished job may run again is the
 * processor's decision (docs/ops/runbook.md, "Stuck jobs").
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { closeQueues, closeRedis, createRedis, enqueueJob, getQueue, PRIORITY, type JobPayload, type PriorityLevel, type Redis } from '@tadvingari/queue';
import { loadEnv, queueForJobType, type JobType } from '@tadvingari/shared';
import pg from 'pg';

export interface QueuedJobRow {
  id: string;
  type: JobType;
  priority: number;
  user_id: string | null;
  team_id: string | null;
  project_id: string | null;
  wallet_id: string | null;
  reservation_id: string | null;
  api_key_id: string | null;
  input: Record<string, unknown>;
  created_at: Date;
}

/** Map the stored BullMQ priority number back to a level (unknown values → normal). */
export function priorityLevel(priority: number): PriorityLevel {
  if (priority === PRIORITY.high) return 'high';
  if (priority === PRIORITY.low) return 'low';
  return 'normal';
}

export function payloadFromRow(row: QueuedJobRow): JobPayload {
  return {
    jobId: row.id,
    type: row.type,
    input: row.input as JobPayload['input'],
    userId: row.user_id,
    teamId: row.team_id,
    projectId: row.project_id,
    walletId: row.wallet_id,
    reservationId: row.reservation_id,
    apiKeyId: row.api_key_id,
    requestedAt: new Date(row.created_at).toISOString(),
  };
}

export interface OrphanOptions {
  prefix: string;
  limit?: number;
  /** Only consider jobs created at least this many seconds ago. */
  olderThanSec?: number;
}

/** DB jobs with status `queued` that BullMQ does not know about. */
export async function findOrphanedJobs(db: pg.ClientBase | pg.Pool, redis: Redis, opts: OrphanOptions): Promise<QueuedJobRow[]> {
  const { rows } = await db.query<QueuedJobRow>(
    `SELECT id, type::text AS type, priority, user_id, team_id, project_id, wallet_id, reservation_id, api_key_id, input, created_at
       FROM jobs
      WHERE status = 'queued' AND created_at <= now() - make_interval(secs => $1)
      ORDER BY created_at
      LIMIT $2`,
    [opts.olderThanSec ?? 60, opts.limit ?? 1000],
  );
  const orphans: QueuedJobRow[] = [];
  for (const row of rows) {
    const job = await getQueue(queueForJobType(row.type), redis, { prefix: opts.prefix }).getJob(row.id);
    if (!job) orphans.push(row);
  }
  return orphans;
}

export interface RequeueResult {
  orphans: QueuedJobRow[];
  requeued: string[];
}

export async function requeueOrphanedJobs(db: pg.ClientBase | pg.Pool, redis: Redis, opts: OrphanOptions & { apply: boolean }): Promise<RequeueResult> {
  const orphans = await findOrphanedJobs(db, redis, opts);
  const requeued: string[] = [];
  if (opts.apply) {
    for (const row of orphans) {
      await enqueueJob(redis, payloadFromRow(row), { prefix: opts.prefix, priority: priorityLevel(row.priority) });
      requeued.push(row.id);
    }
  }
  return { orphans, requeued };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { apply: { type: 'boolean', default: false }, limit: { type: 'string' }, 'older-than': { type: 'string' } },
  });
  const env = loadEnv(process.env);
  const limit = values.limit === undefined ? 1000 : Number(values.limit);
  const olderThanSec = values['older-than'] === undefined ? 60 : Number(values['older-than']);
  if (!Number.isInteger(limit) || limit <= 0) throw new Error('--limit must be a positive integer');
  if (!Number.isFinite(olderThanSec) || olderThanSec < 0) throw new Error('--older-than must be >= 0 seconds');
  const db = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, application_name: 'tadv-requeue' });
  const redis = createRedis(env.REDIS_URL);
  try {
    const res = await requeueOrphanedJobs(db, redis, { prefix: env.QUEUE_PREFIX, limit, olderThanSec, apply: values.apply });
    for (const o of res.orphans) console.log(`${o.id}\t${o.type}\tpriority=${priorityLevel(o.priority)}\tcreated=${new Date(o.created_at).toISOString()}`);
    console.log(values.apply ? `requeued ${res.requeued.length} job(s)` : `${res.orphans.length} orphaned job(s); re-run with --apply to enqueue`);
    return 0;
  } finally {
    await closeQueues(redis);
    await closeRedis(redis);
    await db.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
