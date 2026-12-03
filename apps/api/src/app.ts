import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { envList, PLANS } from '@tadvingari/shared';
import { sql } from '@tadvingari/db';
import corePlugin from './plugins/core';
import errorsPlugin from './plugins/errors';
import authPlugin from './plugins/auth';
import { ROUTE_AREAS, routeAreas } from './routes/index';
import type { AppDeps } from './types';

export type { AppDeps, AuthApiKey, AuthUser } from './types';
export { ROUTE_AREAS } from './routes/index';
export { parse, validate, formatZodIssues } from './lib/validate';
export { signAccessToken, verifyAccessToken } from './lib/jwt';
export { generateApiKey, randomNumericCode, randomToken, safeEqual, sha256 } from './lib/crypto';
export { ConsoleSmsSender, KavenegarSmsSender, createSmsSender, type SmsSender } from './lib/sms';
export { toErrorResponse } from './plugins/errors';

const MAX_UPLOAD_BYTES = Math.max(...Object.values(PLANS).map((p) => p.entitlements.maxUploadBytes));

function defaultLogger(deps: AppDeps): FastifyServerOptions['logger'] {
  const base = {
    level: deps.env.LOG_LEVEL,
    redact: ['req.headers.authorization', 'req.headers["x-api-key"]', 'req.headers.cookie'],
  };
  if (deps.env.NODE_ENV === 'development') {
    return { ...base, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } };
  }
  return base;
}

/** Env TRUST_PROXY → Fastify `trustProxy` (a hop count becomes the equivalent trust function). */
function trustProxyOption(v: AppDeps['env']['TRUST_PROXY']): boolean | string[] | ((addr: string, hop: number) => boolean) {
  return typeof v === 'number' ? (_addr: string, hop: number) => hop < v : v;
}

/**
 * Build the Fastify app (not listening). Tests: `const app = buildApp(deps); await app.inject(...)`.
 * Extra routes may be added before `await app.ready()`.
 */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? defaultLogger(deps),
    trustProxy: trustProxyOption(deps.env.TRUST_PROXY),
    bodyLimit: 10 * 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  app.register(corePlugin, deps);
  app.register(errorsPlugin);
  app.register(authPlugin);

  app.register(cors, {
    origin: envList(deps.env.CORS_ORIGINS),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'x-api-key', 'x-request-id', 'x-team-id', 'idempotency-key'],
    maxAge: 600,
  });
  // Opt-in per route: `{ config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }`.
  app.register(rateLimit, {
    global: false,
    ...(deps.env.NODE_ENV === 'production' ? { redis: deps.redis, nameSpace: 'tadv-rl:' } : {}),
  });
  app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 20 } });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    const checks: Record<string, boolean> = { db: false, redis: false };
    try {
      await app.db.execute(sql`SELECT 1`);
      checks.db = true;
    } catch {
      checks.db = false;
    }
    try {
      checks.redis = (await app.redis.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }
    const ok = checks.db && checks.redis;
    return reply.status(ok ? 200 : 503).send({ ok, checks });
  });

  for (const area of ROUTE_AREAS) {
    app.register(routeAreas[area], { prefix: `/v1/${area}` });
  }

  return app;
}
