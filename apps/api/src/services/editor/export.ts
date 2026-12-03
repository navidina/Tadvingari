import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  canUsePremiumTemplates,
  checkRenderQuota,
  DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE,
  exportPolicy,
  getConfigNumber,
  getRenderQuota,
  hasPurchased,
  PRICING_KEYS,
  queuePriority,
  type ExportPolicy,
} from '@tadvingari/billing';
import { and, eq, inArray, schema, type DbOrTx } from '@tadvingari/db';
import { AppError, collectAssetIds, isUuid, PLANS, qualitySchema, toPersianDigits, type PlanEntitlements, type PlanId, type ProjectDoc, type Quality, type RenderJobInput } from '@tadvingari/shared';
import { track } from '../../lib/analytics';
import { contextPlan, fa } from './common';
import { availableTokens, contextWallet, createAndEnqueueJob, type CreatedJob } from './jobs';
import { findTemplate } from './templates';
import { assertDocAssets, effectiveDuration, loadVersion, type ProjectRow, type VersionRow } from './projects';

/*
 * Export (server render) of a project version:
 *   entitlement (@tadvingari/billing exportPolicy: 720p free + watermark on Free; 1080p included in
 *   Pro/Business, otherwise `hd_export_tokens_per_minute` tokens per started minute without
 *   watermark — a value ≤ 0 disables paid HD for plans without it) → render-minute quota check →
 *   pin the version → reserve tokens (if any) → `jobs` row + `render` enqueue with plan priority.
 *   Premium library music/SFX in the document needs a plan with premium content (PLAN_REQUIRED).
 * The render seconds are taken from the monthly quota when the job is created (held on the row)
 * and the worker trues them up to the real length, or refunds them on cancel / failure.
 */

export const exportBodySchema = z.object({
  quality: qualitySchema.default('720p'),
  /** Defaults to the project's current version. */
  versionId: z.string().optional(),
  /** Must be true to spend tokens on an HD export the plan does not include (409 CONFIRMATION_REQUIRED otherwise). */
  payWithTokens: z.boolean().default(false),
  teamId: z.string().optional(),
});
export type ExportBody = z.output<typeof exportBodySchema>;

export const exportEstimateQuerySchema = z.object({
  quality: qualitySchema.default('720p'),
  versionId: z.string().optional(),
  teamId: z.string().optional(),
});

export interface ExportQuote {
  quality: Quality;
  watermark: boolean;
  tokens: number;
  /** True when this quality costs tokens on the current plan. */
  requiresTokens: boolean;
  /** False when the plan can't export this quality at all (paid HD disabled). */
  allowed: boolean;
  plan: PlanId;
  durationSec: number;
  available: number;
  quota: { limitSec: number; usedSec: number; remainingSec: number; enough: boolean };
  /** Premium library tracks in the document the plan does not include (export is refused while non-empty). */
  lockedMusic: LockedMusicTrack[];
  /** Premium (or unbought marketplace) templates in the document (export is refused while non-empty). */
  lockedTemplates: LockedTemplate[];
  messageFa: string;
}

export interface LockedTemplate {
  templateId: string;
  nameFa: string;
  reason: 'premium' | 'purchase';
}

export interface LockedMusicTrack {
  id: string;
  assetId: string;
  title: string;
}

/**
 * Premium library tracks (music/SFX) used by the document that the plan does not include
 * (premium tracks come with the plans that have premium templates).
 */
export async function lockedMusicInDoc(db: DbOrTx, doc: ProjectDoc, entitlements: PlanEntitlements): Promise<LockedMusicTrack[]> {
  if (entitlements.premiumTemplates) return [];
  const ids = collectAssetIds(doc).filter(isUuid);
  if (!ids.length) return [];
  const rows = await db
    .select({ id: schema.musicTracks.id, assetId: schema.musicTracks.assetId, title: schema.musicTracks.title, titleFa: schema.musicTracks.titleFa })
    .from(schema.musicTracks)
    .where(and(eq(schema.musicTracks.premium, true), inArray(schema.musicTracks.assetId, ids)));
  return rows.map((r) => ({ id: r.id, assetId: r.assetId!, title: r.titleFa ?? r.title }));
}

/** Template ids a document uses: motion/scene clips and the caption style. */
function docTemplateIds(doc: ProjectDoc): string[] {
  const ids = new Set<string>();
  for (const t of doc.tracks) for (const c of t.clips) if (c.kind === 'motion') ids.add(c.templateId);
  if (doc.captions && doc.captions.enabled !== false && doc.captions.segments.length) ids.add(doc.captions.styleId);
  return [...ids];
}

/**
 * Templates in the document the exporter may not use: premium ones without a premium plan, paid
 * marketplace ones neither bought (by the exporter or the project owner) nor authored by them.
 * The editor only marks these as locked; this is the server-side gate before rendering.
 */
