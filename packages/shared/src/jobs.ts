import { z } from 'zod';
import { aspectSchema, languageSchema, qualitySchema, type Language, type Quality } from './media';
import type { CaptionSegment, CutRange, ProjectDoc } from './project';
import type { ApiErrorBody } from './errors';
import type { TokenOp } from './tokens';

/*
 * Background job vocabulary. Queue `render` runs `render`; queue `ai` runs everything else.
 * Every job has a row in DB table `jobs`; `input` is validated with `jobInputSchemas[type]`
 * by the API before enqueueing; `output` follows `JobOutputMap[type]`.
 */

export const JOB_TYPES = [
  'render',
  'transcribe',
  'silence_cut',
  'tts',
  'director',
  'text_to_video',
  'long_to_shorts',
  'translate',
  'dub',
  'image_gen',
  'video_gen',
  'bg_remove',
  'cover',
] as const;
export type JobType = (typeof JOB_TYPES)[number];
export const jobTypeSchema = z.enum(JOB_TYPES);

export const AI_JOB_TYPES = JOB_TYPES.filter((t) => t !== 'render') as Exclude<JobType, 'render'>[];
export type AiJobType = Exclude<JobType, 'render'>;

export const JOB_STATUSES = ['queued', 'running', 'awaiting_confirmation', 'succeeded', 'failed', 'canceled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const jobStatusSchema = z.enum(JOB_STATUSES);
export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['succeeded', 'failed', 'canceled'];
export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

export const JOB_STATUS_LABELS_FA: Record<JobStatus, string> = {
  queued: 'در صف',
  running: 'در حال پردازش',
  awaiting_confirmation: 'منتظر تأیید شما',
  succeeded: 'انجام شد',
  failed: 'ناموفق',
  canceled: 'لغو شد',
};

export const QUEUE_NAMES = ['render', 'ai'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export function queueForJobType(type: JobType): QueueName {
  return type === 'render' ? 'render' : 'ai';
}

/** Every job type maps 1:1 to a token op of the same name. */
export function tokenOpForJobType(type: JobType): TokenOp {
  return type;
}

export const JOB_TYPE_LABELS_FA: Record<JobType, string> = {
  render: 'رندر ویدیو',
  transcribe: 'زیرنویس خودکار',
  silence_cut: 'برش سکوت',
  tts: 'صداگذاری',
  director: 'کارگردان هوشمند',
  text_to_video: 'ساخت ویدیو از متن',
  long_to_shorts: 'تبدیل به ریلز',
  translate: 'ترجمهٔ زیرنویس',
  dub: 'دوبله',
  image_gen: 'تولید تصویر',
  video_gen: 'تولید کلیپ',
  bg_remove: 'حذف پس‌زمینه',
  cover: 'ساخت کاور',
};

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const id = z.string().min(1);
const prompt = z.string().trim().min(3).max(4000);

export const renderJobInputSchema = z.object({
  projectId: id,
  /** Version to render; API fills the project's current version when omitted by the client. */
  versionId: id,
  quality: qualitySchema,
  /** Decided server-side from plan/tokens, never trusted from the client. */
  watermark: z.boolean(),
  /** API render (`/v1/public/*`) callers may receive a webhook. */
  webhookUrl: z.url().optional(),
});
export type RenderJobInput = z.infer<typeof renderJobInputSchema>;

export const transcribeJobInputSchema = z.object({
  assetId: id,
  projectId: id.optional(),
  language: languageSchema.default('fa'),
  /** Apply transcript as project captions when done. */
  applyToProject: z.boolean().default(true),
});
export type TranscribeJobInput = z.infer<typeof transcribeJobInputSchema>;

export const silenceCutJobInputSchema = z.object({
  assetId: id,
  projectId: id.optional(),
  minSilenceSec: z.number().min(0.1).max(10).default(0.6),
  thresholdDb: z.number().min(-90).max(0).default(-35),
  paddingSec: z.number().min(0).max(2).default(0.12),
});
export type SilenceCutJobInput = z.infer<typeof silenceCutJobInputSchema>;

export const ttsJobInputSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  language: languageSchema.default('fa'),
  voice: z.string().max(64).optional(),
  speed: z.number().min(0.5).max(2).default(1),
  projectId: id.optional(),
});
export type TtsJobInput = z.infer<typeof ttsJobInputSchema>;

