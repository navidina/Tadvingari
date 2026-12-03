import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { schema } from '@tadvingari/db';
import { closeQueues, closeRedis, createRedis, type Redis } from '@tadvingari/queue';
import { loadEnv, type Env, type UserRole } from '@tadvingari/shared';
import { createMemoryStorage, type MemoryStorage } from '@tadvingari/storage';
import { buildApp, ConsoleSmsSender, signAccessToken, type AppDeps } from '../src/app';

/*
 * Shared test harness for every route area:
 *
 *   const t = await createTestApp('projects');
 *   const user = await t.createUser();
 *   const res = await t.app.inject({ method: 'GET', url: '/v1/projects', headers: t.auth(user) });
 *   await t.close();
 *
 * Each call gets its own migrated database, a unique BullMQ prefix and in-memory storage.
 */

export interface TestUser {
  id: string;
  phone: string;
  role: UserRole;
  token: string;
}

export interface TestApp {
  app: FastifyInstance;
  db: TestDatabase['db'];
  dbUrl: string;
  redis: Redis;
  storage: MemoryStorage;
  sms: ConsoleSmsSender;
  env: Env;
  queuePrefix: string;
  createUser(opts?: { phone?: string; role?: UserRole; name?: string }): Promise<TestUser>;
  tokenFor(user: { id: string; role: UserRole }, opts?: { ttlSec?: number; now?: Date }): Promise<string>;
  auth(user: { token: string }): { authorization: string };
  close(): Promise<void>;
}

export interface CreateTestAppOptions {
  env?: Record<string, string>;
  seed?: boolean;
  /** Register extra routes before ready (e.g. test-only endpoints). */
  setup?: (app: FastifyInstance) => void | Promise<void>;
  overrides?: Partial<Pick<AppDeps, 'ai' | 'payments' | 'now'>>;
}

let phoneCounter = 0;
function nextPhone(): string {
  phoneCounter = (phoneCounter + 1) % 10_000_000;
  const rand = Math.floor(Math.random() * 100);
  return `0939${String(rand).padStart(2, '0')}${String(phoneCounter).padStart(5, '0')}`.slice(0, 11);
}

export async function createTestApp(prefix = 'api', opts: CreateTestAppOptions = {}): Promise<TestApp> {
  const tdb = await createTestDatabase(`api_${prefix}`, { seed: opts.seed ?? true });
  // ALLOW_PRIVATE_FETCH: fixture webhook receivers listen on 127.0.0.1 (override with opts.env).
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_URL: tdb.url, REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379', ALLOW_PRIVATE_FETCH: 'true', ...opts.env });
  const redis = createRedis(env.REDIS_URL, { lazyConnect: true });
  const storage = createMemoryStorage();
  const sms = new ConsoleSmsSender(() => undefined);
  const queuePrefix = `test-${prefix}-${randomUUID().slice(0, 8)}`;
  const app = buildApp({ env, db: tdb.db, redis, storage, sms, queuePrefix, logger: false, ...opts.overrides });
  const setup = opts.setup;
  // Run inside a plugin so decorators (requireUser, db, …) from fastify-plugin wrapped plugins exist.
  if (setup) app.register(async (instance) => setup(instance));
  await app.ready();

  const tokenFor: TestApp['tokenFor'] = (user, o = {}) =>
    signAccessToken({ userId: user.id, role: user.role }, { secret: env.JWT_SECRET, issuer: env.JWT_ISSUER, ttlSec: o.ttlSec ?? env.ACCESS_TOKEN_TTL_SEC }, o.now);

  return {
    app,
    db: tdb.db,
    dbUrl: tdb.url,
    redis,
    storage,
    sms,
    env,
    queuePrefix,
    async createUser(o = {}) {
      const role = o.role ?? 'user';
      const [row] = await tdb.db
        .insert(schema.users)
        .values({ phone: o.phone ?? nextPhone(), role, name: o.name ?? 'کاربر آزمایشی' })
        .returning();
      const token = await tokenFor({ id: row!.id, role });
      return { id: row!.id, phone: row!.phone, role, token };
    },
    tokenFor,
    auth: (user) => ({ authorization: `Bearer ${user.token}` }),
    async close() {
      await app.close();
      if (redis.status === 'ready') {
        await closeQueues(redis);
        const keys = await redis.keys(`${queuePrefix}:*`);
        if (keys.length) await redis.del(...keys);
      }
      await closeRedis(redis);
      await tdb.drop();
    },
  };
}
