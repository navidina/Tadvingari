import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { closeQueues, closeRedis, createRedis, getQueue, type Redis } from '@tadvingari/queue';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectDbMetrics, collectQueueMetrics, collectScaling } from '../src/collect';
import { escapeLabelValue, renderMetrics } from '../src/prom';
import { createExporter, createMetricsServer } from '../src/server';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

function sample(text: string, name: string, labels: Record<string, string> = {}): number | undefined {
  const want = Object.entries(labels)
    .map(([k, v]) => `${k}="${v}"`)
    .sort();
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || !line.startsWith(name)) continue;
    const m = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})? (\S+)$/.exec(line);
    if (!m || m[1] !== name) continue;
    const got = (m[2] ? m[2].split(',') : []).sort();
    if (want.every((w) => got.includes(w))) return Number(m[3]);
  }
  return undefined;
}

describe('prometheus text format', () => {
  it('renders gauges with escaped labels', () => {
    const text = renderMetrics([{ name: 'x_total', help: 'h\nx', samples: [{ labels: { a: 'q"\\\n' }, value: 1.5 }, { value: Number.POSITIVE_INFINITY }] }]);
    expect(text).toBe('# HELP x_total h\\nx\n# TYPE x_total gauge\nx_total{a="q\\"\\\\\\n"} 1.5\nx_total +Inf\n');
    expect(escapeLabelValue('a"b')).toBe('a\\"b');
  });
  it('rejects bad names and duplicates', () => {
    expect(() => renderMetrics([{ name: '1bad', help: '', samples: [] }])).toThrow(/metric name/);
    expect(() => renderMetrics([{ name: 'ok', help: '', samples: [{ labels: { 'bad-label': 'x' }, value: 1 }] }])).toThrow(/label/);
    expect(() =>
      renderMetrics([
        { name: 'a', help: '', samples: [] },
        { name: 'a', help: '', samples: [] },
      ]),
    ).toThrow(/duplicate/);
  });
});

describe('queue metrics (Redis)', () => {
  let redis: Redis;
  const prefix = `test-metrics-${randomBytes(4).toString('hex')}`;
  beforeAll(async () => {
    redis = createRedis(REDIS_URL);
    const q = getQueue('render', redis, { prefix });
    await q.add('render', { jobId: 'a' } as never, { priority: 1 });
    await q.add('render', { jobId: 'b' } as never, { priority: 10 });
    await q.add('render', { jobId: 'c' } as never);
    await q.add('render', { jobId: 'd' } as never, { delay: 60_000 });
  });
  afterAll(async () => {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
    await closeQueues(redis);
    await closeRedis(redis);
  });

  it('counts prioritized jobs in the backlog', async () => {
    const text = renderMetrics(await collectQueueMetrics(redis, prefix));
    expect(sample(text, 'tadv_queue_jobs', { queue: 'render', state: 'prioritized' })).toBe(2);
    expect(sample(text, 'tadv_queue_jobs', { queue: 'render', state: 'waiting' })).toBe(1);
    expect(sample(text, 'tadv_queue_jobs', { queue: 'render', state: 'delayed' })).toBe(1);
    expect(sample(text, 'tadv_queue_backlog', { queue: 'render' })).toBe(3);
    expect(sample(text, 'tadv_queue_backlog', { queue: 'ai' })).toBe(0);
    expect(sample(text, 'tadv_queue_load', { queue: 'render' })).toBe(3);
  });

  it('exposes scaling inputs (backlog + active) for KEDA', async () => {
    const scaling = await collectScaling(redis, prefix);
    expect(scaling.render).toEqual({ backlog: 3, active: 0, delayed: 1, load: 3 });
    expect(scaling.ai).toEqual({ backlog: 0, active: 0, delayed: 0, load: 0 });
  });
});

