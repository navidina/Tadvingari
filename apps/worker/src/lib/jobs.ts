import { randomUUID } from 'node:crypto';
import { checkRenderQuota, watermarkRequired } from '@tadvingari/billing';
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
 * monthly render quota is checked, and the BullMQ priority follows the plan (free → low).
 */
export async function enqueueFollowUpRender(
  runtime: WorkerRuntime,
  owner: JobOwner,
  input: { projectId: string; versionId: string; durationSec: number; parentJobId: string },
): Promise<FollowUpRender> {
  if (!owner.userId) return { jobId: null, skipped: 'no_user' };
  const now = runtime.now();
  try {
    await checkRenderQuota(runtime.db, { userId: owner.userId, teamId: owner.teamId, seconds: input.durationSec, now });
  } catch (err) {
    if (isAppError(err) && err.code === 'QUOTA_EXCEEDED') return { jobId: null, skipped: 'quota_exceeded' };
    throw err;
  }
  const plan = await ownerPlan(runtime.db, owner, now);
  const priority = priorityForPlan(plan);
  const renderInput: RenderJobInput = {
    projectId: input.projectId,
    versionId: input.versionId,
    quality: plan.entitlements.maxQuality,
    watermark: watermarkRequired(plan.entitlements),
  };
  const jobId = randomUUID();
  await runtime.db.insert(schema.jobs).values({
    id: jobId,
    type: 'render',
    status: 'queued',
    queue: 'render',
    priority: PRIORITY[priority],
    userId: owner.userId,
    teamId: owner.teamId,
    projectId: input.projectId,
    input: { ...renderInput, parentJobId: input.parentJobId },
    tokensReserved: 0,
  });
  try {
    await enqueueJob(
      runtime.redis,
      {
        jobId,
        type: 'render',
        input: renderInput,
        userId: owner.userId,
        teamId: owner.teamId,
        projectId: input.projectId,
        walletId: null,
        reservationId: null,
        requestedAt: now.toISOString(),
      },
      { prefix: runtime.queuePrefix, priority },
    );
  } catch (err) {
    await runtime.db
      .update(schema.jobs)
      .set({ status: 'failed', error: errorBody('SERVICE_UNAVAILABLE'), finishedAt: runtime.now() })
      .where(eq(schema.jobs.id, jobId));
    throw err;
  }
  return { jobId };
}
