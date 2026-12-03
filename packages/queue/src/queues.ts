import { Queue, Worker, type JobsOptions, type Processor, type WorkerOptions, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { QUEUE_NAMES, queueForJobType, type JobType, type QueueName } from '@tadvingari/shared';
import { JOB_ATTEMPTS, PRIORITY, type AnyJobPayload, type JobPayload, type PriorityLevel } from './payloads';

export { QUEUE_NAMES };

/** Default BullMQ key prefix. Tests should pass a unique prefix to stay isolated. */
export const DEFAULT_QUEUE_PREFIX = 'tadv';

export type TadvQueue = Queue<AnyJobPayload, unknown, JobType>;
export type TadvJob = Job<AnyJobPayload, unknown, JobType>;
export type TadvWorker = Worker<AnyJobPayload, unknown, JobType>;

export interface QueueOptions {
  prefix?: string;
}

const queueCache = new WeakMap<Redis, Map<string, TadvQueue>>();

/**
 * Get (or lazily create) the queue `name` on a connection. Instances are cached per
 * connection + prefix; close them with `closeQueues(connection)`.
 */
export function getQueue(name: QueueName, connection: Redis, options: QueueOptions = {}): TadvQueue {
  const prefix = options.prefix ?? DEFAULT_QUEUE_PREFIX;
  let byKey = queueCache.get(connection);
  if (!byKey) {
    byKey = new Map();
    queueCache.set(connection, byKey);
  }
  const key = `${prefix}:${name}`;
  let queue = byKey.get(key);
  if (!queue) {
    queue = new Queue<AnyJobPayload, unknown, JobType>(name, { connection, prefix });
    byKey.set(key, queue);
  }
  return queue;
}

/** Close every cached queue created on `connection` (does not close the connection itself). */
export async function closeQueues(connection: Redis): Promise<void> {
  const byKey = queueCache.get(connection);
  if (!byKey) return;
  queueCache.delete(connection);
  await Promise.all([...byKey.values()].map((q) => q.close()));
}

export interface EnqueueOptions extends QueueOptions {
  priority?: PriorityLevel;
  /** Delay in ms before the job becomes available. */
  delay?: number;
  /** Override retry attempts for this job. */
  attempts?: number;
}

/** Default BullMQ options for a job type. */
export function defaultJobOptions(type: JobType): JobsOptions {
  return {
    attempts: JOB_ATTEMPTS[type],
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { age: 24 * 3600, count: 5_000 },
    removeOnFail: { age: 7 * 24 * 3600 },
  };
}

/**
 * Add a job to the queue for its type. The BullMQ job id is the DB `jobs.id`, so enqueueing
 * the same job twice is a no-op.
 */
export async function enqueueJob<T extends JobType>(
  connection: Redis,
  payload: JobPayload<T>,
  options: EnqueueOptions = {},
): Promise<TadvJob> {
  const queue = getQueue(queueForJobType(payload.type), connection, options);
  const opts: JobsOptions = {
    ...defaultJobOptions(payload.type),
    jobId: payload.jobId,
    priority: PRIORITY[options.priority ?? 'normal'],
  };
  if (options.delay !== undefined) opts.delay = options.delay;
  if (options.attempts !== undefined) opts.attempts = options.attempts;
  return queue.add(payload.type, payload as AnyJobPayload, opts);
}

/** Remove a waiting/delayed job (used when a user cancels before it starts). */
export async function removeQueuedJob(connection: Redis, type: JobType, jobId: string, options: QueueOptions = {}): Promise<boolean> {
  const queue = getQueue(queueForJobType(type), connection, options);
  const job = await queue.getJob(jobId);
  if (!job) return false;
  const state = await job.getState();
  if (state === 'waiting' || state === 'delayed' || state === 'prioritized' || state === 'waiting-children') {
    await job.remove();
    return true;
  }
  return false;
}

export interface CreateWorkerOptions extends QueueOptions {
  concurrency?: number;
  /** Extra BullMQ worker options (lockDuration for long renders, etc.). */
  worker?: Omit<WorkerOptions, 'connection' | 'prefix' | 'concurrency'>;
}

/** Create a BullMQ worker for a queue with our payload typing. */
export function createQueueWorker(
  name: QueueName,
  connection: Redis,
  processor: Processor<AnyJobPayload, unknown, JobType>,
  options: CreateWorkerOptions = {},
): TadvWorker {
  return new Worker<AnyJobPayload, unknown, JobType>(name, processor, {
    ...options.worker,
    connection,
    prefix: options.prefix ?? DEFAULT_QUEUE_PREFIX,
    concurrency: options.concurrency ?? 1,
  });
}
