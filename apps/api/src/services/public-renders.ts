import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  assertTemplateAccess,
  holdRenderQuota,
  RENDER_QUOTA_INPUT_KEY,
  refundRenderHold,
  settleRenderQuota,
  getEffectivePlan,
  getExportPolicy,
  getOrCreateWallet,
  queuePriority,
  release,
  reserve,
} from '@tadvingari/billing';
import { and, desc, eq, inArray, isNull, lt, schema } from '@tadvingari/db';
import { JOB_ATTEMPTS } from '@tadvingari/queue';
import {
  AppError,
  aspectSchema,
  errorBody,
  qualitySchema,
  type MotionParamValue,
  type ParamDef,
  type RenderJobInput,
} from '@tadvingari/shared';
import { createQuickVideoDoc, getTemplate, type TemplateDef } from '@tadvingari/templates';
import { sha256 } from '../lib/crypto';
import { assertCallbackUrl, WebhookUrlError } from '../lib/webhooks';
import type { AuthApiKey } from '../types';
import { writeAudit } from './audit';
import { track } from '../lib/analytics';

/*
 * Business render API: a render request names a template + params; we create a team project
 * (a "quick video" doc: one motion clip of the template), then enqueue a `render` job exactly like
 * the editor's export (same quota/watermark/priority policy of the team's plan). Status is polled
 * with GET or pushed to `callbackUrl` by the worker (signed webhook, see src/lib/webhooks.ts).
 */

export const PUBLIC_TEMPLATE_KINDS = ['motion', 'scene'] as const;

export const publicRenderBodySchema = z.object({
  templateId: z.string().trim().min(1).max(120),
  params: z.record(z.string().max(64), z.union([z.string().max(2000), z.number(), z.boolean()])).default({}),
  aspect: aspectSchema.optional(),
  quality: qualitySchema.default('1080p'),
  /** Seconds; defaults to the template duration (1..60). */
  durationSec: z.number().min(1).max(60).optional(),
  callbackUrl: z.string().max(2000).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  /** Free-form reference echoed back (e.g. your order id). */
  externalId: z.string().trim().max(120).optional(),
});
export type PublicRenderBody = z.infer<typeof publicRenderBodySchema>;

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/;

export interface ParamIssue {
  path: string;
  message: string;
  code: string;
}

/** Validate API params against a template's param definitions. Unknown keys are rejected. */
export function validateTemplateParams(defs: readonly ParamDef[], params: Record<string, MotionParamValue>): { issues: ParamIssue[]; imageAssetIds: string[] } {
  const issues: ParamIssue[] = [];
  const imageAssetIds: string[] = [];
  const byKey = new Map(defs.map((d) => [d.key, d]));
  for (const [key, value] of Object.entries(params)) {
    const def = byKey.get(key);
    const path = `params.${key}`;
    if (!def) {
      issues.push({ path, message: 'unknown parameter', code: 'unrecognized_key' });
      continue;
    }
    switch (def.type) {
      case 'text':
      case 'textarea':
        if (typeof value !== 'string') issues.push({ path, message: 'expected string', code: 'invalid_type' });
        else if (def.maxLength && value.length > def.maxLength) issues.push({ path, message: `max ${def.maxLength} characters`, code: 'too_big' });
        break;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) issues.push({ path, message: 'expected number', code: 'invalid_type' });
        else if ((def.min !== undefined && value < def.min) || (def.max !== undefined && value > def.max)) issues.push({ path, message: `must be between ${def.min ?? '-∞'} and ${def.max ?? '∞'}`, code: 'out_of_range' });
        break;
      case 'boolean':
        if (typeof value !== 'boolean') issues.push({ path, message: 'expected boolean', code: 'invalid_type' });
        break;
      case 'color':
        if (typeof value !== 'string' || !COLOR_RE.test(value.trim())) issues.push({ path, message: 'expected a CSS color', code: 'invalid_format' });
        break;
      case 'select':
        if (typeof value !== 'string' || !def.options.some((o) => o.value === value)) issues.push({ path, message: `expected one of ${def.options.map((o) => o.value).join(', ')}`, code: 'invalid_value' });
        break;
      case 'font':
        if (typeof value !== 'string' || value.length > 80) issues.push({ path, message: 'expected a font family', code: 'invalid_type' });
        break;
      case 'image':
        if (typeof value !== 'string') issues.push({ path, message: 'expected an asset id', code: 'invalid_type' });
        else if (value !== '') imageAssetIds.push(value);
        break;
    }
  }
  for (const def of defs) {
    if (def.required && (params[def.key] === undefined || params[def.key] === '') && (def.default === '' || def.default === undefined)) {
      issues.push({ path: `params.${def.key}`, message: 'required', code: 'required' });
    }
  }
  return { issues, imageAssetIds };
}

