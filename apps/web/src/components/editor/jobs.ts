/*
 * Live job progress: Server-Sent Events from `GET /v1/jobs/:id/events`, authorized with a
 * short-lived job-scoped token from `POST /v1/jobs/:id/stream-token`. The access JWT never goes
 * into the URL (URLs end up in proxy and access logs). When the server closes the stream before
 * the job finished (the stream token expired, a deploy), a fresh token is minted and the stream
 * reopened; after repeated failures (proxies that buffer SSE) it falls back to polling
 * `GET /v1/jobs/:id`.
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

/** Events URL path for a stream token (only the job-scoped token, never the access JWT). */
export function jobEventsPath(jobId: string, streamToken: string): string {
  return `/v1/jobs/${encodeURIComponent(jobId)}/events?streamToken=${encodeURIComponent(streamToken)}`;
}

/** How many times a closed stream is reopened with a fresh token before switching to polling. */
export const MAX_STREAM_RENEWALS = 3;

/** Watch a job until it finishes. Returns a function that stops watching. */
export function watchJob(api: EditorApi, jobId: string, opts: WatchJobOptions): () => void {
  let stopped = false;
  let finished = false;
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let streamErrors = 0;
  let renewals = 0;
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

  const startStream = async (): Promise<void> => {
    if (!ES) return void poll();
    try {
      const { streamToken } = await api.streamToken(jobId);
      if (stopped || finished) return;
      const es = new ES(api.client.url(jobEventsPath(jobId, streamToken)));
      source = es;
      streamErrors = 0;
      es.onmessage = (ev: MessageEvent<string>) => {
        streamErrors = 0;
        const e = parseProgressData(ev.data);
        if (e) emit(snapshotFromEvent(e));
      };
      es.onerror = () => {
        if (source !== es) return;
        streamErrors++;
        // EventSource retries network errors by itself (readyState CONNECTING). CLOSED means the
        // server refused or ended the stream before the terminal event: typically an expired
        // stream token, so mint a new one. Too many failures: poll instead.
        const closed = es.readyState === 2;
        if (!closed && streamErrors < 3) return;
        es.close();
        source = null;
        if (stopped || finished) return;
        if (closed && renewals < MAX_STREAM_RENEWALS) {
          renewals++;
          void startStream();
        } else void poll();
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

/** Statuses of jobs the editor follows again after a reload. */
export const RESUMABLE_JOB_STATUSES = ['running', 'queued', 'awaiting_confirmation'] as const;

/**
 * Jobs of a project that are still in progress (page reload during a transcription or render).
 * Listed in the project's workspace: team jobs carry the team id and the API lists them only in
 * that team's context. A failing status query is skipped (non-critical).
 */
export async function listResumableJobs(api: Pick<EditorApi, 'listJobs'>, projectId: string, teamId: string | null): Promise<JobView[]> {
  const out: JobView[] = [];
  for (const status of RESUMABLE_JOB_STATUSES) {
    try {
      const res = await api.listJobs({ projectId, status }, { teamId });
      out.push(...res.items);
    } catch {
      // non-critical
    }
  }
  return out;
}

