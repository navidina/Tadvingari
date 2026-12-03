/*
 * Entry point: `pnpm --filter @tadvingari/metrics-exporter start`
 * Env: DATABASE_URL, REDIS_URL, QUEUE_PREFIX (shared loadEnv), METRICS_PORT (default 9464),
 *      METRICS_DB_CACHE_SEC (default 30), RENDER_NODE_RIAL_PER_HOUR, RENDER_SLOTS_PER_NODE,
 *      METRICS_DISABLE_DB=1 (queue metrics only).
 */
import { closeQueues, closeRedis, createRedis } from '@tadvingari/queue';
import { loadEnv } from '@tadvingari/shared';
import pg from 'pg';
import { createExporter, createMetricsServer } from './server';

function optionalNumber(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return undefined;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) throw new Error(`${name} must be a non-negative number`);
  return v;
}

const env = loadEnv(process.env);
const port = optionalNumber('METRICS_PORT') ?? 9464;
const redis = createRedis(env.REDIS_URL);
const db = process.env.METRICS_DISABLE_DB === '1' ? undefined : new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, application_name: 'tadv-metrics-exporter' });
const nodePrice = optionalNumber('RENDER_NODE_RIAL_PER_HOUR');
const slots = optionalNumber('RENDER_SLOTS_PER_NODE');
const exporter = createExporter({
  redis,
  queuePrefix: env.QUEUE_PREFIX,
  ...(db ? { db } : {}),
  dbCacheMs: (optionalNumber('METRICS_DB_CACHE_SEC') ?? 30) * 1000,
  ...(nodePrice !== undefined ? { renderNodeRialPerHour: nodePrice } : {}),
  ...(slots !== undefined ? { renderSlotsPerNode: slots } : {}),
});
const server = createMetricsServer(exporter);
server.listen(port, '0.0.0.0', () => console.log(`metrics-exporter listening on :${port}`));

const shutdown = (signal: string) => {
  console.log(`metrics-exporter: ${signal}, shutting down`);
  server.close();
  void Promise.allSettled([closeQueues(redis), db?.end()]).then(async () => {
    await closeRedis(redis);
    process.exit(0);
  });
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