export function publicTemplateDto(def: TemplateDef) {
  const m = def.meta;
  return {
    id: m.id,
    kind: m.kind,
    category: m.category,
    occasion: m.occasion ?? null,
    nameFa: m.nameFa,
    descriptionFa: m.descriptionFa,
    premium: m.premium,
    aspects: m.aspects,
    defaultDurationSec: m.defaultDuration,
    params: m.params,
  };
}

export type JobRow = typeof schema.jobs.$inferSelect;

export interface PublicRenderDto {
  id: string;
  status: JobRow['status'];
  progress: number;
  projectId: string | null;
  templateId: string | null;
  externalId: string | null;
  quality: string | null;
  watermark: boolean | null;
  durationSec: number | null;
  tokensReserved: number;
  tokensCharged: number;
  output: { downloadUrl: string; expiresAt: string; durationSec: number; width: number; height: number; quality: string } | null;
  error: { code: string; message: string; messageFa: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export async function publicRenderDto(app: FastifyInstance, job: JobRow): Promise<PublicRenderDto> {
  const input = job.input as Record<string, unknown>;
  let output: PublicRenderDto['output'] = null;
  if (job.status === 'succeeded' && job.output && typeof job.output.assetId === 'string') {
    const [asset] = await app.db
      .select({ key: schema.assets.storageKey })
      .from(schema.assets)
      .where(and(eq(schema.assets.id, job.output.assetId), isNull(schema.assets.deletedAt)));
    if (asset) {
      const ttl = app.env.SIGNED_URL_TTL_SEC;
      output = {
        downloadUrl: await app.storage.getSignedDownloadUrl(asset.key, { expiresInSec: ttl, filename: `tadvingari-${job.id}.mp4` }),
        expiresAt: new Date(app.now().getTime() + ttl * 1000).toISOString(),
        durationSec: Number(job.output.durationSec ?? 0),
        width: Number(job.output.width ?? 0),
        height: Number(job.output.height ?? 0),
        quality: String(job.output.quality ?? input.quality ?? ''),
      };
    }
  }
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    projectId: job.projectId,
    templateId: typeof input.templateId === 'string' ? input.templateId : null,
    externalId: typeof input.externalId === 'string' ? input.externalId : null,
    quality: typeof input.quality === 'string' ? input.quality : null,
    watermark: typeof input.watermark === 'boolean' ? input.watermark : null,
    durationSec: typeof input.durationSec === 'number' ? input.durationSec : null,
    tokensReserved: job.tokensReserved,
    tokensCharged: job.tokensCharged,
    output,
    error: job.error ? { code: job.error.code, message: job.error.message, messageFa: job.error.messageFa } : null,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

/** The user a key acts as (its creator, else the team owner) — used for render quota and project ownership. */
async function keyActor(app: FastifyInstance, apiKey: AuthApiKey): Promise<string> {
  const [row] = await app.db
    .select({ createdById: schema.apiKeys.createdById, ownerId: schema.teams.ownerId, deletedAt: schema.teams.deletedAt })
    .from(schema.apiKeys)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.apiKeys.teamId))
    .where(eq(schema.apiKeys.id, apiKey.id));
  if (!row || row.deletedAt) throw new AppError('API_KEY_INVALID');
  if (row.createdById) {
    const [m] = await app.db
      .select({ userId: schema.teamMembers.userId })
      .from(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, apiKey.teamId), eq(schema.teamMembers.userId, row.createdById)));
    if (m) return row.createdById;
  }
  return row.ownerId;
}

function idempotencyRedisKey(app: FastifyInstance, apiKeyId: string, key: string): string {
  return `${app.deps.queuePrefix ?? 'tadv'}:idem:public-render:${apiKeyId}:${sha256(key)}`;
}

export interface CreatePublicRenderResult {
  job: JobRow;
  /** True when an earlier request with the same Idempotency-Key already created this render. */
  replayed: boolean;
}