export const directorJobInputSchema = z.object({
  prompt,
  aspect: aspectSchema.default('9:16'),
  projectId: id.optional(),
  targetDurationSec: z.number().min(5).max(180).default(30),
  /** Assets the user wants used (logo, product images, footage). */
  assetIds: z.array(id).max(20).default([]),
});
export type DirectorJobInput = z.infer<typeof directorJobInputSchema>;

export const textToVideoJobInputSchema = z
  .object({
    prompt: prompt.optional(),
    productUrl: z.url().optional(),
    aspect: aspectSchema.default('9:16'),
    voice: z.string().max(64).optional(),
    targetDurationSec: z.number().min(5).max(180).default(30),
    projectId: id.optional(),
    /** Enqueue a render of the new project when done (quality/watermark from the owner's plan). */
    autoRender: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.prompt || v.productUrl), { message: 'prompt or productUrl is required', path: ['prompt'] });
export type TextToVideoJobInput = z.infer<typeof textToVideoJobInputSchema>;

export const longToShortsJobInputSchema = z.object({
  assetId: id,
  count: z.number().int().min(1).max(10).default(3),
  targetDurationSec: z.number().min(10).max(120).default(45),
  aspect: aspectSchema.default('9:16'),
  captionStyleId: z.string().optional(),
  /** Enqueue a render of every created short (quality/watermark from the owner's plan). */
  autoRender: z.boolean().default(false),
});
export type LongToShortsJobInput = z.infer<typeof longToShortsJobInputSchema>;

export const translateJobInputSchema = z.object({
  projectId: id,
  sourceLanguage: languageSchema.default('fa'),
  targetLanguage: languageSchema,
  /** Create a new project version with translated captions (default) or return only. */
  applyToProject: z.boolean().default(true),
});
export type TranslateJobInput = z.infer<typeof translateJobInputSchema>;

export const dubJobInputSchema = z.object({
  assetId: id,
  projectId: id.optional(),
  sourceLanguage: languageSchema.default('fa'),
  targetLanguage: languageSchema,
  voice: z.string().max(64).optional(),
});
export type DubJobInput = z.infer<typeof dubJobInputSchema>;

export const imageGenJobInputSchema = z.object({
  prompt,
  aspect: aspectSchema.default('1:1'),
  count: z.number().int().min(1).max(4).default(1),
  style: z.string().max(64).optional(),
});
export type ImageGenJobInput = z.infer<typeof imageGenJobInputSchema>;

export const videoGenJobInputSchema = z.object({
  prompt,
  aspect: aspectSchema.default('9:16'),
  durationSec: z.union([z.literal(5), z.literal(10)]).default(5),
  imageAssetId: id.optional(),
  /** Project the clip is generated for (the job row is linked to it so the editor can resume the preview). */
  projectId: id.optional(),
  /** Set by the confirm endpoint after the user approves the preview/estimate. */
  confirmed: z.boolean().default(false),
});
export type VideoGenJobInput = z.infer<typeof videoGenJobInputSchema>;

export const bgRemoveJobInputSchema = z.object({ assetId: id });
export type BgRemoveJobInput = z.infer<typeof bgRemoveJobInputSchema>;

export const coverJobInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().max(200).optional(),
  aspect: aspectSchema.default('9:16'),
  projectId: id.optional(),
  /** Frame source (video) or base image. */
  assetId: id.optional(),
  style: z.string().max(64).optional(),
});
export type CoverJobInput = z.infer<typeof coverJobInputSchema>;

