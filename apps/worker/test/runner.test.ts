import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { closeQueues, closeRedis, createRedis, enqueueJob, getQueue, subscribeProgress, type JobPayload, type Redis } from '@tadvingari/queue';
import { AppError, loadEnv, type JobProgressEvent, type JobType } from '@tadvingari/shared';
import { createMemoryStorage } from '@tadvingari/storage';
import {
  createWorkerRuntime,
  markFailed,
  markRunning,
  processors,
  reportProgress,
  startWorkers,
  type ProcessorRegistry,
  type RunningWorkers,
  type WorkerRuntimeWithBilling,
} from '../src/index';
import { JOB_TYPES } from '@tadvingari/shared';

let tdb: TestDatabase;
let redis: Redis;
let runtime: WorkerRuntimeWithBilling;
let running: RunningWorkers;
const prefix = `test-worker-${randomUUID().slice(0, 8)}`;
const settled: { id: string; amount: number }[] = [];
const released: { id: string; reason?: string }[] = [];
let seenWorkDir = '';

const fakeProcessors: Partial<ProcessorRegistry> = {
  bg_remove: async (ctx) => {
    await ctx.progress(30, 'در حال حذف پس‌زمینه');
    seenWorkDir = await ctx.workDir();
    await ctx.progress(80);
    return { output: { assetId: `out-${ctx.input.assetId}` }, tokensCharged: 1, provider: 'mock', providerCostUsd: 0.005 };
  },
  cover: async () => {
    throw new AppError('INSUFFICIENT_TOKENS');
  },
  tts: async () => {
    throw new Error('provider exploded');
  },
  video_gen: async (ctx) => ({ output: { assetId: 'preview', durationSec: ctx.input.durationSec, previewAssetId: 'preview' }, status: 'awaiting_confirmation' }),
};

async function createJob<T extends JobType>(type: T, input: Record<string, unknown>, opts: { reserved?: number; reservationId?: string | null } = {}): Promise<JobPayload<T>> {
  const [row] = await tdb.db
    .insert(schema.jobs)
    .values({ type, queue: type === 'render' ? 'render' : 'ai', input, tokensReserved: opts.reserved ?? 0 })
    .returning();
  return {
    jobId: row!.id,
    type,
    input: input as JobPayload<T>['input'],
    userId: null,
    teamId: null,
    projectId: null,
    walletId: null,
    reservationId: opts.reservationId ?? null,
    requestedAt: new Date().toISOString(),
  };
}

