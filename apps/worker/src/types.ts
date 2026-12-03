import type { Logger } from 'pino';
import type { Redis } from 'ioredis';
import type { AiProviders } from '@tadvingari/ai';
import type { Database } from '@tadvingari/db';
import type { JobPayload } from '@tadvingari/queue';
import type { Renderer } from '@tadvingari/renderer';
import type { Env, JobInput, JobOutputMap, JobType } from '@tadvingari/shared';
import type { ObjectStorage } from '@tadvingari/storage';

/** Process-wide services shared by all processors. Heavy providers are created lazily. */
export interface WorkerRuntime {
  env: Env;
  db: Database;
  redis: Redis;
  storage: ObjectStorage;
  log: Logger;
  /** Created from env on first access (override in tests). */
  readonly ai: AiProviders;
  readonly renderer: Renderer;
  queuePrefix: string;
  now(): Date;
  /** Cancel-check interval of running jobs in ms (default 2000). */
  cancelPollMs?: number;
}

export interface ProcessorContext<T extends JobType = JobType> {
  jobId: string;
  type: T;
  /** Validated input (`jobInputSchemas[type]`), defaults applied. */
  input: JobInput<T>;
  payload: JobPayload<T>;
  /** 1-based attempt number. */
  attempt: number;
  runtime: WorkerRuntime;
  log: Logger;
  /** Aborted when the job is canceled by the user or the worker shuts down. */
  signal: AbortSignal;
  /**
   * Report progress (0..100) with an optional Persian status line. Updates the DB row and
   * publishes on `job:<id>`. Throws `JobCanceledError` if the user canceled the job.
   */
  progress(percent: number, messageFa?: string): Promise<void>;
  /**
   * Commit point: call (instead of `progress`) right before the first user-visible side effect
   * (stored asset, project version, transcript, follow-up job). Throws `JobCanceledError` if the
   * user canceled before it; after it the job can no longer be canceled (the API refuses), and a
   * worker shutdown lets the processor finish instead of re-queueing it half-done.
   */
  commit(percent: number, messageFa?: string): Promise<void>;
  /** Per-job scratch directory (created on first call, removed after the job). */
  workDir(): Promise<string>;
}

export interface ProcessorResult<T extends JobType = JobType> {
  output: JobOutputMap[T];
  /** Tokens to charge (≤ reserved). Defaults to the full reservation. */
  tokensCharged?: number;
  provider?: string;
  providerCostUsd?: number;
  /**
   * 'awaiting_confirmation' = a preview was produced for an expensive op (video_gen); the
   * reservation stays active until the user confirms (a new job run) or it is released.
   */
  status?: 'succeeded' | 'awaiting_confirmation';
}

export type JobProcessor<T extends JobType> = (ctx: ProcessorContext<T>) => Promise<ProcessorResult<T>>;

export type ProcessorRegistry = { [T in JobType]: JobProcessor<T> };