export async function createPublicRender(
  app: FastifyInstance,
  input: { apiKey: AuthApiKey; body: PublicRenderBody; idempotencyKey?: string; ip?: string },
): Promise<CreatePublicRenderResult> {
  const { apiKey, body } = input;
  const now = app.now();
  const isProd = app.env.NODE_ENV === 'production';

  let idemKey: string | null = null;
  if (input.idempotencyKey) {
    idemKey = idempotencyRedisKey(app, apiKey.id, input.idempotencyKey);
    const claimed = await app.redis.set(idemKey, 'pending', 'EX', 24 * 3600, 'NX');
    if (claimed !== 'OK') {
      const existing = await app.redis.get(idemKey);
      if (existing && existing !== 'pending') {
        const [job] = await app.db.select().from(schema.jobs).where(and(eq(schema.jobs.id, existing), eq(schema.jobs.teamId, apiKey.teamId)));
        if (job) return { job, replayed: true };
      }
      throw new AppError('CONFLICT', { messageFa: 'درخواستی با همین کلید یکتا در حال پردازش است.', details: { idempotencyKey: input.idempotencyKey } });
    }
  }

  try {
    const job = await createRenderJob(app, apiKey, body, now, isProd);
    if (idemKey) await app.redis.set(idemKey, job.id, 'EX', 24 * 3600);
    await writeAudit(app.db, { actorType: 'api_key', actorId: apiKey.id, action: 'public.render_created', targetType: 'job', targetId: job.id, meta: { teamId: apiKey.teamId, templateId: body.templateId }, ip: input.ip ?? null });
    return { job, replayed: false };
  } catch (err) {
    if (idemKey) await app.redis.del(idemKey).catch(() => undefined);
    throw err;
  }
}

