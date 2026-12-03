import { createHmac } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isTerminalJobStatus, type JobProgressEvent } from '@tadvingari/shared';
import { safeEqual } from '../../lib/crypto';
import type { JobRow } from './jobs';

/*
 * Server-Sent Events for job progress (`GET /v1/jobs/:id/events`). EventSource cannot send an
 * Authorization header, so the stream also accepts `?token=<access JWT>` or, preferably, a
 * short-lived job-scoped `?streamToken=` from `POST /v1/jobs/:id/stream-token` (keeps the long-lived
 * access token out of URLs/logs).
 */

export const sseConfig = {
  /** Comment line sent this often so proxies keep the connection open. */
  heartbeatMs: 15_000,
  /** Streams are closed after this long; EventSource reconnects automatically. */
  maxLifetimeMs: 30 * 60_000,
  /** Client reconnect delay advertised with `retry:`. */
  retryMs: 3_000,
};

export const STREAM_TOKEN_TTL_SEC = 10 * 60;

function streamKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('tadvingari:job-stream:v1').digest();
}

function streamSig(secret: string, jobId: string, userId: string, exp: number): string {
  return createHmac('sha256', streamKey(secret)).update(`${jobId}:${userId}:${exp}`).digest('base64url');
}

export function signStreamToken(secret: string, jobId: string, userId: string, nowMs: number, ttlSec = STREAM_TOKEN_TTL_SEC): { token: string; expiresAt: Date } {
  const exp = Math.floor(nowMs / 1000) + ttlSec;
  return { token: `${userId}.${exp}.${streamSig(secret, jobId, userId, exp)}`, expiresAt: new Date(exp * 1000) };
}

/** User id of a valid stream token for `jobId`, else null. */
export function verifyStreamToken(secret: string, jobId: string, token: string, nowMs: number): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userId, expRaw, sig] = parts as [string, string, string];
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || exp * 1000 < nowMs) return null;
  return safeEqual(streamSig(secret, jobId, userId, exp), sig) ? userId : null;
}

/** Progress event describing the job row's current state (first event of every stream); `ts` = row update time. */
export function snapshotEvent(job: JobRow): JobProgressEvent {
  return {
    jobId: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    ...(job.output ? { output: job.output as never } : {}),
    ...(job.error ? { error: job.error } : {}),
    ts: job.updatedAt.getTime(),
  };
}

export interface SseStreamDeps {
  subscribe(handler: (event: JobProgressEvent) => void): Promise<() => Promise<void>>;
  /** Current state; read after subscribing so no event is lost in between. */
  snapshot(): Promise<JobProgressEvent>;
}

/**
 * Hijack the reply and stream events until the job finishes, the client disconnects or the
 * lifetime ends. Events are `data: <JobProgressEvent JSON>` with `id: <ts>`; heartbeats are comments.
 */
export async function streamJobEvents(req: FastifyRequest, reply: FastifyReply, deps: SseStreamDeps): Promise<void> {
  reply.hijack();
  const raw = reply.raw;
  const headers: Record<string, string | number | string[]> = {};
  for (const [k, v] of Object.entries(reply.getHeaders())) if (v !== undefined) headers[k] = v as string | number | string[];
  raw.writeHead(200, {
    ...headers,
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  raw.write(`retry: ${sseConfig.retryMs}\n\n`);

  let closed = false;
  // Events that arrive while the snapshot is being read are buffered; afterwards only those newer
  // than the snapshot (writers update the DB row before publishing) are replayed, in order.
  let ready = false;
  const pending: JobProgressEvent[] = [];
  let unsubscribe: (() => Promise<void>) | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let lifetime: NodeJS.Timeout | null = null;

  const finish = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    if (lifetime) clearTimeout(lifetime);
    const u = unsubscribe;
    unsubscribe = null;
    if (u) u().catch((err: unknown) => req.log.warn({ err }, 'sse unsubscribe failed'));
    if (!raw.writableEnded) raw.end();
  };

  const send = (event: JobProgressEvent) => {
    if (closed) return;
    raw.write(`id: ${event.ts}\ndata: ${JSON.stringify(event)}\n\n`);
    if (isTerminalJobStatus(event.status)) finish();
  };

  raw.on('close', finish);
  raw.on('error', finish);

  try {
    unsubscribe = await deps.subscribe((event) => {
      if (ready) send(event);
      else pending.push(event);
    });
    if (closed) {
      finish();
      return;
    }
    const snap = await deps.snapshot();
    send(snap);
    ready = true;
    for (const e of pending.splice(0)) if (e.ts > snap.ts) send(e);
    if (closed) return;
    heartbeat = setInterval(() => {
      if (!closed) raw.write(`: ping ${Date.now()}\n\n`);
    }, sseConfig.heartbeatMs);
    lifetime = setTimeout(finish, sseConfig.maxLifetimeMs);
  } catch (err) {
    req.log.error({ err }, 'sse stream failed');
    if (!closed) raw.write(`event: error\ndata: ${JSON.stringify({ code: 'INTERNAL', messageFa: 'ارتباط با سرور قطع شد؛ دوباره تلاش کنید.' })}\n\n`);
    finish();
  }
}
