import { createHash, randomUUID } from 'node:crypto';
import { holdRenderQuota, RENDER_QUOTA_INPUT_KEY, settleRenderQuota, watermarkRequired } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { enqueueJob, PRIORITY } from '@tadvingari/queue';
import { errorBody, isAppError, type RenderJobInput } from '@tadvingari/shared';
import type { WorkerRuntime } from '../types';
import { ownerPlan, priorityForPlan } from './billing';
import type { JobOwner } from './owner';

export interface FollowUpRender {
  jobId: string | null;
  /** Why no render was enqueued (quota, no user…). */
  skipped?: 'quota_exceeded' | 'no_user';
}

/**
 * Enqueue a free render of a project version created by an AI job (`autoRender`). Quality and
 * watermark come from the owner's plan (never tokens: 1080p only when the plan includes it), the
 * monthly render quota is taken atomically with the job row, and the BullMQ priority follows the plan (free → low).
 */
export async function enqueueFollowUpRender(
  runtime: WorkerRuntime,
  owner: JobOwner,
  input: { projectId: string; versionId: string; durationSec: number; parentJobId: string; jobId?: string },
): Promise<FollowUpRender> {
  if (!owner.userId) return { jobId: null, skipped: 'no_user' };
  const userId = owner.userId;
  const now = runtime.now();
  const plan = await ownerPlan(runtime.db, owner, now);
  const priority = priorityForPlan(plan);
  const renderInput: RenderJobInput = {
    projectId: input.projectId,
    versionId: input.versionId,
    quality: plan.entitlements.maxQuality,
    watermark: watermarkRequired(plan.entitlements),
  };
  // A caller-chosen (deterministic) id makes this idempotent when the parent job is retried.
  const jobId = input.jobId ?? randomUUID();
  let created: boolean;
  try {
    created = await runtime.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.jobs)
        .values({
          id: jobId,
          type: 'render',
          status: 'queued',
          queue: 'render',
          priority: PRIORITY[priority],
          userId,
          teamId: owner.teamId,
          projectId: input.projectId,
          input: { ...renderInput, parentJobId: input.parentJobId },
          tokensReserved: 0,
        })
        .onConflictDoNothing({ target: schema.jobs.id })
        .returning({ id: schema.jobs.id });
      if (!row) return false;
      // Quota taken atomically with the job (refunded / trued up by the render itself).
      const hold = await holdRenderQuota(tx, { userId, teamId: owner.teamId, seconds: input.durationSec, now });
      await tx
        .update(schema.jobs)
        .set({ input: { ...renderInput, parentJobId: input.parentJobId, [RENDER_QUOTA_INPUT_KEY]: hold } })
        .where(eq(schema.jobs.id, jobId));
      return true;
    });
  } catch (err) {
    if (isAppError(err) && err.code === 'QUOTA_EXCEEDED') return { jobId: null, skipped: 'quota_exceeded' };
    throw err;
  }
  if (!created) {
    const [existing] = await runtime.db.select({ status: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
    // Already enqueued by an earlier attempt of the parent (BullMQ dedupes the same job id).
    if (existing?.status !== 'queued') return { jobId };
  }
  try {
    await enqueueJob(
      runtime.redis,
      {
        jobId,
        type: 'render',
        input: renderInput,
        userId,
        teamId: owner.teamId,
        projectId: input.projectId,
        walletId: null,
        reservationId: null,
        requestedAt: now.toISOString(),
      },
      { prefix: runtime.queuePrefix, priority },
    );
  } catch (err) {
    await settleRenderQuota(runtime.db, jobId, null).catch(() => undefined);
    await runtime.db
      .update(schema.jobs)
      .set({ status: 'failed', error: errorBody('SERVICE_UNAVAILABLE'), finishedAt: runtime.now() })
      .where(eq(schema.jobs.id, jobId));
    throw err;
  }
  return { jobId };
}

/** Deterministic UUID (v4 layout) from a name, for ids that must be stable across job retries. */
export function stableUuid(name: string): string {
  const h = createHash('sha256').update(name).digest();
  h[6] = (h[6]! & 0x0f) | 0x40;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}
