import { closeDb, createDb } from '@tadvingari/db';
import { closeQueues, closeRedis, createRedis } from '@tadvingari/queue';
import { loadEnv } from '@tadvingari/shared';
import { createStorage } from '@tadvingari/storage';
import { buildApp } from './app';

const env = loadEnv(process.env);
const db = createDb(env.DATABASE_URL, { applicationName: 'tadvingari-api' });
const redis = createRedis(env.REDIS_URL);
const storage = createStorage(env);
const app = buildApp({ env, db, redis, storage, queuePrefix: env.QUEUE_PREFIX });

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  try {
    await app.close();
    await closeQueues(redis);
    await closeRedis(redis);
    await closeDb(db);
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
