import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AppError,
  aspectSchema,
  OCCASION_LABELS_FA,
  OCCASIONS,
  TEMPLATE_CATEGORIES,
  TEMPLATE_KINDS,
  type PlanEntitlements,
} from '@tadvingari/shared';
import {
  activeOccasions,
  catalogCategories,
  COLLECTIONS,
  createQuickVideoDoc,
  featuredCatalog,
  searchTemplateHits,
  type CollectionKey,
} from '@tadvingari/templates';
import { resolveOwnerContext } from '../../lib/context';
import { validate } from '../../lib/validate';
import { contextPlan } from '../../services/editor/common';
import { catalogEntries, detailView, findTemplate, summaryView, viewerFor, type CatalogEntry, type Viewer } from '../../services/editor/templates';

/**
 * Route area `templates` — template catalog: built-in caption/motion/scene templates merged with
 * approved marketplace templates. Public (anonymous = Free plan view); with a Bearer token each
 * template carries a `lock` for the viewer's plan/purchases.
 *
 *   GET /v1/templates                 search + filters (kind, category, occasion, aspect, premium, collection, tag, source, q)
 *   GET /v1/templates/featured        seasonal/occasion shelves for a date (Jalali calendar aware)
 *   GET /v1/templates/categories      categories with counts, occasions (active ones flagged), collections
 *   GET /v1/templates/:id             detail with param definitions, defaults and a JSON schema
 *   GET /v1/templates/:id/doc         ready-to-preview ProjectDoc for a motion/scene template
 */

const boolString = z.enum(['true', 'false']).transform((v) => v === 'true');
const collectionKeys = Object.keys(COLLECTIONS) as [CollectionKey, ...CollectionKey[]];

const listQuerySchema = z.object({
  q: z.string().max(100).optional(),
  kind: z.enum(TEMPLATE_KINDS).optional(),
  category: z.enum(TEMPLATE_CATEGORIES).optional(),
  occasion: z.enum(OCCASIONS).optional(),
  aspect: aspectSchema.optional(),
  premium: boolString.optional(),
  collection: z.enum(collectionKeys).optional(),
  tag: z.union([z.string().max(40), z.array(z.string().max(40)).max(10)]).optional(),
  source: z.enum(['builtin', 'marketplace']).optional(),
  /** Hide templates the viewer cannot use. */
  usableOnly: boolString.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  teamId: z.string().optional(),
});

const featuredQuerySchema = z.object({
  date: z.iso.date().optional(),
  kind: z.enum(TEMPLATE_KINDS).optional(),
  aspect: aspectSchema.optional(),
  perSection: z.coerce.number().int().min(1).max(24).default(8),
  teamId: z.string().optional(),
});

const docQuerySchema = z.object({ aspect: aspectSchema.optional(), durationSec: z.coerce.number().min(1).max(60).optional() });

const templatesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'templates' }));

  /** Viewer of a public route: plan of the signed-in user's workspace, Free when anonymous. */
  async function viewer(req: FastifyRequest): Promise<Viewer> {
    const user = req.user;
    if (!user) return viewerFor(app.db, null, null);
    let entitlements: PlanEntitlements | null = null;
    try {
      const q = req.query as { teamId?: unknown } | undefined;
      const header = req.headers['x-team-id'];
      const teamId = (Array.isArray(header) ? header[0] : header) ?? (typeof q?.teamId === 'string' ? q.teamId : null);
      if (teamId) {
        const ctx = await resolveOwnerContext(req, { teamId });
        entitlements = (await contextPlan(app, ctx)).entitlements;
      } else entitlements = (await contextPlan(app, { userId: user.id, teamId: null })).entitlements;
    } catch {
      entitlements = (await contextPlan(app, { userId: user.id, teamId: null })).entitlements;
    }
    return viewerFor(app.db, user.id, entitlements);
  }

  app.get('/', { preHandler: app.optionalUser }, async (req) => {
    const { query } = validate(req, { query: listQuerySchema });
    const v = await viewer(req);
    let pool: CatalogEntry[] = await catalogEntries(app.db);
    if (query.source) pool = pool.filter((e) => e.source === query.source);
    const byDef = new Map(pool.map((e) => [e.def, e]));
    const tags = query.tag === undefined ? undefined : Array.isArray(query.tag) ? query.tag : [query.tag];
    const hits = searchTemplateHits(
      query.q ?? '',
      { kind: query.kind, category: query.category, occasion: query.occasion, aspect: query.aspect, premium: query.premium, collection: query.collection, tags },
      { templates: pool.map((e) => e.def) },
    );
    let views = hits.map((h) => ({ ...summaryView(byDef.get(h.def)!, v), score: h.score }));
    if (query.usableOnly) views = views.filter((x) => !x.lock.locked);
    return {
      items: views.slice(query.offset, query.offset + query.limit),
      total: views.length,
      nextOffset: query.offset + query.limit < views.length ? query.offset + query.limit : null,
    };
  });

  app.get('/featured', { preHandler: app.optionalUser }, async (req) => {
    const { query } = validate(req, { query: featuredQuerySchema });
    const v = await viewer(req);
    const pool = await catalogEntries(app.db);
    const byDef = new Map(pool.map((e) => [e.def, e]));
    const date = query.date ? new Date(`${query.date}T12:00:00+03:30`) : app.now();
    const cat = featuredCatalog(date, { templates: pool.map((e) => e.def), kind: query.kind, aspect: query.aspect, perSection: query.perSection });
    return {
      jalali: cat.jalali,
      monthNameFa: cat.monthNameFa,
      season: cat.season,
      occasions: cat.occasions.map((o) => ({ key: o.key, nameFa: o.nameFa, daysLeft: o.daysLeft })),
      sections: cat.sections.map((s) => ({ key: s.key, titleFa: s.titleFa, templates: s.templates.map((d) => summaryView(byDef.get(d)!, v)) })),
    };
  });

  app.get('/categories', async (req) => {
    const { query } = validate(req, { query: z.object({ kind: z.enum(TEMPLATE_KINDS).optional() }) });
    const pool = await catalogEntries(app.db);
    const defs = pool.map((e) => e.def);
    const active = new Set(activeOccasions(app.now()).map((o) => o.key));
    return {
      categories: catalogCategories(defs, { kind: query.kind }),
      occasions: OCCASIONS.map((key) => ({
        key,
        nameFa: OCCASION_LABELS_FA[key],
        active: active.has(key),
        count: defs.filter((d) => d.meta.occasion === key && (!query.kind || d.meta.kind === query.kind)).length,
      })),
      collections: collectionKeys.map((key) => ({ key, nameFa: COLLECTIONS[key].nameFa })),
    };
  });

  app.get('/:id', { preHandler: app.optionalUser }, async (req) => {
    const { params } = validate(req, { params: z.object({ id: z.string().min(1).max(160) }) });
    const entry = await findTemplate(app.db, params.id);
    if (!entry) throw new AppError('NOT_FOUND', { messageFa: 'قالب موردنظر پیدا نشد.' });
    return { template: detailView(entry, await viewer(req)) };
  });

  app.get('/:id/doc', async (req) => {
    const { params, query } = validate(req, { params: z.object({ id: z.string().min(1).max(160) }), query: docQuerySchema });
    const entry = await findTemplate(app.db, params.id);
    if (!entry) throw new AppError('NOT_FOUND', { messageFa: 'قالب موردنظر پیدا نشد.' });
    if (entry.def.meta.kind === 'caption') throw new AppError('BAD_REQUEST', { messageFa: 'قالب زیرنویس پیش‌نمایش مستقل ندارد.' });
    return { doc: createQuickVideoDoc(entry.def.meta.id, { aspect: query.aspect, duration: query.durationSec, templates: [entry.def] }) };
  });
};

export default templatesRoutes;
