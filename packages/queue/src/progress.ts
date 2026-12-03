import type { Redis } from 'ioredis';
import { jobChannel, jobProgressEventSchema, type JobProgressEvent, type JobType } from '@tadvingari/shared';

/*
 * Job progress pub/sub. Publishers (worker) send JSON events on channel `job:<id>` and keep the
 * latest event at key `job:<id>:last` (TTL 24h) so late SSE subscribers can catch up.
 */

export const LAST_EVENT_TTL_SEC = 24 * 3600;

export function lastEventKey(jobId: string): string {
  return `${jobChannel(jobId)}:last`;
}

export type ProgressEventInput<T extends JobType = JobType> = Omit<JobProgressEvent<T>, 'ts'> & { ts?: number };

/** Publish a progress event and remember it as the job's latest state. */
export async function publishProgress<T extends JobType>(redis: Redis, event: ProgressEventInput<T>): Promise<JobProgressEvent<T>> {
  const full = { ...event, ts: event.ts ?? Date.now() } as JobProgressEvent<T>;
  const json = JSON.stringify(full);
  await redis.multi().set(lastEventKey(full.jobId), json, 'EX', LAST_EVENT_TTL_SEC).publish(jobChannel(full.jobId), json).exec();
  return full;
}

/** Latest published event for a job, or null. */
export async function getLastProgress(redis: Redis, jobId: string): Promise<JobProgressEvent | null> {
  const raw = await redis.get(lastEventKey(jobId));
  return raw ? parseEvent(raw) : null;
}

function parseEvent(raw: string): JobProgressEvent | null {
  try {
    const parsed = jobProgressEventSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as JobProgressEvent) : null;
  } catch {
    return null;
  }
}

export type ProgressHandler = (event: JobProgressEvent) => void;
export type Unsubscribe = () => Promise<void>;

/**
 * Subscribe to a single job's events with a dedicated connection (duplicated from `redis`).
 * Fine for scripts/tests; servers with many SSE clients should use `ProgressHub`.
 */
export async function subscribeProgress(redis: Redis, jobId: string, handler: ProgressHandler): Promise<Unsubscribe> {
  const sub = redis.duplicate();
  const channel = jobChannel(jobId);
  sub.on('message', (ch: string, message: string) => {
    if (ch !== channel) return;
    const event = parseEvent(message);
    if (event) handler(event);
  });
  await sub.subscribe(channel);
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    try {
      await sub.unsubscribe(channel);
      await sub.quit();
    } catch {
      sub.disconnect();
    }
  };
}

/**
 * Multiplexes many job subscriptions over ONE subscriber connection (API SSE endpoint).
 * Channels are subscribed on first listener and unsubscribed when the last one leaves.
 */
export class ProgressHub {
  private readonly sub: Redis;
  private readonly listeners = new Map<string, Set<ProgressHandler>>();
  private closed = false;

  constructor(redis: Redis) {
    this.sub = redis.duplicate();
    this.sub.on('message', (channel: string, message: string) => {
      const set = this.listeners.get(channel);
      if (!set?.size) return;
      const event = parseEvent(message);
      if (!event) return;
      for (const handler of set) {
        try {
          handler(event);
        } catch {
          // A failing listener must not break the others.
        }
      }
    });
  }

  /** Number of channels currently subscribed. */
  get channelCount(): number {
    return this.listeners.size;
  }

  async subscribe(jobId: string, handler: ProgressHandler): Promise<Unsubscribe> {
    if (this.closed) throw new Error('ProgressHub is closed');
    const channel = jobChannel(jobId);
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      await this.sub.subscribe(channel);
    }
    set.add(handler);
    let done = false;
    return async () => {
      if (done) return;
      done = true;
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.listeners.delete(channel);
        if (!this.closed) await this.sub.unsubscribe(channel).catch(() => undefined);
      }
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    try {
      await this.sub.quit();
    } catch {
      this.sub.disconnect();
    }
  }
}