async function createRenderJob(app: FastifyInstance, apiKey: AuthApiKey, body: PublicRenderBody, now: Date, isProd: boolean): Promise<JobRow> {
  const def = getTemplate(body.templateId);
  if (!def || !(PUBLIC_TEMPLATE_KINDS as readonly string[]).includes(def.meta.kind)) {
    throw new AppError('NOT_FOUND', { messageFa: 'قالب موردنظر پیدا نشد.', details: { templateId: body.templateId } });
  }
  if (body.aspect && !def.meta.aspects.includes(body.aspect)) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'این قالب از این نسبت تصویر پشتیبانی نمی‌کند.', details: { issues: [{ path: 'aspect', message: `supported: ${def.meta.aspects.join(', ')}`, code: 'invalid_value' }] } });
  }
  let webhookUrl: string | undefined;
  if (body.callbackUrl) {
    try {
      webhookUrl = assertCallbackUrl(body.callbackUrl, { allowHttp: !isProd, allowPrivate: app.env.ALLOW_PRIVATE_FETCH }).toString();
    } catch (err) {
      const reason = err instanceof WebhookUrlError ? err.message : 'invalid URL';
      throw new AppError('VALIDATION_ERROR', { messageFa: 'آدرس callbackUrl معتبر نیست (فقط https عمومی).', details: { issues: [{ path: 'callbackUrl', message: reason, code: 'invalid_url' }] } });
    }
  }
  const { issues, imageAssetIds } = validateTemplateParams(def.meta.params, body.params);
  if (imageAssetIds.length) {
    const owned = await app.db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(inArray(schema.assets.id, imageAssetIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id))), eq(schema.assets.teamId, apiKey.teamId), eq(schema.assets.kind, 'image'), isNull(schema.assets.deletedAt)));
    const ok = new Set(owned.map((a) => a.id));
    for (const [k, v] of Object.entries(body.params)) {
      if (typeof v === 'string' && imageAssetIds.includes(v) && !ok.has(v)) issues.push({ path: `params.${k}`, message: 'image asset not found in this team', code: 'invalid_asset' });
    }
  }
  if (issues.length) throw new AppError('VALIDATION_ERROR', { details: { issues } });

  const userId = await keyActor(app, apiKey);
  const eff = await getEffectivePlan(app.db, { userId, teamId: apiKey.teamId }, now);
  if (!eff.entitlements.apiAccess) {
    throw new AppError('PLAN_REQUIRED', { messageFa: 'API رندر فقط در پلن کسب‌وکار فعال است.', details: { requiredPlan: 'business' } });
  }
  assertTemplateAccess(eff.entitlements, def.meta);

  const doc = createQuickVideoDoc(def.meta.id, { aspect: body.aspect, params: body.params, duration: body.durationSec });
  const duration = doc.duration;
  const policy = await getExportPolicy(app.db, eff.entitlements, body.quality, duration);
  // Taken atomically now (concurrent requests cannot all pass a check-then-act); held on the job
  // row and trued up / refunded by the worker.
  const hold = await holdRenderQuota(app.db, { userId, teamId: apiKey.teamId, seconds: duration, now });
  const jobId = randomUUID();
  const priority = queuePriority(eff.entitlements);
  let job: typeof schema.jobs.$inferSelect;
  let renderInput: RenderJobInput;
  let reservationId: string | null = null;
  let walletId: string;
  try {
    const wallet = await getOrCreateWallet(app.db, { type: 'team', teamId: apiKey.teamId });
    walletId = wallet.id;

    const { project, version } = await app.db.transaction(async (tx) => {
      const [project] = await tx
        .insert(schema.projects)
        .values({
          ownerType: 'team',
          userId,
          teamId: apiKey.teamId,
          title: body.title ?? `${def.meta.nameFa} (API)`,
          aspect: doc.aspect,
          durationSec: duration,
          createdAt: now,
        })
        .returning();
      const [version] = await tx
        .insert(schema.projectVersions)
        .values({ projectId: project!.id, doc, label: 'API', autosave: false, createdById: userId, createdAt: now })
        .returning();
      await tx.update(schema.projects).set({ currentVersionId: version!.id }).where(eq(schema.projects.id, project!.id));
      return { project: project!, version: version! };
    });

    renderInput = {
      projectId: project.id,
      versionId: version.id,
      quality: policy.quality,
      watermark: policy.watermark,
      ...(webhookUrl ? { webhookUrl } : {}),
    };

    if (policy.tokens > 0) {
      const r = await reserve(app.db, { walletId: wallet.id, amount: policy.tokens, op: 'render', jobId, userId, now });
      reservationId = r.id;
    }

    const [row] = await app.db
      .insert(schema.jobs)
      .values({
        id: jobId,
        type: 'render',
        status: 'queued',
        queue: 'render',
        priority: priority === 'high' ? 1 : 10,
        userId,
        teamId: apiKey.teamId,
        projectId: project.id,
        walletId: wallet.id,
        apiKeyId: apiKey.id,
        input: { ...renderInput, templateId: def.meta.id, durationSec: duration, ...(body.externalId ? { externalId: body.externalId } : {}), [RENDER_QUOTA_INPUT_KEY]: hold },
        reservationId,
        tokensReserved: policy.tokens,
        createdAt: now,
      })
      .returning();
    job = row!;
  } catch (err) {
    if (reservationId) await release(app.db, reservationId, 'job_insert_failed').catch(() => undefined);
    await refundRenderHold(app.db, hold).catch(() => undefined);
    throw err;
  }

  try {
    await app.enqueue(
      {
        jobId,
        type: 'render',
        input: renderInput,
        userId,
        teamId: apiKey.teamId,
        projectId: renderInput.projectId,
        walletId,
        reservationId,
        apiKeyId: apiKey.id,
        requestedAt: now.toISOString(),
      },
      { priority, attempts: JOB_ATTEMPTS.render },
    );
  } catch (err) {
    app.log.error({ err, jobId }, 'enqueue of public render failed');
    if (reservationId) await release(app.db, reservationId, 'enqueue_failed').catch(() => undefined);
    await settleRenderQuota(app.db, jobId, null).catch(() => undefined);
    await app.db
      .update(schema.jobs)
      .set({ status: 'failed', error: errorBody('SERVICE_UNAVAILABLE'), finishedAt: app.now() })
      .where(eq(schema.jobs.id, jobId));
    throw new AppError('SERVICE_UNAVAILABLE', { messageFa: 'صف رندر در دسترس نیست؛ کمی بعد دوباره تلاش کنید.' });
  }
  await track(app.db, userId, 'api_render', { teamId: apiKey.teamId, templateId: def.meta.id, quality: policy.quality, apiKeyId: apiKey.id }, { ts: now });
  return job!;
}

export async function getPublicRenderJob(app: FastifyInstance, apiKey: AuthApiKey, id: string): Promise<JobRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError('NOT_FOUND', { messageFa: 'رندر پیدا نشد.' });
  const [job] = await app.db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.id, id), eq(schema.jobs.teamId, apiKey.teamId), eq(schema.jobs.type, 'render')));
  if (!job) throw new AppError('NOT_FOUND', { messageFa: 'رندر پیدا نشد.' });
  return job;
}

export async function listPublicRenders(app: FastifyInstance, apiKey: AuthApiKey, opts: { limit: number; before?: Date }): Promise<JobRow[]> {
  return app.db
    .select()
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.teamId, apiKey.teamId),
        eq(schema.jobs.type, 'render'),
        opts.before ? lt(schema.jobs.createdAt, opts.before) : undefined,
      ),
    )
    .orderBy(desc(schema.jobs.createdAt))
    .limit(opts.limit);
}
