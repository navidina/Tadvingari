import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { estimateOp, queuePriority, type OpEstimate } from '@tadvingari/billing';
import { and, count, eq, inArray, schema, sql } from '@tadvingari/db';
import {
  AI_JOB_TYPES,
  AppError,
  aspectSchema,
  jobInputSchemas,
  languageSchema,
  OP_COSTS,
  tokenOpForJobType,
  type AiJobType,
  type EstimateInput,
  type JobInput,
  type Language,
  type ProjectDoc,
} from '@tadvingari/shared';
import { assertCallbackUrl, WebhookUrlError } from '../../lib/webhooks';
import type { OwnerContext } from '../../lib/context';
import { track } from '../../lib/analytics';
import { loadReadyAsset, type AssetRow } from './assets';
import { contextPlan, fa } from './common';
import { availableTokens, contextWallet, createAndEnqueueJob, type CreatedJob } from './jobs';
import { currentState, loadProject, type ProjectRow } from './projects';

/*
 * AI operations (`POST /v1/ai/<op>`). Each op: validate the request, resolve server-side facts
 * (asset/project ownership, media length) → token estimate (shared `estimateTokens` with DB
 * overrides) → reserve on the context wallet → `jobs` row → enqueue with the typed payload.
 * Expensive ops (`requiresConfirmation`) run a preview first and reserve only on confirm.
 */

const id = z.string().min(1).max(64);
const prompt = z.string().trim().min(3).max(4000);
const teamId = z.string().optional();

/** Request bodies (the worker input is derived from these and validated with `jobInputSchemas`). */
export const aiRequestSchemas = {
  transcribe: z.object({ teamId, assetId: id.optional(), projectId: id.optional(), language: languageSchema.default('fa'), applyToProject: z.boolean().default(true) }),
  silence_cut: z.object({
    teamId,
    assetId: id.optional(),
    projectId: id.optional(),
    minSilenceSec: z.number().min(0.1).max(10).default(0.6),
    thresholdDb: z.number().min(-90).max(0).default(-35),
    paddingSec: z.number().min(0).max(2).default(0.12),
  }),
  tts: z.object({ teamId, text: z.string().trim().min(1).max(20_000), language: languageSchema.default('fa'), voice: z.string().max(64).optional(), speed: z.number().min(0.5).max(2).default(1), projectId: id.optional() }),
  director: z.object({ teamId, prompt, aspect: aspectSchema.default('9:16'), projectId: id.optional(), targetDurationSec: z.number().min(5).max(180).default(30), assetIds: z.array(id).max(20).default([]) }),
  text_to_video: z.object({
    teamId,
    prompt: prompt.optional(),
    productUrl: z.string().trim().max(2000).optional(),
    aspect: aspectSchema.default('9:16'),
    voice: z.string().max(64).optional(),
    targetDurationSec: z.number().min(5).max(180).default(30),
    projectId: id.optional(),
    /** Render the new project when done (free plan-quality render, quota checked by the worker). */
    autoRender: z.boolean().default(false),
  }),
  long_to_shorts: z.object({
    teamId,
    assetId: id,
    count: z.number().int().min(1).max(10).default(3),
    targetDurationSec: z.number().min(10).max(120).default(45),
    aspect: aspectSchema.default('9:16'),
    captionStyleId: z.string().max(80).optional(),
    /** Render every created short when done (plan quality/watermark, quota checked by the worker). */
    autoRender: z.boolean().default(false),
  }),
  translate: z.object({ teamId, projectId: id, sourceLanguage: languageSchema.default('fa'), targetLanguage: languageSchema, applyToProject: z.boolean().default(true) }),
  dub: z.object({ teamId, assetId: id.optional(), projectId: id.optional(), sourceLanguage: languageSchema.default('fa'), targetLanguage: languageSchema, voice: z.string().max(64).optional() }),
  image_gen: z.object({ teamId, prompt, aspect: aspectSchema.default('1:1'), count: z.number().int().min(1).max(4).default(1), style: z.string().max(64).optional() }),
  video_gen: z.object({
    teamId,
    prompt,
    aspect: aspectSchema.default('9:16'),
    durationSec: z.union([z.literal(5), z.literal(10)]).default(5),
    imageAssetId: id.optional(),
    /** Links the job to a project so `GET /v1/jobs?projectId=` can resume an awaiting preview. */
    projectId: id.optional(),
  }),
  bg_remove: z.object({ teamId, assetId: id }),
  cover: z.object({ teamId, title: z.string().trim().min(1).max(120), subtitle: z.string().max(200).optional(), aspect: aspectSchema.default('9:16'), projectId: id.optional(), assetId: id.optional(), style: z.string().max(64).optional() }),
} as const satisfies Record<AiJobType, z.ZodType>;

