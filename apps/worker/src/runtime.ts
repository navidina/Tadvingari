import pino, { type Logger } from 'pino';
import type { Redis } from 'ioredis';
import { createProviders, type AiProviders } from '@tadvingari/ai';
import { release, settle } from '@tadvingari/billing';
import type { Database } from '@tadvingari/db';
import { createRenderer, type Renderer } from '@tadvingari/renderer';
import type { Env } from '@tadvingari/shared';
import type { ObjectStorage } from '@tadvingari/storage';
import type { WorkerRuntime } from './types';

/** Wallet operations the runner needs (overridable in tests). */
export interface RunnerBilling {
  settle: typeof settle;
  release: typeof release;
}

export interface WorkerRuntimeWithBilling extends WorkerRuntime {
  billing: RunnerBilling;
}

export interface CreateRuntimeInput {
  env: Env;
  db: Database;
  redis: Redis;
  storage: ObjectStorage;
  log?: Logger;
  ai?: AiProviders;
  renderer?: Renderer;
  billing?: Partial<RunnerBilling>;
  queuePrefix?: string;
  now?: () => Date;
  /** Cancel-check interval of running jobs (ms). */
  cancelPollMs?: number;
}

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>, name = 'worker'): Logger {
  if (env.NODE_ENV === 'development') {
    return pino({ name, level: env.LOG_LEVEL, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } });
  }
  return pino({ name, level: env.LOG_LEVEL });
}

export function createWorkerRuntime(input: CreateRuntimeInput): WorkerRuntimeWithBilling {
  let ai = input.ai;
  let renderer = input.renderer;
  return {
    env: input.env,
    db: input.db,
    redis: input.redis,
    storage: input.storage,
    log: input.log ?? createLogger(input.env),
    get ai() {
      return (ai ??= createProviders(input.env));
    },
    get renderer() {
      return (renderer ??= createRenderer(input.env));
    },
    billing: { settle, release, ...input.billing },
    queuePrefix: input.queuePrefix ?? input.env.QUEUE_PREFIX,
    now: input.now ?? (() => new Date()),
    ...(input.cancelPollMs ? { cancelPollMs: input.cancelPollMs } : {}),
  };
}
