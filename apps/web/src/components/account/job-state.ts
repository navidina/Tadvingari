/* Pure job/project helpers of the dashboard (unit tested; kept free of React for vitest). */
import { JOB_STATUS_LABELS_FA } from '@tadvingari/shared';
import type { JobSnapshot } from '@/components/editor/jobs';
import type { JobListItem } from '@/lib/api/workspace';

/** Applies a live snapshot to a job row (pure; exported for tests). */
export function applySnapshot(job: JobListItem, s: JobSnapshot): JobListItem {
  if (job.id !== s.jobId) return job;
  return {
    ...job,
    status: s.status,
    progress: s.progress,
    statusLabelFa: JOB_STATUS_LABELS_FA[s.status] ?? job.statusLabelFa,
    ...(s.output !== undefined ? { output: s.output } : {}),
    ...(s.error ? { error: { code: s.error.code, message: s.error.messageFa, messageFa: s.error.messageFa } } : {}),
  };
}

/** First project id produced by an AI job's output. */
export function projectFromOutput(output: unknown): string | null {
  const o = output as { projectId?: unknown; shorts?: { projectId?: unknown }[] } | null | undefined;
  if (o && typeof o.projectId === 'string') return o.projectId;
  if (o && Array.isArray(o.shorts) && typeof o.shorts[0]?.projectId === 'string') return o.shorts[0].projectId as string;
  return null;
}