export type AiRequest<T extends AiJobType> = z.output<(typeof aiRequestSchemas)[T]>;

export function isAiOp(op: string): op is AiJobType {
  return (AI_JOB_TYPES as string[]).includes(op);
}

/** A prepared operation: validated worker input + the facts its price is computed from. */
export interface PreparedOp<T extends AiJobType> {
  type: T;
  input: JobInput<T>;
  estimate: EstimateInput;
  projectId: string | null;
}

/**
 * Spoken length of a text in seconds. Persian narration runs at ≈ 2.3 words/s (≈ 140 wpm); the
 * character fallback covers texts without spaces. Divided by the TTS speed factor.
 */
export function estimateSpeechSeconds(text: string, speed = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const chars = text.replace(/\s+/g, '').length;
  const sec = Math.max(words / 2.3, chars / 13);
  return Math.max(1, Math.ceil(sec / Math.max(0.5, speed)));
}

/** Resource must belong to the same owner as the request context (or be a system asset). */
function assertSameOwner(res: { ownerType: string; userId: string | null; teamId: string | null }, ctx: OwnerContext, what: 'project' | 'asset'): void {
  if (res.ownerType === 'system') return;
  const same = ctx.teamId ? res.teamId === ctx.teamId : !res.teamId && res.userId === ctx.userId;
  if (!same) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: what === 'project' ? 'این پروژه متعلق به فضای کاری دیگری است؛ ابتدا همان فضای کاری را انتخاب کنید.' : 'این فایل متعلق به فضای کاری دیگری است.',
      details: { issues: [{ path: what === 'project' ? 'projectId' : 'assetId', message: 'resource belongs to another workspace', code: 'owner_mismatch' }] },
    });
  }
}

async function projectFor(app: FastifyInstance, ctx: OwnerContext, projectId: string, edit: boolean): Promise<ProjectRow> {
  const project = await loadProject(app, ctx.userId, projectId, edit ? 'projects.edit' : 'projects.view');
  assertSameOwner(project, ctx, 'project');
  return project;
}

async function assetFor(app: FastifyInstance, ctx: OwnerContext, assetId: string, kinds: Parameters<typeof loadReadyAsset>[3]): Promise<AssetRow> {
  const asset = await loadReadyAsset(app, ctx.userId, assetId, kinds);
  assertSameOwner(asset, ctx, 'asset');
  return asset;
}

/** The main video (else audio) of a project's current document. */
function mainMediaAssetId(doc: ProjectDoc): string | null {
  for (const kind of ['video', 'audio'] as const) {
    for (const track of doc.tracks) {
      if (track.hidden) continue;
      for (const clip of track.clips) if (clip.kind === kind) return clip.assetId;
    }
  }
  return null;
}

/** Asset given explicitly, or the project's main video/audio. */
async function mediaSource(app: FastifyInstance, ctx: OwnerContext, body: { assetId?: string; projectId?: string }, editProject: boolean): Promise<{ asset: AssetRow; project: ProjectRow | null }> {
  const project = body.projectId ? await projectFor(app, ctx, body.projectId, editProject) : null;
  let assetId = body.assetId ?? null;
  if (!assetId && project) assetId = mainMediaAssetId((await currentState(app.db, project)).doc);
  if (!assetId) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: 'یک ویدیو یا صدا انتخاب کنید (یا پروژه‌ای که ویدیو دارد).',
      details: { issues: [{ path: 'assetId', message: 'assetId or a projectId with media is required', code: 'required' }] },
    });
  }
  const asset = await assetFor(app, ctx, assetId, ['video', 'audio']);
  return { asset, project };
}

/** A TTS voice as listed by `GET /v1/ai/voices`. */
export interface VoiceView {
  id: string;
  nameFa: string;
  language: Language;
  gender: 'female' | 'male' | 'neutral';
  /** The provider's default voice for this language (used when a request names none). */
  default: boolean;
}

/** Voices of the configured TTS provider (optionally one language); the first per language is its default. */
export function listVoices(app: FastifyInstance, language?: Language): VoiceView[] {
  const seen = new Set<string>();
  return app.ai.tts.listVoices(language).map((v) => {
    const isDefault = !seen.has(v.language);
    seen.add(v.language);
    return { id: v.id, nameFa: v.nameFa, language: v.language, gender: v.gender, default: isDefault };
  });
}