export const jobInputSchemas = {
  render: renderJobInputSchema,
  transcribe: transcribeJobInputSchema,
  silence_cut: silenceCutJobInputSchema,
  tts: ttsJobInputSchema,
  director: directorJobInputSchema,
  text_to_video: textToVideoJobInputSchema,
  long_to_shorts: longToShortsJobInputSchema,
  translate: translateJobInputSchema,
  dub: dubJobInputSchema,
  image_gen: imageGenJobInputSchema,
  video_gen: videoGenJobInputSchema,
  bg_remove: bgRemoveJobInputSchema,
  cover: coverJobInputSchema,
} as const satisfies Record<JobType, z.ZodType>;

export type JobInputMap = { [K in JobType]: z.output<(typeof jobInputSchemas)[K]> };
export type JobInput<T extends JobType = JobType> = JobInputMap[T];

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export interface RenderJobOutput {
  assetId: string;
  durationSec: number;
  width: number;
  height: number;
  quality: Quality;
  watermark: boolean;
  renderMs: number;
}
export interface TranscribeJobOutput {
  transcriptId: string;
  language: Language;
  durationSec: number;
  segments: CaptionSegment[];
  /** New project version created with captions, if applied. */
  versionId?: string;
}
export interface SilenceCutJobOutput {
  cuts: CutRange[];
  removedSec: number;
  versionId?: string;
}
export interface TtsJobOutput {
  assetId: string;
  durationSec: number;
  /** New project version with the voice-over on an audio track (when `projectId` was given). */
  versionId?: string;
}
export interface DirectorJobOutput {
  projectId: string;
  versionId: string;
  doc: ProjectDoc;
}
export interface TextToVideoJobOutput {
  projectId: string;
  versionId: string;
  script: string;
  voiceAssetId?: string;
  /** Render job enqueued when `autoRender` was requested. */
  renderJobId?: string;
}
export interface LongToShortsJobOutput {
  shorts: { projectId: string; versionId: string; start: number; end: number; title: string; score: number; renderJobId?: string }[];
}
export interface TranslateJobOutput {
  targetLanguage: Language;
  segments: CaptionSegment[];
  versionId?: string;
}
export interface DubJobOutput {
  assetId: string;
  transcriptId?: string;
  versionId?: string;
}
export interface ImageGenJobOutput {
  assetIds: string[];
}
export interface VideoGenJobOutput {
  assetId: string;
  durationSec: number;
  previewAssetId?: string;
}
export interface BgRemoveJobOutput {
  assetId: string;
}
export interface CoverJobOutput {
  assetId: string;
}

export interface JobOutputMap {
  render: RenderJobOutput;
  transcribe: TranscribeJobOutput;
  silence_cut: SilenceCutJobOutput;
  tts: TtsJobOutput;
  director: DirectorJobOutput;
  text_to_video: TextToVideoJobOutput;
  long_to_shorts: LongToShortsJobOutput;
  translate: TranslateJobOutput;
  dub: DubJobOutput;
  image_gen: ImageGenJobOutput;
  video_gen: VideoGenJobOutput;
  bg_remove: BgRemoveJobOutput;
  cover: CoverJobOutput;
}
export type JobOutput<T extends JobType = JobType> = JobOutputMap[T];

// ---------------------------------------------------------------------------
// Progress events (Redis pub/sub channel `job:<id>` → SSE `GET /v1/jobs/:id/events`)
// ---------------------------------------------------------------------------

export interface JobProgressEvent<T extends JobType = JobType> {
  jobId: string;
  type: T;
  status: JobStatus;
  /** 0..100 */
  progress: number;
  /** Optional Persian status line for the UI ("در حال رندر فریم‌ها…"). */
  messageFa?: string;
  output?: JobOutputMap[T];
  error?: ApiErrorBody;
  /** epoch ms */
  ts: number;
}

export const jobProgressEventSchema = z.object({
  jobId: z.string(),
  type: jobTypeSchema,
  status: jobStatusSchema,
  progress: z.number().min(0).max(100),
  messageFa: z.string().optional(),
  output: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string(), messageFa: z.string(), details: z.unknown().optional() }).optional(),
  ts: z.number(),
});

export function jobChannel(jobId: string): string {
  return `job:${jobId}`;
}

