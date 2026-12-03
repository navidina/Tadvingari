/*
 * Metric collection.
 *
 * Queue metrics (every scrape, cheap Redis calls) drive KEDA autoscaling of the worker pools:
 *   tadv_queue_jobs{queue,state}, tadv_queue_backlog{queue} = waiting + prioritized,
 *   tadv_queue_load{queue} = backlog + active (also served as JSON on /scale for KEDA metrics-api).
 * (Every job is enqueued with a priority, so BullMQ keeps them in the `prioritized` ZSET, not the
 * `wait` LIST — KEDA's redis list scaler would always see 0. Hence this exporter.)
 *
 * Business/ops metrics come from Postgres (cached between scrapes): render minutes and cost per
 * minute, AI tokens/cost/revenue/margin, job failures, queue age, reserved tokens, payments.
 * Names and meanings are documented in docs/ops/monitoring.md.
 */
import { getQueue, QUEUE_NAMES, type Redis } from '@tadvingari/queue';
import type pg from 'pg';
import type { Gauge, Sample } from './prom';

export const QUEUE_STATES = ['waiting', 'prioritized', 'active', 'delayed', 'waiting-children', 'failed', 'completed'] as const;

export type QueueStateCounts = Record<(typeof QUEUE_STATES)[number], number>;

/** Raw BullMQ job counts per queue and state. */
export async function queueCounts(redis: Redis, prefix: string): Promise<Record<string, QueueStateCounts>> {
  const out: Record<string, QueueStateCounts> = {};
  for (const name of QUEUE_NAMES) {
    const counts = await getQueue(name, redis, { prefix }).getJobCounts(...QUEUE_STATES);
    out[name] = Object.fromEntries(QUEUE_STATES.map((s) => [s, counts[s] ?? 0])) as QueueStateCounts;
  }
  return out;
}

export interface QueueScaling {
  /** waiting + prioritized: jobs no worker has picked up yet. */
  backlog: number;
  active: number;
  delayed: number;
  /**
   * backlog + active: the number of worker slots the queue needs right now. KEDA divides it by the
   * per-pod concurrency; counting active jobs keeps busy pods from being scaled away mid-render.
   */
  load: number;
}

/** Per-queue scaling inputs, served as JSON on GET /scale for KEDA's metrics-api scaler. */
export async function collectScaling(redis: Redis, prefix: string): Promise<Record<string, QueueScaling>> {
  const counts = await queueCounts(redis, prefix);
  const out: Record<string, QueueScaling> = {};
  for (const [name, c] of Object.entries(counts)) {
    const backlog = c.waiting + c.prioritized;
    out[name] = { backlog, active: c.active, delayed: c.delayed, load: backlog + c.active };
  }
  return out;
}

export async function collectQueueMetrics(redis: Redis, prefix: string): Promise<Gauge[]> {
  const jobs: Sample[] = [];
  const backlog: Sample[] = [];
  const load: Sample[] = [];
  for (const [name, counts] of Object.entries(await queueCounts(redis, prefix))) {
    for (const state of QUEUE_STATES) jobs.push({ labels: { queue: name, state }, value: counts[state] });
    backlog.push({ labels: { queue: name }, value: counts.waiting + counts.prioritized });
    load.push({ labels: { queue: name }, value: counts.waiting + counts.prioritized + counts.active });
  }
  return [
    { name: 'tadv_queue_jobs', help: 'BullMQ jobs per queue and state.', samples: jobs },
    { name: 'tadv_queue_backlog', help: 'Jobs waiting for a worker (waiting + prioritized).', samples: backlog },
    { name: 'tadv_queue_load', help: 'Worker slots needed now (backlog + active); KEDA scaling input.', samples: load },
  ];
}

export interface DbMetricsOptions {
  /** Price of one render node per hour (Rial) — enables tadv_render_cost_rial_per_minute. */
  renderNodeRialPerHour?: number;
  /** Concurrent render slots per node (RENDER_CONCURRENCY × worker pods per node). Default 1. */
  renderSlotsPerNode?: number;
}

export const WINDOWS = { '1h': '1 hour', '24h': '24 hours' } as const;
type WindowKey = keyof typeof WINDOWS;

