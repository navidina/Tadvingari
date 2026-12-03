/*
 * HTTP server: GET /metrics (Prometheus text), GET /scale (JSON for KEDA metrics-api), GET /healthz. Queue metrics are collected on every
 * scrape; DB metrics are cached for `dbCacheMs` so frequent scrapes do not load Postgres.
 */
import { createServer, type Server } from 'node:http';
import type { Redis } from '@tadvingari/queue';
import type pg from 'pg';
import { collectDbMetrics, collectQueueMetrics, collectScaling, type DbMetricsOptions, type QueueScaling } from './collect';
import { renderMetrics, type Gauge } from './prom';

export interface ExporterOptions extends DbMetricsOptions {
  redis: Redis;
  queuePrefix: string;
  db?: pg.Pool;
  dbCacheMs?: number;
  now?: () => number;
}

export interface Exporter {
  /** Full exposition text (what /metrics returns). */
  scrape(): Promise<string>;
  /** Per-queue scaling inputs (what /scale returns); always live, never cached. */
  scaling(): Promise<Record<string, QueueScaling>>;
}

export function createExporter(opts: ExporterOptions): Exporter {
  const cacheMs = opts.dbCacheMs ?? 30_000;
  const now = opts.now ?? Date.now;
  let cached: { at: number; gauges: Gauge[] } | null = null;
  let inflight: Promise<Gauge[]> | null = null;

  const dbGauges = async (): Promise<Gauge[]> => {
    if (!opts.db) return [];
    if (cached && now() - cached.at < cacheMs) return cached.gauges;
    inflight ??= collectDbMetrics(opts.db, opts)
      .then((gauges) => {
        cached = { at: now(), gauges };
        return gauges;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return {
    scaling: () => collectScaling(opts.redis, opts.queuePrefix),
    async scrape() {
      const started = now();
      const errors: string[] = [];
      const queue = await collectQueueMetrics(opts.redis, opts.queuePrefix).catch((e: unknown) => {
        errors.push('queue');
        console.error('metrics-exporter: queue collection failed:', e);
        return [] as Gauge[];
      });
      const db = await dbGauges().catch((e: unknown) => {
        errors.push('db');
        console.error('metrics-exporter: db collection failed:', e);
        // Serve the last good values rather than dropping series (alerts use the up gauge).
        return cached?.gauges ?? [];
      });
      const self: Gauge[] = [
        {
          name: 'tadv_exporter_up',
          help: '1 if the source was collected on this scrape.',
          samples: [
            { labels: { source: 'queue' }, value: errors.includes('queue') ? 0 : 1 },
            { labels: { source: 'db' }, value: !opts.db || errors.includes('db') ? 0 : 1 },
          ],
        },
        { name: 'tadv_exporter_scrape_seconds', help: 'Time spent collecting this scrape.', samples: [{ value: (now() - started) / 1000 }] },
      ];
      return renderMetrics([...queue, ...db, ...self]);
    },
  };
}

export function createMetricsServer(exporter: Exporter): Server {
  return createServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && (url === '/metrics' || url.startsWith('/metrics?'))) {
      exporter.scrape().then(
        (body) => {
          res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
          res.end(body);
        },
        (err: unknown) => {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end(`scrape failed: ${err instanceof Error ? err.message : String(err)}\n`);
        },
      );
      return;
    }
    if (req.method === 'GET' && url === '/scale') {
      exporter.scaling().then(
        (body) => {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify(body));
        },
        (err: unknown) => {
          // KEDA treats a failed fetch as a scaler error and keeps the current replica count.
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        },
      );
      return;
    }
    if (req.method === 'GET' && url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found\n');
  });
}
