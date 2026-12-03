import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  checkRenderQuota,
  DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE,
  exportPolicy,
  getConfigNumber,
  getRenderQuota,
  PRICING_KEYS,
  queuePriority,
  type ExportPolicy,
} from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { AppError, PLANS, qualitySchema, toPersianDigits, type PlanId, type ProjectDoc, type Quality, type RenderJobInput } from '@tadvingari/shared';
import { track } from '../../lib/analytics';
import { contextPlan, fa } from './common';
import { availableTokens, contextWallet, createAndEnqueueJob, type CreatedJob } from './jobs';
import { assertDocAssets, effectiveDuration, loadVersion, type ProjectRow, type VersionRow } from './projects';

/*
 * Export (server render) of a project version:
 *   entitlement (@tadvingari/billing exportPolicy: 720p free + watermark on Free; 1080p included in
 *   Pro/Business, otherwise `hd_export_tokens_per_minute` tokens per started minute without
 *   watermark — a value ≤ 0 disables paid HD for plans without it) → render-minute quota check →
 *   pin the version → reserve tokens (if any) → `jobs` row + `render` enqueue with plan priority.
 * Render minutes are recorded by the worker after a successful render.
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
  messageFa: string;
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
  if (!q.allowed) return `خروجی ${toPersianDigits(q.quality)} در پلن ${PLANS[q.plan].nameFa} در دسترس نیست؛ برای آن پلن حرفه‌ای بگیرید.`;
  if (!q.quota.enough) return 'سهمیهٔ رندر ماهانهٔ شما برای این خروجی کافی نیست.';
  if (q.requiresTokens) return `خروجی ${toPersianDigits(q.quality)} بدون واترمارک ${fa(q.tokens)} توکن هزینه دارد.`;
  return q.watermark ? `خروجی ${toPersianDigits(q.quality)} رایگان و با واترمارک است.` : `خروجی ${toPersianDigits(q.quality)} در پلن شما رایگان است.`;
}

/** Price/quota preview shown before exporting (no side effects besides monthly grants). */
export async function quoteExport(app: FastifyInstance, userId: string, project: ProjectRow, quality: Quality, versionId?: string): Promise<ExportQuote> {
  const version = await versionFor(app, project, versionId);
  const durationSec = effectiveDuration(version.doc);
  const { plan, policy, included, paidAllowed } = await policyFor(app, project, quality, durationSec);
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
  });
  await track(app.db, userId, 'export_started', { quality: policy.quality, watermark: policy.watermark, durationSec, tokens: policy.tokens, teamId: project.teamId, projectId: project.id }, { ts: app.now() }).catch(
    (err: unknown) => app.log.warn({ err }, 'analytics export_started failed'),
  );
  return { ...created, watermark: policy.watermark, quality: policy.quality };
}
