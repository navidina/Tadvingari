/*
 * Live job progress: Server-Sent Events from `GET /v1/jobs/:id/events` (authorized with a
 * short-lived job-scoped stream token), falling back to polling `GET /v1/jobs/:id` when the
 * stream cannot be opened or keeps failing (proxies that buffer SSE, expired tokens).
 */
import { isTerminalJobStatus, jobProgressEventSchema, type JobProgressEvent, type JobStatus } from '@tadvingari/shared';
import type { EditorApi, JobView } from './api';

export interface JobSnapshot {
  jobId: string;
  status: JobStatus;
  progress: number;
  messageFa?: string;
  output?: unknown;
  error?: { code: string; messageFa: string } | null;
}

export interface WatchJobOptions {
  onUpdate(snapshot: JobSnapshot): void;
  /** Called once with the final state (succeeded/failed/canceled). */
  onDone?(snapshot: JobSnapshot): void;
  pollMs?: number;
  /** Inject for tests. */
  eventSource?: typeof EventSource;
}

export function snapshotFromJob(job: Pick<JobView, 'id' | 'status' | 'progress' | 'output' | 'error'>): JobSnapshot {
  return {
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    output: job.output ?? undefined,
    error: job.error ? { code: job.error.code, messageFa: job.error.messageFa } : null,
  };
}

export function snapshotFromEvent(e: JobProgressEvent): JobSnapshot {
  return {
    jobId: e.jobId,
    status: e.status,
    progress: e.progress,
    ...(e.messageFa ? { messageFa: e.messageFa } : {}),
    ...(e.output !== undefined ? { output: e.output } : {}),
    error: e.error ? { code: e.error.code, messageFa: e.error.messageFa } : null,
  };
}

/** Parse one SSE `data:` payload; null for anything that is not a valid progress event. */
export function parseProgressData(data: string): JobProgressEvent | null {
  try {
    const parsed = jobProgressEventSchema.safeParse(JSON.parse(data));
    return parsed.success ? (parsed.data as JobProgressEvent) : null;
  } catch {
    return null;
  }
}

/** Watch a job until it finishes. Returns a function that stops watching. */
export function watchJob(api: EditorApi, jobId: string, opts: WatchJobOptions): () => void {
  let stopped = false;
  let finished = false;
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let streamErrors = 0;
  let lastProgress = -1;
  let lastStatus: JobStatus | null = null;
  const pollMs = opts.pollMs ?? 2000;
  const ES = opts.eventSource ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);

  const emit = (s: JobSnapshot) => {
    if (stopped || finished) return;
    // Late events can arrive out of order across reconnects; never move progress backwards.
    if (s.status === lastStatus && s.progress < lastProgress) return;
    lastProgress = s.progress;
    lastStatus = s.status;
    opts.onUpdate(s);
    if (isTerminalJobStatus(s.status)) {
      finished = true;
      cleanup();
      opts.onDone?.(s);
    }
  };

  const cleanup = () => {
    source?.close();
    source = null;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  const poll = async () => {
    if (stopped || finished) return;
    try {
      const { job } = await api.getJob(jobId);
      emit(snapshotFromJob(job));
    } catch {
      // transient: keep polling
    }
    if (!stopped && !finished) pollTimer = setTimeout(() => void poll(), pollMs);
  };

  const startStream = async () => {
    if (!ES) return void poll();
    try {
      const { url } = await api.streamToken(jobId);
      if (stopped || finished) return;
      source = new ES(api.client.url(url));
      source.onmessage = (ev: MessageEvent<string>) => {
        streamErrors = 0;
        const e = parseProgressData(ev.data);
        if (e) emit(snapshotFromEvent(e));
      };
      source.onerror = () => {
        streamErrors++;
        // The server closes the stream after the terminal event; anything else retries
        // automatically. After repeated failures switch to polling.
        if (streamErrors >= 3 || source?.readyState === 2) {
          source?.close();
          source = null;
          if (!finished) void poll();
        }
      };
    } catch {
      void poll();
    }
  };

  void startStream();
  return () => {
    stopped = true;
    cleanup();
  };
}
