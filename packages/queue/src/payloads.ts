import type { JobInput, JobType, QueueName } from '@tadvingari/shared';
import { JOB_TYPES, queueForJobType } from '@tadvingari/shared';

export { JOB_TYPES, queueForJobType };
export type { JobType, QueueName };

/**
 * Data carried by every BullMQ job. The DB `jobs` row (same id) is the source of truth for
 * status/output; the payload only carries what a processor needs to start.
 */
export interface JobPayload<T extends JobType = JobType> {
  /** `jobs.id` (also the BullMQ job id). */
  jobId: string;
  type: T;
  input: JobInput<T>;
  userId: string | null;
  teamId: string | null;
  projectId: string | null;
  walletId: string | null;
  /** Token reservation to settle on success / release on final failure. */
  reservationId: string | null;
  /** Set for business API (`/v1/public/*`) renders. */
  apiKeyId?: string | null;
  /** ISO timestamp of the API request. */
  requestedAt: string;
}

/** Union of payloads for every job type (discriminated by `type`). */
export type AnyJobPayload = { [T in JobType]: JobPayload<T> }[JobType];

/** Narrow a payload to a specific type. */
export function isPayloadOfType<T extends JobType>(payload: AnyJobPayload, type: T): payload is Extract<AnyJobPayload, { type: T }> {
  return payload.type === type;
}

/** Retry policy per job type (render is CPU-heavy; AI calls retry on provider hiccups). */
export const JOB_ATTEMPTS: Record<JobType, number> = {
  render: 2,
  transcribe: 3,
  silence_cut: 2,
  tts: 3,
  director: 2,
  text_to_video: 2,
  long_to_shorts: 2,
  translate: 3,
  dub: 2,
  image_gen: 2,
  video_gen: 1,
  bg_remove: 3,
  cover: 2,
};

/** BullMQ priority: lower = sooner. Pro/business plans get the fast lane. */
export const PRIORITY = { high: 1, normal: 10, low: 20 } as const;
export type PriorityLevel = keyof typeof PRIORITY;
