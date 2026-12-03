import type { FastifyInstance } from 'fastify';
import { assertTemplateAccess, canUsePremiumTemplates, hasPurchased } from '@tadvingari/billing';
import { and, eq, inArray, schema, type DbOrTx } from '@tadvingari/db';
import {
  AppError,
  defaultParams,
  PLANS,
  templateMetaSchema,
  type MotionParamValue,
  type ParamDef,
  type PlanEntitlements,
  type TemplateMeta,
} from '@tadvingari/shared';
import { ALL_TEMPLATES, type TemplateDef } from '@tadvingari/templates';

/*
 * Template catalog for the API: built-in templates (@tadvingari/templates) merged with approved
 * marketplace templates (table `marketplace_templates`). Premium templates are visible to everyone
 * but marked `locked` for plans without premium access; paid marketplace templates are locked
 * until purchased.
 */

export type MarketplaceRow = typeof schema.marketplaceTemplates.$inferSelect;

export interface CatalogEntry {
  def: TemplateDef;
  source: 'builtin' | 'marketplace';
  marketplace?: { id: string; authorId: string; priceTokens: number; salesCount: number; previewAssetId: string | null };
}

/** Marketplace templates are packaged HTML; their fragment is the reviewed `source_html`. */
function marketplaceDef(row: MarketplaceRow): TemplateDef | null {
  const parsed = templateMetaSchema.safeParse({ ...row.meta, id: row.templateId });
  if (!parsed.success) return null;
  const html = row.sourceHtml ?? '';
  return {
    meta: parsed.data,
    render: (ctx) => ({ html: html.replaceAll('{{instanceId}}', ctx.instanceId), css: '', script: '', fonts: ['Vazirmatn'] }),
  };
}

export async function marketplaceEntries(db: DbOrTx, ids?: string[]): Promise<CatalogEntry[]> {
  const rows = await db
    .select()
    .from(schema.marketplaceTemplates)
    .where(and(eq(schema.marketplaceTemplates.status, 'approved'), ids ? inArray(schema.marketplaceTemplates.templateId, ids) : undefined));
  const out: CatalogEntry[] = [];
  const builtin = new Set(ALL_TEMPLATES.map((d) => d.meta.id));
  for (const row of rows) {
    if (builtin.has(row.templateId)) continue;
    const def = marketplaceDef(row);
    if (!def) continue;
    out.push({
      def,
      source: 'marketplace',
      marketplace: { id: row.id, authorId: row.authorId, priceTokens: row.priceTokens, salesCount: row.salesCount, previewAssetId: row.previewAssetId },
    });
  }
  return out;
}

/** Every template available to the catalog (built-ins first). */
export async function catalogEntries(db: DbOrTx): Promise<CatalogEntry[]> {
  return [...ALL_TEMPLATES.map((def): CatalogEntry => ({ def, source: 'builtin' })), ...(await marketplaceEntries(db))];
}

export async function findTemplate(db: DbOrTx, id: string): Promise<CatalogEntry | null> {
  const builtin = ALL_TEMPLATES.find((d) => d.meta.id === id);
  if (builtin) return { def: builtin, source: 'builtin' };
  if (!/^[a-z0-9][a-z0-9._-]{0,120}$/.test(id)) return null;
  const [entry] = await marketplaceEntries(db, [id]);
  return entry ?? null;
}

export interface Viewer {
  userId: string | null;
  entitlements: PlanEntitlements;
  /** Marketplace template row ids the viewer has bought. */
  purchased: Set<string>;
}

export async function viewerFor(db: DbOrTx, userId: string | null, entitlements: PlanEntitlements | null): Promise<Viewer> {
  const purchased = new Set<string>();
  if (userId) {
    const rows = await db
      .select({ id: schema.templatePurchases.marketplaceTemplateId })
      .from(schema.templatePurchases)
      .where(eq(schema.templatePurchases.buyerId, userId));
    for (const r of rows) purchased.add(r.id);
  }
  return { userId, entitlements: entitlements ?? PLANS.free.entitlements, purchased };
}

export interface TemplateLock {
  locked: boolean;
  reason: 'premium' | 'purchase' | null;
  messageFa: string | null;
}