function n(v: unknown): number {
  const x = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

export async function collectDbMetrics(db: pg.ClientBase | pg.Pool, opts: DbMetricsOptions = {}): Promise<Gauge[]> {
  const renderMinutes: Sample[] = [];
  const renderSeconds: Sample[] = [];
  const renderCost: Sample[] = [];
  const jobsByStatus: Sample[] = [];
  const aiTokens: Sample[] = [];
  const aiCost: Sample[] = [];
  const aiRevenue: Sample[] = [];
  const aiMargin: Sample[] = [];
  const paid: Sample[] = [];

  const cfg = await db.query<{ token_cost_usd: string | null; fx: string | null; fx_buffer: string | null; margin: string | null }>(`
    SELECT
      max((value #>> '{}')::numeric) FILTER (WHERE key = 'token_cost_usd') AS token_cost_usd,
      max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_rate_rial_per_usd') AS fx,
      max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_buffer') AS fx_buffer,
      max((value #>> '{}')::numeric) FILTER (WHERE key = 'margin') AS margin
    FROM pricing_config`);
  const c = cfg.rows[0];
  const fx = n(c?.fx);
  // Same formula as priceTokenRial (@tadvingari/shared): rounded up to a whole Toman.
  const rialPerToken = Math.ceil((n(c?.token_cost_usd) * fx * (1 + n(c?.fx_buffer)) * n(c?.margin)) / 10 - 1e-9) * 10;

  for (const [w, interval] of Object.entries(WINDOWS) as [WindowKey, string][]) {
    const r = await db.query<{ quality: string; minutes: string; render_sec: string }>(
      `SELECT coalesce(input->>'quality', 'unknown') AS quality,
              coalesce(sum((output->>'durationSec')::numeric), 0) / 60 AS minutes,
              coalesce(sum((output->>'renderMs')::numeric), 0) / 1000 AS render_sec
         FROM jobs
        WHERE type = 'render' AND status = 'succeeded' AND finished_at >= now() - $1::interval
        GROUP BY 1`,
      [interval],
    );
    let totalMin = 0;
    let totalRenderSec = 0;
    for (const row of r.rows) {
      renderMinutes.push({ labels: { window: w, quality: row.quality }, value: n(row.minutes) });
      renderSeconds.push({ labels: { window: w, quality: row.quality }, value: n(row.render_sec) });
      totalMin += n(row.minutes);
      totalRenderSec += n(row.render_sec);
    }
    if (opts.renderNodeRialPerHour !== undefined && totalMin > 0) {
      const slots = Math.max(1, opts.renderSlotsPerNode ?? 1);
      // Each render occupies one of `slots` slots of a node for renderMs (busy time only: idle
      // capacity is visible separately through utilization in docs/ops/monitoring.md).
      const rial = (totalRenderSec / 3600) * (opts.renderNodeRialPerHour / slots);
      renderCost.push({ labels: { window: w }, value: rial / totalMin });
    }

    const js = await db.query<{ type: string; status: string; count: string }>(
      `SELECT type::text, status::text, count(*) AS count FROM jobs WHERE created_at >= now() - $1::interval GROUP BY 1, 2`,
      [interval],
    );
    for (const row of js.rows) jobsByStatus.push({ labels: { window: w, type: row.type, status: row.status }, value: n(row.count) });

    const ai = await db.query<{ type: string; tokens: string; cost: string }>(
      `SELECT type::text, coalesce(sum(tokens_charged), 0) AS tokens, coalesce(sum(provider_cost_usd), 0) AS cost
         FROM jobs WHERE type <> 'render' AND status = 'succeeded' AND finished_at >= now() - $1::interval GROUP BY 1`,
      [interval],
    );
    let tok = 0;
    let usd = 0;
    for (const row of ai.rows) {
      aiTokens.push({ labels: { window: w, type: row.type }, value: n(row.tokens) });
      aiCost.push({ labels: { window: w, type: row.type }, value: n(row.cost) });
      tok += n(row.tokens);
      usd += n(row.cost);
    }
    const revenue = tok * rialPerToken;
    aiRevenue.push({ labels: { window: w }, value: revenue });
    if (revenue > 0) aiMargin.push({ labels: { window: w }, value: 1 - (usd * fx) / revenue });

    const pay = await db.query<{ purpose: string; rial: string }>(
      `SELECT purpose::text, coalesce(sum(amount_rial), 0) AS rial FROM payments WHERE status = 'paid' AND paid_at >= now() - $1::interval GROUP BY 1`,
      [interval],
    );
    for (const row of pay.rows) paid.push({ labels: { window: w, purpose: row.purpose }, value: n(row.rial) });
  }

  const oldest = await db.query<{ queue: string; age: string }>(
    `SELECT queue, extract(epoch FROM now() - min(created_at)) AS age FROM jobs WHERE status = 'queued' GROUP BY queue`,
  );
  const reserved = await db.query<{ reserved: string }>(`SELECT coalesce(sum(reserved), 0) AS reserved FROM wallets`);
  const awaiting = await db.query<{ count: string }>(`SELECT count(*) AS count FROM jobs WHERE status = 'awaiting_confirmation'`);

  const gauges: Gauge[] = [
    { name: 'tadv_render_output_minutes', help: 'Minutes of video successfully rendered in the window.', samples: renderMinutes },
    { name: 'tadv_render_busy_seconds', help: 'Render wall seconds spent on successful renders in the window.', samples: renderSeconds },
    { name: 'tadv_jobs', help: 'Jobs created in the window by type and current status.', samples: jobsByStatus },
    { name: 'tadv_ai_tokens_charged', help: 'Tokens charged for successful AI jobs in the window.', samples: aiTokens },
    { name: 'tadv_ai_provider_cost_usd', help: 'Provider cost (USD) of successful AI jobs in the window.', samples: aiCost },
    { name: 'tadv_ai_revenue_rial', help: 'Tokens charged x list price per token (Rial) in the window.', samples: aiRevenue },
    { name: 'tadv_ai_gross_margin_ratio', help: '1 - provider cost / token revenue at list price, in the window.', samples: aiMargin },
    { name: 'tadv_payments_paid_rial', help: 'Paid payments (Rial, VAT included) in the window by purpose.', samples: paid },
    {
      name: 'tadv_jobs_oldest_queued_seconds',
      help: 'Age of the oldest job still queued, per queue (0 when none).',
      samples: QUEUE_NAMES.map((q) => ({ labels: { queue: q }, value: n(oldest.rows.find((r) => r.queue === q)?.age) })),
    },
    { name: 'tadv_wallet_reserved_tokens', help: 'Tokens currently held by active reservations.', samples: [{ value: n(reserved.rows[0]?.reserved) }] },
    { name: 'tadv_jobs_awaiting_confirmation', help: 'Expensive jobs waiting for the user to confirm.', samples: [{ value: n(awaiting.rows[0]?.count) }] },
    { name: 'tadv_token_price_rial', help: 'Current list price of one token (Rial) from pricing_config.', samples: [{ value: rialPerToken }] },
  ];
  if (opts.renderNodeRialPerHour !== undefined) {
    gauges.push({ name: 'tadv_render_cost_rial_per_minute', help: 'Busy-time render compute cost per output minute (Rial).', samples: renderCost });
  }
  return gauges;
}
