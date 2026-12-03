import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobProgressEvent } from '@tadvingari/shared';
import {
  closeQueues,
  closeRedis,
  createQueueWorker,
  createRedis,
  enqueueJob,
  getLastProgress,
  getQueue,
  ProgressHub,
  publishProgress,
  PRIORITY,
  removeQueuedJob,
  subscribeProgress,
  type JobPayload,
  type Redis,
} from '../src/index';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const prefix = `test-queue-${randomUUID().slice(0, 8)}`;
let redis: Redis;

function payload<T extends JobPayload['type']>(type: T, input: JobPayload<T>['input']): JobPayload<T> {
  return {
    jobId: randomUUID(),
    type,
    input,
    userId: randomUUID(),
    teamId: null,
    projectId: null,
    walletId: null,
    reservationId: null,
    requestedAt: new Date().toISOString(),
  };
}

function waitFor<T>(fn: () => T | undefined, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const v = fn();
      if (v !== undefined) return resolve(v);
      if (Date.now() - started > timeoutMs) return reject(new Error('timeout'));
      setTimeout(tick, 20);
    };
    tick();
  });
}

beforeAll(async () => {
  redis = createRedis(REDIS_URL);
  await redis.ping();
});

afterAll(async () => {
  for (const name of ['render', 'ai'] as const) await getQueue(name, redis, { prefix }).obliterate({ force: true });
  await closeQueues(redis);
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length) await redis.del(...keys);
  await closeRedis(redis);
});

describe('enqueueJob', () => {
  it('routes job types to queues with id = jobs.id and type-specific options', async () => {
    const render = payload('render', { projectId: 'p', versionId: 'v', quality: '720p', watermark: true });
    const job = await enqueueJob(redis, render, { prefix, priority: 'high' });
    expect(job.id).toBe(render.jobId);
    expect(job.name).toBe('render');
    expect(job.queueName).toBe('render');
    expect(job.opts.priority).toBe(PRIORITY.high);
    expect(job.opts.attempts).toBe(2);

    const tr = payload('transcribe', { assetId: 'a', language: 'fa', applyToProject: true });
    const aiJob = await enqueueJob(redis, tr, { prefix });
    expect(aiJob.queueName).toBe('ai');
    const fetched = await getQueue('ai', redis, { prefix }).getJob(tr.jobId);
    expect(fetched?.data).toEqual(tr);

    // idempotent on the same id
    const again = await enqueueJob(redis, tr, { prefix });
    expect(again.id).toBe(tr.jobId);
    expect(await getQueue('ai', redis, { prefix }).getJobCountByTypes('waiting', 'prioritized')).toBe(1);

    expect(await removeQueuedJob(redis, 'transcribe', tr.jobId, { prefix })).toBe(true);
    expect(await removeQueuedJob(redis, 'transcribe', tr.jobId, { prefix })).toBe(false);
  });

  it('is processed by a worker created with createQueueWorker', async () => {
    const workerConn = createRedis(REDIS_URL);
    const seen: string[] = [];
    const worker = createQueueWorker(
      'ai',
      workerConn,
      async (job) => {
        seen.push(`${job.data.type}:${job.data.jobId}`);
        return { ok: true };
      },
      { prefix, concurrency: 2 },
    );
    const p = payload('bg_remove', { assetId: 'img' });
    await enqueueJob(redis, p, { prefix });
    await waitFor(() => (seen.length ? seen : undefined));
    expect(seen).toEqual([`bg_remove:${p.jobId}`]);
    await worker.close();
    await closeRedis(workerConn);
  });
});

describe('progress pub/sub', () => {
  it('publishes, stores last event and delivers to subscribers', async () => {
    const jobId = randomUUID();
    const received: JobProgressEvent[] = [];
    const unsubscribe = await subscribeProgress(redis, jobId, (e) => received.push(e));
    await publishProgress(redis, { jobId, type: 'render', status: 'running', progress: 42, messageFa: 'در حال رندر' });
    await waitFor(() => (received.length ? received : undefined));
    expect(received[0]).toMatchObject({ jobId, status: 'running', progress: 42, messageFa: 'در حال رندر' });
    expect(typeof received[0]!.ts).toBe('number');
    expect(await getLastProgress(redis, jobId)).toMatchObject({ progress: 42 });
    await unsubscribe();
    await unsubscribe();
    expect(await getLastProgress(redis, randomUUID())).toBeNull();
  });

  it('ProgressHub multiplexes channels on one connection', async () => {
    const hub = new ProgressHub(redis);
    const a = randomUUID();
    const b = randomUUID();
    const gotA: number[] = [];
    const gotA2: number[] = [];
    const gotB: number[] = [];
    const u1 = await hub.subscribe(a, (e) => gotA.push(e.progress));
    const u2 = await hub.subscribe(a, (e) => gotA2.push(e.progress));
    const u3 = await hub.subscribe(b, (e) => gotB.push(e.progress));
    expect(hub.channelCount).toBe(2);
    await publishProgress(redis, { jobId: a, type: 'tts', status: 'running', progress: 10 });
    await publishProgress(redis, { jobId: b, type: 'tts', status: 'succeeded', progress: 100 });
    await waitFor(() => (gotA.length && gotA2.length && gotB.length ? true : undefined));
    expect(gotA).toEqual([10]);
    expect(gotA2).toEqual([10]);
    expect(gotB).toEqual([100]);
    await u1();
    expect(hub.channelCount).toBe(2);
    await u2();
    expect(hub.channelCount).toBe(1);
    await u3();
    expect(hub.channelCount).toBe(0);
    await hub.close();
    await expect(hub.subscribe(a, () => undefined)).rejects.toThrow(/closed/);
  });
});
