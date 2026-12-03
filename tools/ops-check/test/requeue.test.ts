import { randomBytes } from 'node:crypto';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { closeQueues, closeRedis, createRedis, enqueueJob, getQueue, PRIORITY, type Redis } from '@tadvingari/queue';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findOrphanedJobs, payloadFromRow, priorityLevel, requeueOrphanedJobs } from '../src/requeue';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const U = '00000000-0000-4000-8000-0000000000a1';

describe('requeue orphaned jobs', () => {
  let tdb: TestDatabase;
  let pool: pg.Pool;
  let redis: Redis;
  const prefix = `test-requeue-${randomBytes(4).toString('hex')}`;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    tdb = await createTestDatabase('opscheck_requeue', { seed: true });
    pool = new pg.Pool({ connectionString: tdb.url, max: 2 });
    redis = createRedis(REDIS_URL);
    await pool.query(`INSERT INTO users (id, phone) VALUES ($1, '09125550000')`, [U]);
    const insert = async (key: string, type: string, status: string, priority: number, ageSec: number) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO jobs (type, status, queue, priority, user_id, input, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(secs => $7)) RETURNING id`,
        [type, status, type === 'render' ? 'render' : 'ai', priority, U, JSON.stringify({ key }), ageSec],
      );
      ids[key] = rows[0]!.id;
    };
    await insert('lost-render', 'render', 'queued', PRIORITY.high, 600);
    await insert('lost-ai', 'transcribe', 'queued', PRIORITY.low, 600);
    await insert('present', 'render', 'queued', PRIORITY.normal, 600);
    await insert('fresh', 'render', 'queued', PRIORITY.normal, 1);
    await insert('done', 'render', 'succeeded', PRIORITY.normal, 600);
    const { rows } = await pool.query(`SELECT * FROM jobs WHERE id = $1`, [ids.present]);
    await enqueueJob(redis, payloadFromRow({ ...rows[0], type: 'render' }), { prefix });
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
    await closeQueues(redis);
    await closeRedis(redis);
    await pool?.end();
    await tdb?.drop();
  });

  it('maps priorities back to levels', () => {
    expect(priorityLevel(PRIORITY.high)).toBe('high');
    expect(priorityLevel(PRIORITY.low)).toBe('low');
    expect(priorityLevel(0)).toBe('normal');
  });

  it('finds only queued jobs that BullMQ lost and that are old enough', async () => {
    const orphans = await findOrphanedJobs(pool, redis, { prefix, olderThanSec: 60 });
    expect(orphans.map((o) => o.id).sort()).toEqual([ids['lost-render'], ids['lost-ai']].sort());
  });

  it('dry run changes nothing; apply re-enqueues with the stored priority, idempotently', async () => {
    const dry = await requeueOrphanedJobs(pool, redis, { prefix, apply: false });
    expect(dry.requeued).toEqual([]);
    expect(await getQueue('render', redis, { prefix }).getJob(ids['lost-render']!)).toBeUndefined();

    const res = await requeueOrphanedJobs(pool, redis, { prefix, apply: true });
    expect(res.requeued.sort()).toEqual([ids['lost-render'], ids['lost-ai']].sort());
    const render = await getQueue('render', redis, { prefix }).getJob(ids['lost-render']!);
    expect(render?.opts.priority).toBe(PRIORITY.high);
    expect(render?.data).toMatchObject({ jobId: ids['lost-render'], type: 'render', userId: U, input: { key: 'lost-render' } });
    const ai = await getQueue('ai', redis, { prefix }).getJob(ids['lost-ai']!);
    expect(ai?.opts.priority).toBe(PRIORITY.low);
    expect(await ai?.getState()).toBe('prioritized');

    const again = await requeueOrphanedJobs(pool, redis, { prefix, apply: true });
    expect(again.orphans).toEqual([]);
  });
});