export async function lockedTemplatesInDoc(db: DbOrTx, doc: ProjectDoc, entitlements: PlanEntitlements, userIds: string[]): Promise<LockedTemplate[]> {
  const out: LockedTemplate[] = [];
  for (const id of docTemplateIds(doc)) {
    const entry = await findTemplate(db, id);
    if (!entry) continue;
    const m = entry.marketplace;
    if (m && m.priceTokens > 0 && !userIds.includes(m.authorId)) {
      let bought = false;
      for (const u of userIds) if (!bought && (await hasPurchased(db, m.id, u))) bought = true;
      if (!bought) out.push({ templateId: id, nameFa: entry.def.meta.nameFa, reason: 'purchase' });
      continue;
    }
    if (entry.def.meta.premium && !canUsePremiumTemplates(entitlements)) out.push({ templateId: id, nameFa: entry.def.meta.nameFa, reason: 'premium' });
  }
  return out;
}

function lockedTemplatesError(templates: LockedTemplate[], plan: PlanId): AppError {
  const names = templates.map((t) => `«${t.nameFa}»`).join('، ');
  const purchase = templates.some((t) => t.reason === 'purchase');
  return new AppError('PLAN_REQUIRED', {
    messageFa: purchase
      ? `قالب ${names} از بازارچه است؛ برای گرفتن خروجی ابتدا آن را بخرید یا از پروژه حذف کنید.`
      : `قالب ${names} ویژهٔ پلن‌های حرفه‌ای و کسب‌وکار است؛ برای گرفتن خروجی در پلن ${PLANS[plan].nameFa} آن را از پروژه حذف کنید یا پلن حرفه‌ای بگیرید.`,
    details: { requiredPlan: 'pro', reason: purchase ? 'purchase' : 'premium_template', templates },
  });
}

function lockedMusicError(tracks: LockedMusicTrack[], plan: PlanId): AppError {
  const names = tracks.map((t) => `«${t.title}»`).join('، ');
  const many = tracks.length > 1;
  return new AppError('PLAN_REQUIRED', {
    messageFa: `${many ? 'آهنگ‌های' : 'آهنگ'} ${names} ویژهٔ پلن‌های حرفه‌ای و کسب‌وکار ${many ? 'هستند' : 'است'}؛ برای گرفتن خروجی در پلن ${PLANS[plan].nameFa}، ${many ? 'آن‌ها' : 'آن'} را از پروژه حذف کنید یا پلن حرفه‌ای بگیرید.`,
    details: { requiredPlan: 'pro', reason: 'premium_music', tracks },
  });
}

function hasVisibleContent(doc: ProjectDoc): boolean {
  return doc.tracks.some((t) => !t.hidden && t.kind !== 'audio' && t.clips.length > 0);
}

async function versionFor(app: FastifyInstance, project: ProjectRow, versionId: string | undefined): Promise<VersionRow> {
  const id = versionId ?? project.currentVersionId;
  if (!id) throw new AppError('CONFLICT', { messageFa: 'این پروژه هنوز محتوایی ندارد.' });
  return loadVersion(app.db, project.id, id);
}

async function policyFor(app: FastifyInstance, project: ProjectRow, quality: Quality, durationSec: number) {
  const { plan, entitlements } = await contextPlan(app, { userId: project.userId, teamId: project.teamId });
  const perMinute = await getConfigNumber(app.db, PRICING_KEYS.hdExportTokensPerMinute, DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE);
  const included = exportPolicy(entitlements, quality, durationSec, 1).tokens === 0;
  const policy: ExportPolicy = included ? exportPolicy(entitlements, quality, durationSec) : exportPolicy(entitlements, quality, durationSec, Math.max(perMinute, 0));
  return { plan, entitlements, policy, included, paidAllowed: included || perMinute > 0 };
}

function quoteMessage(q: Omit<ExportQuote, 'messageFa'>): string {
  if (q.lockedMusic.length) return lockedMusicError(q.lockedMusic, q.plan).messageFa;
  if (q.lockedTemplates.length) return lockedTemplatesError(q.lockedTemplates, q.plan).messageFa;
  if (!q.allowed) return `خروجی ${toPersianDigits(q.quality)} در پلن ${PLANS[q.plan].nameFa} در دسترس نیست؛ برای آن پلن حرفه‌ای بگیرید.`;
  if (!q.quota.enough) return 'سهمیهٔ رندر ماهانهٔ شما برای این خروجی کافی نیست.';
  if (q.requiresTokens) return `خروجی ${toPersianDigits(q.quality)} بدون واترمارک ${fa(q.tokens)} توکن هزینه دارد.`;
  return q.watermark ? `خروجی ${toPersianDigits(q.quality)} رایگان و با واترمارک است.` : `خروجی ${toPersianDigits(q.quality)} در پلن شما رایگان است.`;
}

