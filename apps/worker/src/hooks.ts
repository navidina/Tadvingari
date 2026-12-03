import { deliverWebhook, prepareRenderWebhook } from '@tadvingari/api/webhooks';
import { eq, schema } from '@tadvingari/db';
import type { JobPayload } from '@tadvingari/queue';
import type { ApiErrorBody, JobType, RenderJobOutput } from '@tadvingari/shared';
import { trackEvent } from './lib/analytics';
import type { WorkerRuntime } from './types';

/*
 * Side effects after a job reached a final state (never fail the job): product analytics (the
 * north-star "exported videos" KPI, AI usage) and signed webhooks for business-API renders.
 */

export type FinalStatus = 'succeeded' | 'failed' | 'canceled';

export interface FinishedJob {
  payload: JobPayload;
  status: FinalStatus;
  output?: unknown;
  tokensCharged?: number;
  error?: ApiErrorBody;
}

/** Pending webhook deliveries (awaited on graceful shutdown). */
const pending = new Set<Promise<void>>();

export async function waitForPendingHooks(timeoutMs = 10_000): Promise<void> {
  if (!pending.size) return;
  await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, timeoutMs).unref())]);
}

/** Signed download link lifetime sent in render webhooks. */
const WEBHOOK_DOWNLOAD_TTL_SEC = 24 * 3600;

/** Deliver the `render.*` webhook of a finished business-API render (if it asked for one). */
export async function deliverRenderWebhook(runtime: WorkerRuntime, jobId: string, opts: { fetchImpl?: typeof fetch; attempts?: number; backoffMs?: (n: number) => number } = {}): Promise<boolean> {
  const [job] = await runtime.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
  if (!job || job.type !== 'render' || !job.apiKeyId) return false;
  let download: { url: string; expiresAt: Date } | null = null;
  const out = job.output as Partial<RenderJobOutput> | null;
  if (job.status === 'succeeded' && out?.assetId) {
    const [asset] = await runtime.db.select({ key: schema.assets.storageKey }).from(schema.assets).where(eq(schema.assets.id, out.assetId)).limit(1);
    if (asset) {
      const url = await runtime.storage.getSignedDownloadUrl(asset.key, { expiresInSec: WEBHOOK_DOWNLOAD_TTL_SEC, filename: `tadvingari-${job.id.slice(0, 8)}.mp4` });
      download = { url, expiresAt: new Date(runtime.now().getTime() + WEBHOOK_DOWNLOAD_TTL_SEC * 1000) };
    }
  }
  const hook = prepareRenderWebhook(
    {
      id: job.id,
      status: job.status,
      projectId: job.projectId,
      apiKeyId: job.apiKeyId,
      input: job.input,
      output: job.output,
      error: job.error ? { code: String(job.error.code), message: job.error.message, messageFa: job.error.messageFa } : null,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    },
    runtime.env.JWT_SECRET,
    download,
    { now: runtime.now() },
  );
  if (!hook) return false;
  const res = await deliverWebhook({
    ...hook,
    allowHttp: runtime.env.NODE_ENV !== 'production',
    // SSRF: private/loopback callback hosts only with ALLOW_PRIVATE_FETCH (automated tests).
    allowPrivate: runtime.env.ALLOW_PRIVATE_FETCH,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.attempts ? { attempts: opts.attempts } : {}),
    ...(opts.backoffMs ? { backoffMs: opts.backoffMs } : {}),
  });
  runtime.log[res.delivered ? 'info' : 'warn']({ jobId, deliveryId: res.deliveryId, attempts: res.attempts }, res.delivered ? 'render webhook delivered' : 'render webhook not delivered');
  return res.delivered;
}

/** Run after-job side effects; webhook delivery continues in the background. */
export async function afterJob(runtime: WorkerRuntime, job: FinishedJob): Promise<void> {
  const { payload, status } = job;
  const type: JobType = payload.type;
  const ts = runtime.now();
  if (type === 'render') {
    const input = payload.input as { projectId?: string; versionId?: string; quality?: string; watermark?: boolean };
    if (status === 'succeeded') {
      const out = (job.output ?? {}) as Partial<RenderJobOutput>;
      const props = {
        jobId: payload.jobId,
        projectId: input.projectId ?? payload.projectId,
        versionId: input.versionId,
        quality: out.quality ?? input.quality,
        watermark: out.watermark ?? input.watermark,
        durationSec: out.durationSec,
        renderMs: out.renderMs,
        viaApi: Boolean(payload.apiKeyId),
        teamId: payload.teamId,
      };
      // `video_exported` is the north-star event; `export_completed` closes the export funnel
      // (export_started → export_completed | export_failed) used by the phase-gate queries.
      await trackEvent(runtime.db, runtime.log, payload.userId, 'video_exported', props, ts);
      await trackEvent(runtime.db, runtime.log, payload.userId, 'export_completed', props, ts);
      if (payload.apiKeyId) await trackEvent(runtime.db, runtime.log, payload.userId, 'api_render', { ...props, apiKeyId: payload.apiKeyId }, ts);
    } else if (status === 'failed') {
      await trackEvent(runtime.db, runtime.log, payload.userId, 'export_failed', { jobId: payload.jobId, projectId: input.projectId ?? payload.projectId, code: job.error?.code ?? null }, ts);
    }
    if (payload.apiKeyId) {
      const p = deliverRenderWebhook(runtime, payload.jobId)
        .then(() => undefined)
        .catch((err: unknown) => runtime.log.warn({ err, jobId: payload.jobId }, 'render webhook failed'));
      pending.add(p);
      void p.finally(() => pending.delete(p));
    }
  } else if (status === 'succeeded') {
    await trackEvent(runtime.db, runtime.log, payload.userId, 'ai_job_succeeded', { jobId: payload.jobId, type, tokens: job.tokensCharged ?? 0, teamId: payload.teamId }, ts);
  } else if (status === 'failed') {
    await trackEvent(runtime.db, runtime.log, payload.userId, 'ai_job_failed', { jobId: payload.jobId, type, code: job.error?.code ?? null }, ts);
  }
  if (status === 'succeeded' && (job.tokensCharged ?? 0) > 0) {
    await trackEvent(runtime.db, runtime.log, payload.userId, 'tokens_spent', { jobId: payload.jobId, op: type, tokens: job.tokensCharged ?? 0, teamId: payload.teamId }, ts);
  }
}
