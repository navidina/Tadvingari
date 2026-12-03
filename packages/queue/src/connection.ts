import { Redis, type RedisOptions } from 'ioredis';

export { Redis };
export type { RedisOptions };

/**
 * Create an ioredis connection. BullMQ workers require `maxRetriesPerRequest: null`, which is
 * also a sane default for queues; pass `lazyConnect: true` in tests that may never touch Redis.
 */
export function createRedis(url: string, options: RedisOptions = {}): Redis {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true, ...options });
}

/** Gracefully close a connection (QUIT, falling back to disconnect). */
export async function closeRedis(redis: Redis): Promise<void> {
  if (redis.status === 'end') return;
  try {
    if (redis.status === 'wait') {
      redis.disconnect();
      return;
    }
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}