/** Price/quota preview shown before exporting (no side effects besides monthly grants). */
export async function quoteExport(app: FastifyInstance, userId: string, project: ProjectRow, quality: Quality, versionId?: string): Promise<ExportQuote> {
  const version = await versionFor(app, project, versionId);
  const durationSec = effectiveDuration(version.doc);
  const { plan, entitlements, policy, included, paidAllowed } = await policyFor(app, project, quality, durationSec);
  const lockedMusic = await lockedMusicInDoc(app.db, version.doc, entitlements);
  const lockedTemplates = await lockedTemplatesInDoc(app.db, version.doc, entitlements, [userId, project.userId]);
  const quota = await getRenderQuota(app.db, { userId, teamId: project.teamId }, app.now());
  const wallet = await contextWallet(app, { userId: project.userId, teamId: project.teamId });
  const available = await availableTokens(app.db, wallet.id, app.now());
  const base = {
    quality,
    watermark: policy.watermark,
    tokens: policy.tokens,
    requiresTokens: !included,
    allowed: paidAllowed,
    plan,
    durationSec,
    available,
    quota: { limitSec: quota.limitSec, usedSec: quota.usedSec, remainingSec: quota.remainingSec, enough: Math.ceil(durationSec) <= quota.remainingSec },
    lockedMusic,
    lockedTemplates,
  };
  return { ...base, messageFa: quoteMessage(base) };
}

export interface ExportResult extends CreatedJob {
  watermark: boolean;
  quality: Quality;
}

export async function exportProject(app: FastifyInstance, userId: string, project: ProjectRow, body: ExportBody): Promise<ExportResult> {
  const version = await versionFor(app, project, body.versionId);
  const doc = version.doc;
  if (!hasVisibleContent(doc)) throw new AppError('CONFLICT', { messageFa: 'پروژه خالی است؛ ابتدا ویدیو، تصویر یا متنی به تایم‌لاین اضافه کنید.' });
  const durationSec = effectiveDuration(doc);
  const owner = { userId: project.userId, teamId: project.teamId };
  await assertDocAssets(app.db, doc, owner);

  const { entitlements, policy, included, paidAllowed, plan } = await policyFor(app, project, body.quality, durationSec);
  const lockedMusic = await lockedMusicInDoc(app.db, doc, entitlements);
  if (lockedMusic.length) throw lockedMusicError(lockedMusic, plan);
  const lockedTemplates = await lockedTemplatesInDoc(app.db, doc, entitlements, [userId, project.userId]);
  if (lockedTemplates.length) throw lockedTemplatesError(lockedTemplates, plan);
  if (!paidAllowed) {
    throw new AppError('PLAN_REQUIRED', {
      messageFa: `خروجی ${toPersianDigits(body.quality)} در پلن ${PLANS[plan].nameFa} در دسترس نیست؛ برای آن پلن حرفه‌ای بگیرید.`,
      details: { requiredPlan: 'pro', quality: body.quality },
    });
  }
  if (!included && !body.payWithTokens) {
    throw new AppError('CONFIRMATION_REQUIRED', {
      messageFa: `خروجی ${toPersianDigits(body.quality)} در پلن فعلی شما شامل نیست و ${fa(policy.tokens)} توکن هزینه دارد. برای ادامه پرداخت با توکن را تأیید کنید یا پلن حرفه‌ای بگیرید.`,
      details: { quality: body.quality, tokens: policy.tokens, watermark: false, confirmWith: { payWithTokens: true } },
    });
  }
  // Render minutes are counted per requesting user (limit = plan of the project's workspace).
  // Early check for a clear error; the seconds are taken atomically with the job below.
  await checkRenderQuota(app.db, { userId, teamId: project.teamId, seconds: durationSec, now: app.now() });

  // Exported versions are kept in history (never coalesced away by later autosaves).
  if (version.autosave) {
    await app.db
      .update(schema.projectVersions)
      .set({ autosave: false, label: version.label ?? `خروجی ${toPersianDigits(body.quality)}` })
      .where(eq(schema.projectVersions.id, version.id));
  }

  const wallet = await contextWallet(app, owner);
  const input: RenderJobInput = { projectId: project.id, versionId: version.id, quality: policy.quality, watermark: policy.watermark };
  const created = await createAndEnqueueJob(app, {
    type: 'render',
    input,
    ctx: { userId, teamId: project.teamId },
    projectId: project.id,
    reserveTokens: policy.tokens,
    priority: queuePriority(entitlements),
    wallet,
    rowInputExtra: { durationSec, aspect: doc.aspect },
    // Taken atomically (two concurrent exports cannot both pass the check above).
    renderQuota: { userId, teamId: project.teamId, seconds: durationSec },
  });
  await track(app.db, userId, 'export_started', { quality: policy.quality, watermark: policy.watermark, durationSec, tokens: policy.tokens, teamId: project.teamId, projectId: project.id }, { ts: app.now() }).catch(
    (err: unknown) => app.log.warn({ err }, 'analytics export_started failed'),
  );
  return { ...created, watermark: policy.watermark, quality: policy.quality };
}