describe('db metrics + HTTP server', () => {
  let tdb: TestDatabase;
  let pool: pg.Pool;
  let redis: Redis;
  beforeAll(async () => {
    tdb = await createTestDatabase('metrics_exporter', { seed: true });
    pool = new pg.Pool({ connectionString: tdb.url, max: 2 });
    redis = createRedis(REDIS_URL);
    await pool.query(`
      INSERT INTO users (id, phone) VALUES ('00000000-0000-4000-8000-000000000001', '09121111111');
      INSERT INTO jobs (type, status, queue, user_id, input, output, tokens_charged, provider_cost_usd, created_at, finished_at) VALUES
        ('render', 'succeeded', 'render', '00000000-0000-4000-8000-000000000001', '{"quality":"720p"}', '{"durationSec":60,"renderMs":120000}', 0, NULL, now() - interval '10 minutes', now() - interval '5 minutes'),
        ('render', 'succeeded', 'render', '00000000-0000-4000-8000-000000000001', '{"quality":"1080p"}', '{"durationSec":30,"renderMs":90000}', 0, NULL, now() - interval '3 hours', now() - interval '3 hours'),
        ('render', 'queued', 'render', '00000000-0000-4000-8000-000000000001', '{"quality":"720p"}', NULL, 0, NULL, now() - interval '2 minutes', NULL),
        ('tts', 'succeeded', 'ai', '00000000-0000-4000-8000-000000000001', '{}', '{}', 3, 0.01, now() - interval '20 minutes', now() - interval '19 minutes');
      INSERT INTO payments (user_id, purpose, gateway, amount_rial, status, paid_at) VALUES
        ('00000000-0000-4000-8000-000000000001', 'token_package', 'mock', 500000, 'paid', now() - interval '30 minutes');
    `);
  });
  afterAll(async () => {
    await pool?.end();
    await closeQueues(redis);
    await closeRedis(redis);
    await tdb?.drop();
  });

  it('computes render minutes, cost per minute and AI margin', async () => {
    const text = renderMetrics(await collectDbMetrics(pool, { renderNodeRialPerHour: 360_000, renderSlotsPerNode: 2 }));
    expect(sample(text, 'tadv_render_output_minutes', { window: '1h', quality: '720p' })).toBe(1);
    expect(sample(text, 'tadv_render_output_minutes', { window: '24h', quality: '1080p' })).toBe(0.5);
    // 1h window: 120 s busy on a 2-slot node at 360,000/h → 120/3600 × 180,000 = 6,000 Rial for 1 min
    expect(sample(text, 'tadv_render_cost_rial_per_minute', { window: '1h' })).toBeCloseTo(6000);
    const price = sample(text, 'tadv_token_price_rial')!;
    expect(price).toBeGreaterThan(0);
    expect(sample(text, 'tadv_ai_revenue_rial', { window: '1h' })).toBe(3 * price);
    expect(sample(text, 'tadv_ai_tokens_charged', { window: '1h', type: 'tts' })).toBe(3);
    expect(sample(text, 'tadv_ai_gross_margin_ratio', { window: '1h' })).toBeGreaterThan(0.6);
    expect(sample(text, 'tadv_jobs_oldest_queued_seconds', { queue: 'render' })).toBeGreaterThanOrEqual(100);
    expect(sample(text, 'tadv_jobs_oldest_queued_seconds', { queue: 'ai' })).toBe(0);
    expect(sample(text, 'tadv_payments_paid_rial', { window: '1h', purpose: 'token_package' })).toBe(500000);
    expect(sample(text, 'tadv_jobs', { window: '24h', type: 'render', status: 'succeeded' })).toBe(2);
  });

  it('serves /metrics and /healthz on an ephemeral port and caches DB metrics', async () => {
    let t = 0;
    const exporter = createExporter({ redis, queuePrefix: `test-srv-${randomBytes(3).toString('hex')}`, db: pool, dbCacheMs: 1000, now: () => t });
    const server = createMetricsServer(exporter);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      const body = await res.text();
      expect(sample(body, 'tadv_exporter_up', { source: 'queue' })).toBe(1);
      expect(sample(body, 'tadv_exporter_up', { source: 'db' })).toBe(1);
      expect(sample(body, 'tadv_queue_backlog', { queue: 'render' })).toBe(0);

      // Within the cache window a new job is not visible yet; after it, it is.
      await pool.query(`INSERT INTO jobs (type, status, queue, input, tokens_charged, created_at, finished_at) VALUES ('render','succeeded','render','{"quality":"720p"}',0, now(), now())`);
      const cached = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text();
      expect(sample(cached, 'tadv_jobs', { window: '1h', type: 'render', status: 'succeeded' })).toBe(1);
      t = 5000;
      const fresh = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text();
      expect(sample(fresh, 'tadv_jobs', { window: '1h', type: 'render', status: 'succeeded' })).toBe(2);

      const scale = await fetch(`http://127.0.0.1:${port}/scale`);
      expect(scale.status).toBe(200);
      expect(await scale.json()).toMatchObject({ render: { load: 0 }, ai: { load: 0 } });
      expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/nope`)).status).toBe(404);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('reports db down without failing the scrape', async () => {
    const broken = new pg.Pool({ connectionString: 'postgres://nobody:x@127.0.0.1:1/none', connectionTimeoutMillis: 500 });
    const exporter = createExporter({ redis, queuePrefix: 'test-broken', db: broken });
    const body = await exporter.scrape();
    expect(sample(body, 'tadv_exporter_up', { source: 'db' })).toBe(0);
    expect(sample(body, 'tadv_exporter_up', { source: 'queue' })).toBe(1);
    await broken.end();
  });
});