/** 400 when a request names a voice the TTS provider does not offer for `language`. */
function assertVoice(app: FastifyInstance, voice: string | undefined, language: Language): void {
  if (!voice) return;
  const voices = app.ai.tts.listVoices(language);
  if (!voices.length || voices.some((v) => v.id === voice)) return;
  throw new AppError('VALIDATION_ERROR', {
    messageFa: 'این صدا برای زبان انتخاب‌شده در دسترس نیست؛ یکی از صداهای فهرست را انتخاب کنید.',
    details: { issues: [{ path: 'voice', message: `unknown voice for ${language}`, code: 'invalid_value' }], voices: voices.map((v) => v.id) },
  });
}

function seconds(asset: AssetRow): number {
  return Math.max(0, asset.durationSec ?? 0);
}

/** Validate an op request against the context and build the worker input + estimate facts. */
export async function prepareOp<T extends AiJobType>(app: FastifyInstance, ctx: OwnerContext, type: T, raw: unknown): Promise<PreparedOp<T>> {
  const schema = aiRequestSchemas[type] as z.ZodType;
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', { details: { issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message, code: i.code })) } });
  }
  const prepared = await prepareParsed(app, ctx, type, parsed.data as Record<string, unknown>);
  const input = jobInputSchemas[type].parse(prepared.input) as JobInput<T>;
  return { type, input, estimate: prepared.estimate, projectId: prepared.projectId };
}

interface Prepared {
  input: Record<string, unknown>;
  estimate: EstimateInput;
  projectId: string | null;
}