async function waitForStatus(jobId: string, statuses: string[], timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    const [row] = await tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    if (row && statuses.includes(row.status)) return row;
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${statuses.join('|')} (now ${row?.status})`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase('worker');
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_URL: tdb.url });
  redis = createRedis(env.REDIS_URL);
  runtime = createWorkerRuntime({
    env,
    db: tdb.db,
    redis,
    storage: createMemoryStorage(),
    log: pino({ level: 'silent' }),
    queuePrefix: prefix,
    billing: {
      settle: async (_db, id, amount) => {
        settled.push({ id, amount });
        return { reservationId: id, charged: amount, released: 0, balanceAfter: 0 };
      },
      release: async (_db, id, reason) => {
        released.push({ id, reason });
        return { reservationId: id, released: 0 };
      },
    },
  });
  running = startWorkers(runtime, { processors: fakeProcessors, concurrency: { ai: 2, render: 1 } });
});

afterAll(async () => {
  await running?.close();
  for (const q of ['render', 'ai'] as const) await getQueue(q, redis, { prefix }).obliterate({ force: true });
  await closeQueues(redis);
  await closeRedis(redis);
  await tdb?.drop();
});

describe('processor registry', () => {
  it('has a processor for every job type', () => {
    for (const t of JOB_TYPES) expect(typeof processors[t]).toBe('function');
  });
});

describe('runner lifecycle', () => {
  it('runs a job to success, publishes progress, settles tokens and cleans the work dir', async () => {
    const reservationId = randomUUID();
    const p = await createJob('bg_remove', { assetId: 'img1' }, { reserved: 1, reservationId });
    const events: JobProgressEvent[] = [];
    const unsub = await subscribeProgress(redis, p.jobId, (e) => events.push(e));
    await enqueueJob(redis, p, { prefix });
    const row = await waitForStatus(p.jobId, ['succeeded']);
    expect(row.output).toEqual({ assetId: 'out-img1' });
    expect(row.progress).toBe(100);
    expect(row.tokensCharged).toBe(1);
    expect(row.provider).toBe('mock');
    expect(row.attempts).toBe(1);
    expect(row.startedAt).toBeInstanceOf(Date);
    expect(row.finishedAt).toBeInstanceOf(Date);
    await new Promise((r) => setTimeout(r, 100));
    await unsub();
    expect(events.map((e) => e.status)).toEqual(['running', 'running', 'running', 'succeeded']);
    expect(events[1]).toMatchObject({ progress: 30, messageFa: 'در حال حذف پس‌زمینه' });
    expect(settled).toContainEqual({ id: reservationId, amount: 1 });
    expect(seenWorkDir).not.toBe('');
    expect(existsSync(seenWorkDir)).toBe(false);
  });

  it('fails non-retryable AppErrors immediately and releases the reservation', async () => {
    const reservationId = randomUUID();
    const p = await createJob('cover', { title: 'کاور' }, { reserved: 4, reservationId });
    await enqueueJob(redis, p, { prefix, attempts: 3 });
    const row = await waitForStatus(p.jobId, ['failed']);
    expect(row.error).toMatchObject({ code: 'INSUFFICIENT_TOKENS' });
    expect(row.attempts).toBe(1);
    expect(released).toContainEqual({ id: reservationId, reason: 'failed' });
  });

  it('retries generic errors and fails after the last attempt', async () => {
    const p = await createJob('tts', { text: 'سلام' });
    await enqueueJob(redis, p, { prefix, attempts: 2 });
    const row = await waitForStatus(p.jobId, ['failed'], 20_000);
    expect(row.attempts).toBe(2);
    expect(row.error).toMatchObject({ code: 'INTERNAL', message: 'provider exploded' });
  }, 25_000);

  it('rejects invalid input without retrying', async () => {
    const p = await createJob('bg_remove', {});
    await enqueueJob(redis, p, { prefix, attempts: 3 });
    const row = await waitForStatus(p.jobId, ['failed']);
    expect(row.error).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(row.attempts).toBe(1);
  });

  it('supports awaiting_confirmation without charging', async () => {
    const reservationId = randomUUID();
    const p = await createJob('video_gen', { prompt: 'یک گربه زیر باران' }, { reserved: 40, reservationId });
    await enqueueJob(redis, p, { prefix });
    const row = await waitForStatus(p.jobId, ['awaiting_confirmation']);
    expect(row.output).toMatchObject({ previewAssetId: 'preview', durationSec: 5 });
    // A preview of the user's own media is free: the hold is settled at 0 (fully released).
    expect(settled.find((s) => s.id === reservationId)?.amount ?? 0).toBe(0);
    expect(row.reservationId).toBeNull();
  });

  it('skips canceled jobs and releases their reservation', async () => {
    const reservationId = randomUUID();
    const p = await createJob('bg_remove', { assetId: 'x' }, { reservationId });
    await tdb.db.update(schema.jobs).set({ status: 'canceled' }).where(eq(schema.jobs.id, p.jobId));
    await enqueueJob(redis, p, { prefix });
    const start = Date.now();
    while (!released.some((r) => r.id === reservationId) && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 30));
    expect(released).toContainEqual({ id: reservationId, reason: 'canceled' });
    const [row] = await tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, p.jobId));
    expect(row!.status).toBe('canceled');
  });
});

describe('lifecycle guards', () => {
  it('never resurrects a canceled job', async () => {
    const p = await createJob('tts', { text: 'x' });
    const deps = { db: tdb.db, redis };
    expect(await markRunning(deps, p.jobId, 'tts', 1)).toBe(true);
    expect(await reportProgress(deps, p.jobId, 'tts', 150)).toBe(true);
    const [mid] = await tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, p.jobId));
    expect(mid!.progress).toBe(100);
    await tdb.db.update(schema.jobs).set({ status: 'canceled' }).where(eq(schema.jobs.id, p.jobId));
    expect(await reportProgress(deps, p.jobId, 'tts', 50)).toBe(false);
    expect(await markRunning(deps, p.jobId, 'tts', 2)).toBe(false);
    expect(await markFailed(deps, p.jobId, 'tts', { code: 'INTERNAL', message: 'x', messageFa: 'x' }, true)).toBe(false);
  });
});
