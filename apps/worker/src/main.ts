import { closeDb, createDb } from '@tadvingari/db';
import { closeRedis, createRedis } from '@tadvingari/queue';
import { envList, loadEnv, QUEUE_NAMES, type QueueName } from '@tadvingari/shared';
import { createStorage } from '@tadvingari/storage';
import { createLogger, createWorkerRuntime } from './runtime';
import { startWorkers } from './runner';
import { startScheduler } from './scheduler';

const env = loadEnv(process.env);
const log = createLogger(env);
const queues = envList(env.WORKER_QUEUES).filter((q): q is QueueName => (QUEUE_NAMES as readonly string[]).includes(q));
if (queues.length === 0) throw new Error(`WORKER_QUEUES has no valid queue (got "${env.WORKER_QUEUES}")`);

const db = createDb(env.DATABASE_URL, { applicationName: 'tadvingari-worker' });
const redis = createRedis(env.REDIS_URL);
const storage = createStorage(env);
const runtime = createWorkerRuntime({ env, db, redis, storage, log });
const running = startWorkers(runtime, { queues });
// Repeatable maintenance (grant expiry, monthly grants, temp cleanup). Job schedulers are upserted
// by id, so every worker process may register them; BullMQ runs each occurrence once.
const scheduler = await startScheduler(runtime);
log.info({ queues, prefix: runtime.queuePrefix }, 'worker started');

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'worker shutting down');
  const force = setTimeout(() => process.exit(1), 60_000);
  force.unref();
  try {
    await scheduler.close().catch((err: unknown) => log.warn({ err }, 'scheduler close failed'));
    // Running jobs get 30 s to finish; the rest are re-queued (not failed, no refund needed).
    await running.close({ graceMs: 30_000 });
    await closeRedis(redis);
    await closeDb(db);
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
