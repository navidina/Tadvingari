import type { FastifyServerOptions, preHandlerAsyncHookHandler } from 'fastify';
import type { Redis } from 'ioredis';
import type { AiProviders } from '@tadvingari/ai';
import type { PaymentGateway } from '@tadvingari/billing';
import type { Database } from '@tadvingari/db';
import type { EnqueueOptions, JobPayload, ProgressHub, TadvJob } from '@tadvingari/queue';
import type { ApiKeyScope, Env, JobType, UserRole } from '@tadvingari/shared';
import type { ObjectStorage } from '@tadvingari/storage';
import type { SmsSender } from './lib/sms';

/** Everything the HTTP app needs; tests pass fakes/overrides. */
export interface AppDeps {
  env: Env;
  db: Database;
  /** Used for queues, progress pub/sub and rate limiting. Use `lazyConnect` in tests that don't need it. */
  redis: Redis;
  storage: ObjectStorage;
  /** Overrides; otherwise created lazily from env on first use. */
  sms?: SmsSender;
  ai?: AiProviders;
  payments?: PaymentGateway;
  /** BullMQ key prefix (tests use a unique one). */
  queuePrefix?: string;
  /** Fastify logger option (default: pino at env.LOG_LEVEL; tests pass false). */
  logger?: FastifyServerOptions['logger'];
  /** Injectable clock for tests. */
  now?: () => Date;
}

/** Authenticated end user (from the Bearer access JWT). */
export interface AuthUser {
  id: string;
  role: UserRole;
  /** Refresh-token family id of this login session. */
  sessionId?: string;
}

/** Authenticated business API key (`X-Api-Key`). */
export interface AuthApiKey {
  id: string;
  teamId: string;
  scopes: ApiKeyScope[];
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
    env: Env;
    db: Database;
    redis: Redis;
    storage: ObjectStorage;
    /** Lazily created from env unless overridden in deps. */
    readonly sms: SmsSender;
    readonly ai: AiProviders;
    readonly payments: PaymentGateway;
    /** One shared Redis subscriber for SSE job progress (created on first use). */
    readonly progressHub: ProgressHub;
    now(): Date;
    /** Enqueue a job on its BullMQ queue (uses deps.queuePrefix). */
    enqueue<T extends JobType>(payload: JobPayload<T>, opts?: EnqueueOptions): Promise<TadvJob>;

    /** preHandler: 401 unless a valid Bearer access token is present; sets `request.user`. */
    requireUser: preHandlerAsyncHookHandler;
    /** preHandler: sets `request.user` when a valid token is present, otherwise leaves it null. */
    optionalUser: preHandlerAsyncHookHandler;
    /** preHandler: requireUser + DB-verified admin role (403 otherwise). */
    requireAdmin: preHandlerAsyncHookHandler;
    /** preHandler factory: valid, non-revoked `X-Api-Key` with the given scope; sets `request.apiKey`. */
    requireApiKey(scope?: ApiKeyScope): preHandlerAsyncHookHandler;
  }

  interface FastifyRequest {
    user: AuthUser | null;
    apiKey: AuthApiKey | null;
  }
}