async function prepareParsed(app: FastifyInstance, ctx: OwnerContext, type: AiJobType, b: Record<string, unknown>): Promise<Prepared> {
  const { teamId: _teamId, ...body } = b;
  void _teamId;
  switch (type) {
    case 'transcribe': {
      const r = body as Omit<AiRequest<'transcribe'>, 'teamId'>;
      const { asset, project } = await mediaSource(app, ctx, r, r.applyToProject);
      return { input: { ...r, assetId: asset.id, ...(project ? { projectId: project.id } : {}), applyToProject: Boolean(project) && r.applyToProject }, estimate: { seconds: seconds(asset) }, projectId: project?.id ?? null };
    }
    case 'silence_cut': {
      const r = body as Omit<AiRequest<'silence_cut'>, 'teamId'>;
      const { asset, project } = await mediaSource(app, ctx, r, true);
      return { input: { ...r, assetId: asset.id, ...(project ? { projectId: project.id } : {}) }, estimate: { seconds: seconds(asset) }, projectId: project?.id ?? null };
    }
    case 'tts': {
      const r = body as Omit<AiRequest<'tts'>, 'teamId'>;
      assertVoice(app, r.voice, r.language);
      const project = r.projectId ? await projectFor(app, ctx, r.projectId, true) : null;
      return { input: r, estimate: { seconds: estimateSpeechSeconds(r.text, r.speed) }, projectId: project?.id ?? null };
    }
    case 'director': {
      const r = body as Omit<AiRequest<'director'>, 'teamId'>;
      const project = r.projectId ? await projectFor(app, ctx, r.projectId, true) : null;
      for (const a of r.assetIds) await assetFor(app, ctx, a, ['video', 'image', 'logo', 'audio']);
      return { input: r, estimate: { count: 1 }, projectId: project?.id ?? null };
    }
    case 'text_to_video': {
      const r = body as Omit<AiRequest<'text_to_video'>, 'teamId'>;
      assertVoice(app, r.voice, 'fa');
      if (!r.prompt && !r.productUrl) {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'متن یا لینک محصول را وارد کنید.', details: { issues: [{ path: 'prompt', message: 'prompt or productUrl is required', code: 'required' }] } });
      }
      let productUrl: string | undefined;
      if (r.productUrl) {
        try {
          // Private/loopback hosts only with ALLOW_PRIVATE_FETCH (tests); the worker re-checks DNS.
          productUrl = assertCallbackUrl(r.productUrl, { allowHttp: true, allowPrivate: app.env.ALLOW_PRIVATE_FETCH }).toString();
        } catch (err) {
          throw new AppError('VALIDATION_ERROR', {
            messageFa: 'لینک محصول معتبر نیست.',
            details: { issues: [{ path: 'productUrl', message: err instanceof WebhookUrlError ? err.message : 'invalid URL', code: 'invalid_url' }] },
          });
        }
      }
      const project = r.projectId ? await projectFor(app, ctx, r.projectId, true) : null;
      return { input: { ...r, ...(productUrl ? { productUrl } : {}) }, estimate: { seconds: r.targetDurationSec }, projectId: project?.id ?? null };
    }
    case 'long_to_shorts': {
      const r = body as Omit<AiRequest<'long_to_shorts'>, 'teamId'>;
      const asset = await assetFor(app, ctx, r.assetId, ['video']);
      if (seconds(asset) < Math.min(r.targetDurationSec, 20)) {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'این ویدیو برای تبدیل به چند ریلز خیلی کوتاه است.', details: { issues: [{ path: 'assetId', message: 'source video too short', code: 'too_small' }], durationSec: seconds(asset) } });
      }
      return { input: r, estimate: { seconds: seconds(asset) }, projectId: null };
    }
    case 'translate': {
      const r = body as Omit<AiRequest<'translate'>, 'teamId'>;
      if (r.sourceLanguage === r.targetLanguage) {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'زبان مقصد باید با زبان مبدأ متفاوت باشد.', details: { issues: [{ path: 'targetLanguage', message: 'must differ from sourceLanguage', code: 'invalid_value' }] } });
      }
      const project = await projectFor(app, ctx, r.projectId, r.applyToProject);
      const { doc } = await currentState(app.db, project);
      const segments = doc.captions?.segments ?? [];
      if (!segments.length) {
        throw new AppError('CONFLICT', { messageFa: 'این پروژه هنوز زیرنویس ندارد؛ ابتدا زیرنویس خودکار بگیرید.', details: { projectId: project.id } });
      }
      const captionSec = segments.reduce((m, s) => Math.max(m, s.end), 0);
      return { input: r, estimate: { seconds: captionSec }, projectId: project.id };
    }
    case 'dub': {
      const r = body as Omit<AiRequest<'dub'>, 'teamId'>;
      if (r.sourceLanguage === r.targetLanguage) {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'زبان مقصد باید با زبان مبدأ متفاوت باشد.', details: { issues: [{ path: 'targetLanguage', message: 'must differ from sourceLanguage', code: 'invalid_value' }] } });
      }
      assertVoice(app, r.voice, r.targetLanguage);
      const { asset, project } = await mediaSource(app, ctx, r, true);
      return { input: { ...r, assetId: asset.id, ...(project ? { projectId: project.id } : {}) }, estimate: { seconds: seconds(asset) }, projectId: project?.id ?? null };
    }
    case 'image_gen': {
      const r = body as Omit<AiRequest<'image_gen'>, 'teamId'>;
      return { input: r, estimate: { count: r.count }, projectId: null };
    }
    case 'video_gen': {
      const r = body as Omit<AiRequest<'video_gen'>, 'teamId'>;
      if (r.imageAssetId) await assetFor(app, ctx, r.imageAssetId, ['image', 'logo']);
      const project = r.projectId ? await projectFor(app, ctx, r.projectId, true) : null;
      return { input: { ...r, confirmed: false }, estimate: { seconds: r.durationSec }, projectId: project?.id ?? null };
    }
    case 'bg_remove': {
      const r = body as Omit<AiRequest<'bg_remove'>, 'teamId'>;
      await assetFor(app, ctx, r.assetId, ['image', 'logo']);
      return { input: r, estimate: { count: 1 }, projectId: null };
    }
    case 'cover': {
      const r = body as Omit<AiRequest<'cover'>, 'teamId'>;
      const project = r.projectId ? await projectFor(app, ctx, r.projectId, false) : null;
      if (r.assetId) await assetFor(app, ctx, r.assetId, ['video', 'image', 'logo']);
      return { input: r, estimate: { count: 1 }, projectId: project?.id ?? null };
    }
  }
}

export interface OpEstimateView extends OpEstimate {
  available: number;
  sufficient: boolean;
  /** Seconds the estimate was computed from (media length / output length), when time-based. */
  seconds: number | null;
  count: number | null;
  /**
   * Tokens charged for the preview of a confirmation op before the user confirms (video_gen
   * without a start image generates its preview frame like one image_gen); 0 = free preview.
   * `tokens` is the price of the final run, charged on confirm; `sufficient` covers both.
   */
  previewTokens: number;
}