export function lockOf(entry: CatalogEntry, viewer: Viewer): TemplateLock {
  if (entry.marketplace && entry.marketplace.priceTokens > 0 && entry.marketplace.authorId !== viewer.userId && !viewer.purchased.has(entry.marketplace.id)) {
    return { locked: true, reason: 'purchase', messageFa: 'این قالب از بازارچه است؛ برای استفاده ابتدا آن را بخرید.' };
  }
  if (entry.def.meta.premium && !canUsePremiumTemplates(viewer.entitlements)) {
    return { locked: true, reason: 'premium', messageFa: 'این قالب ویژه است و در پلن حرفه‌ای در دسترس است.' };
  }
  return { locked: false, reason: null, messageFa: null };
}

export interface TemplateSummaryView {
  id: string;
  kind: TemplateMeta['kind'];
  category: TemplateMeta['category'];
  occasion: TemplateMeta['occasion'] | null;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  premium: boolean;
  aspects: TemplateMeta['aspects'];
  defaultDurationSec: number;
  previewUrl: string | null;
  source: CatalogEntry['source'];
  priceTokens: number;
  marketplaceId: string | null;
  lock: TemplateLock;
}

export function summaryView(entry: CatalogEntry, viewer: Viewer): TemplateSummaryView {
  const m = entry.def.meta;
  return {
    id: m.id,
    kind: m.kind,
    category: m.category,
    occasion: m.occasion ?? null,
    nameFa: m.nameFa,
    descriptionFa: m.descriptionFa,
    tags: m.tags,
    premium: m.premium,
    aspects: m.aspects,
    defaultDurationSec: m.defaultDuration,
    previewUrl: m.previewUrl ?? null,
    source: entry.source,
    priceTokens: entry.marketplace?.priceTokens ?? 0,
    marketplaceId: entry.marketplace?.id ?? null,
    lock: lockOf(entry, viewer),
  };
}

/** JSON Schema (draft 2020-12) of a template's params, for generic form builders and API clients. */
export function paramsJsonSchema(params: readonly ParamDef[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const p of params) {
    const base = { title: p.labelFa, ...(p.helpFa ? { description: p.helpFa } : {}), default: p.default };
    switch (p.type) {
      case 'text':
      case 'textarea':
        properties[p.key] = { ...base, type: 'string', ...(p.maxLength ? { maxLength: p.maxLength } : {}) };
        break;
      case 'number':
        properties[p.key] = { ...base, type: 'number', ...(p.min !== undefined ? { minimum: p.min } : {}), ...(p.max !== undefined ? { maximum: p.max } : {}), ...(p.step ? { multipleOf: p.step } : {}) };
        break;
      case 'color':
        properties[p.key] = { ...base, type: 'string', format: 'color' };
        break;
      case 'boolean':
        properties[p.key] = { ...base, type: 'boolean' };
        break;
      case 'select':
        properties[p.key] = { ...base, type: 'string', enum: p.options.map((o) => o.value), 'x-labels-fa': Object.fromEntries(p.options.map((o) => [o.value, o.labelFa])) };
        break;
      case 'font':
        properties[p.key] = { ...base, type: 'string', format: 'font-family' };
        break;
      case 'image':
        properties[p.key] = { ...base, type: 'string', format: 'asset-id' };
        break;
    }
    if (p.required) required.push(p.key);
  }
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) };
}

export interface TemplateDetailView extends TemplateSummaryView {
  params: ParamDef[];
  defaults: Record<string, MotionParamValue>;
  paramsSchema: Record<string, unknown>;
}

export function detailView(entry: CatalogEntry, viewer: Viewer): TemplateDetailView {
  return {
    ...summaryView(entry, viewer),
    params: entry.def.meta.params,
    defaults: defaultParams(entry.def.meta),
    paramsSchema: paramsJsonSchema(entry.def.meta.params),
  };
}

/**
 * Throws unless the user may use the template in a project: premium needs a premium plan
 * (PLAN_REQUIRED), paid marketplace templates must be bought first (or be the user's own).
 */
export async function assertTemplateUsable(app: FastifyInstance, userId: string, entitlements: PlanEntitlements, entry: CatalogEntry): Promise<void> {
  if (entry.marketplace && entry.marketplace.priceTokens > 0 && entry.marketplace.authorId !== userId) {
    if (!(await hasPurchased(app.db, entry.marketplace.id, userId))) {
      throw new AppError('PLAN_REQUIRED', {
        messageFa: 'این قالب از بازارچه است؛ برای استفاده ابتدا آن را بخرید.',
        details: { reason: 'purchase', marketplaceTemplateId: entry.marketplace.id, priceTokens: entry.marketplace.priceTokens },
      });
    }
    return;
  }
  assertTemplateAccess(entitlements, entry.def.meta);
}