export async function estimatePrepared(app: FastifyInstance, ctx: OwnerContext, prepared: Pick<PreparedOp<AiJobType>, 'type' | 'estimate' | 'input'>): Promise<OpEstimateView> {
  const est = await estimateOp(app.db, tokenOpForJobType(prepared.type), prepared.estimate);
  const previewTokens = await previewCost(app, prepared);
  const wallet = await contextWallet(app, ctx);
  const available = await availableTokens(app.db, wallet.id, app.now());
  return {
    ...est,
    available,
    sufficient: available >= est.tokens + previewTokens,
    seconds: prepared.estimate.seconds ?? null,
    count: prepared.estimate.count ?? null,
    previewTokens,
  };
}

export interface RunOpResult extends CreatedJob {
  estimate: OpEstimateView;
}

/** Open (unconfirmed) video_gen previews one user may have at a time. */
export const MAX_OPEN_VIDEO_PREVIEWS = 3;

/** Tokens of the preview a confirmation op generates before confirmation (0 = none / user's image). */
async function previewCost(app: FastifyInstance, prepared: Pick<PreparedOp<AiJobType>, 'type' | 'input'>): Promise<number> {
  if (prepared.type !== 'video_gen') return 0;
  if ((prepared.input as { imageAssetId?: string | null }).imageAssetId) return 0;
  return (await estimateOp(app.db, 'image_gen', { count: 1 })).tokens;
}

async function assertPreviewSlots(app: FastifyInstance, ctx: OwnerContext): Promise<void> {
  const [row] = await app.db
    .select({ n: count() })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.userId, ctx.userId),
        eq(schema.jobs.type, 'video_gen'),
        inArray(schema.jobs.status, ['queued', 'running', 'awaiting_confirmation']),
        sql`coalesce((${schema.jobs.input} ->> 'confirmed')::boolean, false) = false`,
      ),
    );
  if ((row?.n ?? 0) >= MAX_OPEN_VIDEO_PREVIEWS) {
    throw new AppError('RATE_LIMITED', {
      messageFa: `حداکثر ${fa(MAX_OPEN_VIDEO_PREVIEWS)} پیش‌نمایش تأییدنشدهٔ ویدیو می‌توانید داشته باشید؛ ابتدا یکی را تأیید یا لغو کنید.`,
      details: { limit: MAX_OPEN_VIDEO_PREVIEWS },
    });
  }
}

/**
 * Run an op: estimate, reserve (or, for confirmation ops, only check the balance and start the
 * preview), create the job and enqueue it.
 */
export async function runOp<T extends AiJobType>(app: FastifyInstance, ctx: OwnerContext, prepared: PreparedOp<T>): Promise<RunOpResult> {
  const estimate = await estimatePrepared(app, ctx, prepared);
  const needsConfirm = OP_COSTS[tokenOpForJobType(prepared.type)].requiresConfirmation;
  // A generated preview (video_gen without a start image) is a real image generation: it is
  // charged like image_gen, and the number of open previews per user is capped.
  const previewTokens = estimate.previewTokens;
  if (previewTokens > 0) await assertPreviewSlots(app, ctx);
  const required = estimate.tokens + previewTokens;
  if (estimate.available < required) {
    const short = required - estimate.available;
    throw new AppError('INSUFFICIENT_TOKENS', {
      messageFa: `برای «${estimate.labelFa}» ${fa(required)} توکن لازم است ولی موجودی قابل‌استفادهٔ شما ${fa(Math.max(0, estimate.available))} توکن است. برای ادامه حداقل ${fa(short)} توکن از بخش «کیف پول» بخرید.`,
      details: { required, available: Math.max(0, estimate.available), shortfall: short, op: prepared.type, ...(previewTokens ? { previewTokens } : {}), topUp: { webPath: '/wallet', packagesEndpoint: '/v1/wallet/packages' } },
    });
  }
  const wallet = await contextWallet(app, ctx);
  const { entitlements } = await contextPlan(app, ctx);
  const created = await createAndEnqueueJob(app, {
    type: prepared.type,
    input: prepared.input,
    ctx,
    projectId: prepared.projectId,
    reserveTokens: needsConfirm ? previewTokens : estimate.tokens,
    priority: queuePriority(entitlements),
    wallet,
    rowInputExtra: needsConfirm ? { estimatedTokens: estimate.tokens, ...(previewTokens ? { previewTokens } : {}) } : undefined,
  });
  const event = prepared.type === 'transcribe' ? 'transcribe_requested' : 'ai_job_requested';
  await track(app.db, ctx.userId, event, { op: prepared.type, tokens: estimate.tokens, teamId: ctx.teamId, jobId: created.job.id }, { ts: app.now() }).catch((err: unknown) =>
    app.log.warn({ err }, 'analytics ai_job_requested failed'),
  );
  return { ...created, estimate };
}
