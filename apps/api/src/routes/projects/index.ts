import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, inArray, schema } from '@tadvingari/db';
import {
  AppError,
  aspectSchema,
  createProjectBodySchema,
  emptyProjectDoc,
  idParamSchema,
  listProjectsQuerySchema,
  projectDocSchema,
  saveVersionBodySchema,
  updateProjectBodySchema,
  type ProjectDoc,
} from '@tadvingari/shared';
import { createQuickVideoDoc } from '@tadvingari/templates';
import { getTeamRole } from '../../lib/context';
import { track } from '../../lib/analytics';
import { validate } from '../../lib/validate';
import { validateTemplateParams } from '../../services/public-renders';
import { recordCaptionCorrections } from '../../services/caption-corrections';
import { loadReadyAsset } from '../../services/editor/assets';
import { beforeCursor, contextPlan, decodeCursor, encodeCursor, ownerContext, page } from '../../services/editor/common';
import { exportBodySchema, exportEstimateQuerySchema, exportProject, quoteExport } from '../../services/editor/export';
import { jobToDto } from '../../services/editor/jobs';
import {
  aspectLabel,
  assertDocForProject,
  createProject,
  currentState,
  listProjects,
  listVersions,
  loadProject,
  loadVersion,
  projectsToDtos,
  projectToDto,
  restoreLabel,
  saveVersion,
  softDeleteProject,
  versionToDto,
  type ProjectRow,
} from '../../services/editor/projects';
import { changeAspect, docFromAsset } from '../../services/editor/relayout';
import { assertTemplateUsable, findTemplate } from '../../services/editor/templates';

/**
 * Route area `projects` — projects, versions (autosave + named snapshots), aspect change, export.
 *
 *   POST   /v1/projects                         create: empty | from `doc` | from `templateId` (+templateParams) | from uploaded `assetId`
 *   GET    /v1/projects                         list (q, cursor) in the personal/team workspace
 *   GET    /v1/projects/:id                     { project, version, doc, permissions }
 *   PATCH  /v1/projects/:id                     title, thumbnailAssetId
 *   DELETE /v1/projects/:id                     soft delete
 *   PUT    /v1/projects/:id/doc                 autosave { doc, baseVersionId } (409 VERSION_CONFLICT if stale; coalesced per 2 min)
 *   POST   /v1/projects/:id/versions            named snapshot { doc, label, baseVersionId? }
 *   GET    /v1/projects/:id/versions            history (cursor)
 *   GET    /v1/projects/:id/versions/:versionId { version, doc }
 *   POST   /v1/projects/:id/versions/:versionId/restore
 *   POST   /v1/projects/:id/duplicate
 *   POST   /v1/projects/:id/aspect              one-click 9:16 / 1:1 / 16:9 re-layout
 *   GET    /v1/projects/:id/export/estimate     price/quota preview for a quality
 *   POST   /v1/projects/:id/export              { quality, payWithTokens? } → render job
 *   GET    /v1/projects/:id/exports             render jobs of the project (with download links)
 */

const createBodySchema = createProjectBodySchema.extend({
  templateParams: z.record(z.string().max(64), z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
  durationSec: z.number().min(1).max(60).optional(),
});

const autosaveBodySchema = z.object({
  doc: projectDocSchema,
  /** Required: the version the client edited from (null for a project without versions). */
  baseVersionId: z.string().nullable(),
  label: z.string().trim().max(80).optional(),
  autosave: z.boolean().default(true),
});

const versionParamsSchema = z.object({ id: z.string().min(1), versionId: z.string().min(1) });
const baseOnlySchema = z.object({ baseVersionId: z.string().nullable().optional() });

function stripExt(name: string): string {
  return name.replace(/\.[a-z0-9]{1,8}$/i, '').trim().slice(0, 120);
}

/**
 * Keep the user's caption corrections (opt-in, personal projects only) after a save. Best effort:
 * a failure here never fails the save.
 */
async function recordCorrectionsSafe(req: FastifyRequest, project: typeof schema.projects.$inferSelect, doc: ProjectDoc): Promise<void> {
  try {
    await recordCaptionCorrections(req.server.db, { userId: req.user!.id, project, doc, now: req.server.now() });
  } catch (err) {
    req.log.warn({ err, projectId: project.id }, 'recording caption corrections failed');
  }
}

const projectsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'projects' }));

  async function detail(project: ProjectRow, userId: string) {
    const { version, doc } = await currentState(app.db, project);
    const role = project.teamId ? await getTeamRole(app.db, project.teamId, userId) : null;
    const canEdit = project.teamId ? role !== null && role !== 'viewer' : project.userId === userId;
    return { project: await projectToDto(app, project), version: version ? versionToDto(version) : null, doc, permissions: { canEdit, role } };
  }

  app.post('/', { preHandler: app.requireUser }, async (req, reply) => {
    const { body } = validate(req, { body: createBodySchema });
    const ctx = await ownerContext(req, 'projects.edit');
    const rawTitle = (req.body as { title?: unknown } | undefined)?.title;
    let title = body.title;
    let doc: ProjectDoc;
    let thumbnailAssetId: string | null = null;
    let templateId: string | null = null;

    if (body.doc) {
      doc = body.doc;
    } else if (body.templateId) {
      const entry = await findTemplate(app.db, body.templateId);
      if (!entry) throw new AppError('NOT_FOUND', { messageFa: 'قالب موردنظر پیدا نشد.', details: { templateId: body.templateId } });
      if (entry.def.meta.kind === 'caption') {
        throw new AppError('VALIDATION_ERROR', {
          messageFa: 'قالب زیرنویس روی پروژهٔ دارای ویدیو اعمال می‌شود؛ یک قالب موشن یا صحنه انتخاب کنید.',
          details: { issues: [{ path: 'templateId', message: 'caption templates cannot start a project', code: 'invalid_kind' }] },
        });
      }
      const { entitlements } = await contextPlan(app, ctx);
      await assertTemplateUsable(app, ctx.userId, entitlements, entry);
      const params = body.templateParams ?? {};
      const { issues } = validateTemplateParams(entry.def.meta.params, params);
      if (issues.length) throw new AppError('VALIDATION_ERROR', { details: { issues } });
      doc = createQuickVideoDoc(entry.def.meta.id, { aspect: body.aspect, params, duration: body.durationSec, templates: [entry.def] });
      if (typeof rawTitle !== 'string') title = entry.def.meta.nameFa;
      templateId = entry.def.meta.id;
    } else if (body.assetId) {
      const asset = await loadReadyAsset(app, ctx.userId, body.assetId, ['video', 'image', 'logo', 'audio']);
      const sameOwner = ctx.teamId ? asset.teamId === ctx.teamId : !asset.teamId && asset.userId === ctx.userId;
      if (!sameOwner) throw new AppError('VALIDATION_ERROR', { messageFa: 'این فایل متعلق به فضای کاری دیگری است.', details: { issues: [{ path: 'assetId', message: 'owner mismatch', code: 'owner_mismatch' }] } });
      doc = docFromAsset(asset.id, asset, body.aspect);
      if (asset.kind !== 'audio') thumbnailAssetId = asset.id;
      if (typeof rawTitle !== 'string') title = stripExt(asset.filename) || title;
    } else {
      doc = emptyProjectDoc(body.aspect);
    }
    await assertDocForProject(app.db, ctx, doc);
    const { project } = await createProject(app, ctx, { title, doc, thumbnailAssetId });
    await track(app.db, ctx.userId, 'project_created', { source: body.doc ? 'doc' : templateId ? 'template' : body.assetId ? 'upload' : 'empty', aspect: doc.aspect, teamId: ctx.teamId }, { ts: app.now() }).catch(() => undefined);
    if (templateId) await track(app.db, ctx.userId, 'template_applied', { templateId, projectId: project.id }, { ts: app.now() }).catch(() => undefined);
    return reply.status(201).send(await detail(project, ctx.userId));
  });

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: listProjectsQuerySchema });
    const ctx = await ownerContext(req, 'projects.view');
    const res = await listProjects(app, ctx, query);
    return { items: await projectsToDtos(app, res.items), nextCursor: res.nextCursor };
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const project = await loadProject(app, req.user!.id, params.id);
    return detail(project, req.user!.id);
  });

  app.patch('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: updateProjectBodySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    const set: Partial<typeof schema.projects.$inferInsert> = {};
    if (body.title !== undefined) set.title = body.title;
    if (body.thumbnailAssetId !== undefined) {
      if (body.thumbnailAssetId) {
        const asset = await loadReadyAsset(app, req.user!.id, body.thumbnailAssetId, ['video', 'image', 'logo']);
        const same = project.teamId ? asset.teamId === project.teamId : !asset.teamId && asset.userId === project.userId;
        if (!same) throw new AppError('VALIDATION_ERROR', { messageFa: 'این فایل متعلق به فضای کاری دیگری است.' });
      }
      set.thumbnailAssetId = body.thumbnailAssetId;
    }
    if (!Object.keys(set).length) return { project: await projectToDto(app, project) };
    const [updated] = await app.db.update(schema.projects).set({ ...set, updatedAt: app.now() }).where(eq(schema.projects.id, project.id)).returning();
    return { project: await projectToDto(app, updated!) };
  });

  app.delete('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    await softDeleteProject(app, project);
    return { ok: true as const };
  });

  app.put('/:id/doc', { preHandler: app.requireUser, bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: autosaveBodySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    await assertDocForProject(app.db, project, body.doc);
    const res = await saveVersion(app, req.user!.id, project.id, { doc: body.doc, baseVersionId: body.baseVersionId, label: body.label ?? null, autosave: body.autosave });
    await recordCorrectionsSafe(req, project, body.doc);
    return { project: await projectToDto(app, res.project), version: versionToDto(res.version), coalesced: res.coalesced };
  });

  app.post('/:id/versions', { preHandler: app.requireUser, bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const { params, body } = validate(req, { params: idParamSchema, body: saveVersionBodySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    await assertDocForProject(app.db, project, body.doc);
    const named = Boolean(body.label);
    const res = await saveVersion(app, req.user!.id, project.id, { doc: body.doc, baseVersionId: body.baseVersionId, label: body.label ?? null, autosave: named ? false : body.autosave });
    await recordCorrectionsSafe(req, project, body.doc);
    return reply.status(201).send({ project: await projectToDto(app, res.project), version: versionToDto(res.version), coalesced: res.coalesced });
  });

  app.get('/:id/versions', { preHandler: app.requireUser }, async (req) => {
    const { params, query } = validate(req, {
      params: idParamSchema,
      query: z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }),
    });
    const project = await loadProject(app, req.user!.id, params.id);
    const res = await listVersions(app, project, query);
    return { items: res.items.map(versionToDto), nextCursor: res.nextCursor, currentVersionId: project.currentVersionId };
  });

  app.get('/:id/versions/:versionId', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: versionParamsSchema });
    const project = await loadProject(app, req.user!.id, params.id);
    const version = await loadVersion(app.db, project.id, params.versionId);
    return { version: versionToDto(version), doc: version.doc };
  });

  app.post('/:id/versions/:versionId/restore', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: versionParamsSchema, body: baseOnlySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    const version = await loadVersion(app.db, project.id, params.versionId);
    await assertDocForProject(app.db, project, version.doc);
    const res = await saveVersion(app, req.user!.id, project.id, { doc: version.doc, baseVersionId: body.baseVersionId, label: restoreLabel(version), autosave: false });
    return { project: await projectToDto(app, res.project), version: versionToDto(res.version), doc: res.version.doc };
  });

  app.post('/:id/duplicate', { preHandler: app.requireUser }, async (req, reply) => {
    const { params, body } = validate(req, { params: idParamSchema, body: z.object({ title: z.string().trim().min(1).max(120).optional() }) });
    // The copy lands in the same workspace; creating there needs edit rights.
    const source = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    const { doc } = await currentState(app.db, source);
    await assertDocForProject(app.db, source, doc);
    const { project } = await createProject(app, { userId: req.user!.id, teamId: source.teamId }, {
      title: body.title ?? `${source.title} (کپی)`.slice(0, 120),
      doc,
      thumbnailAssetId: source.thumbnailAssetId,
      label: 'کپی از پروژه',
    });
    return reply.status(201).send(await detail(project, req.user!.id));
  });

  app.post('/:id/aspect', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: z.object({ aspect: aspectSchema, baseVersionId: z.string().nullable().optional() }) });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    const { doc } = await currentState(app.db, project);
    if (doc.aspect === body.aspect) return { ...(await detail(project, req.user!.id)), warnings: [], changed: false };
    const media = new Map<string, { width: number | null; height: number | null }>();
    const ids = doc.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'video' || c.kind === 'image' ? [c.assetId] : [])));
    if (ids.length) {
      const rows = await app.db
        .select({ id: schema.assets.id, width: schema.assets.width, height: schema.assets.height })
        .from(schema.assets)
        .where(inArray(schema.assets.id, ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x))));
      for (const r of rows) media.set(r.id, { width: r.width, height: r.height });
    }
    const { doc: next, warnings } = changeAspect(doc, body.aspect, media);
    const res = await saveVersion(app, req.user!.id, project.id, { doc: next, baseVersionId: body.baseVersionId, label: aspectLabel(body.aspect), autosave: false });
    return { ...(await detail(res.project, req.user!.id)), warnings, changed: true };
  });

  app.get('/:id/export/estimate', { preHandler: app.requireUser }, async (req) => {
    const { params, query } = validate(req, { params: idParamSchema, query: exportEstimateQuerySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    return quoteExport(app, req.user!.id, project, query.quality, query.versionId);
  });

  app.post('/:id/export', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { params, body } = validate(req, { params: idParamSchema, body: exportBodySchema });
    const project = await loadProject(app, req.user!.id, params.id, 'projects.edit');
    const res = await exportProject(app, req.user!.id, project, body);
    return reply.status(202).send({ job: await jobToDto(app, res.job), reservedTokens: res.reservedTokens, watermark: res.watermark, quality: res.quality });
  });

  app.get('/:id/exports', { preHandler: app.requireUser }, async (req) => {
    const { params, query } = validate(req, {
      params: idParamSchema,
      query: z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }),
    });
    const project = await loadProject(app, req.user!.id, params.id);
    const cursor = decodeCursor(query.cursor);
    const rows = await app.db
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.projectId, project.id), eq(schema.jobs.type, 'render'), beforeCursor(cursor, schema.jobs.createdAt, schema.jobs.id)))
      .orderBy(desc(schema.jobs.createdAt), desc(schema.jobs.id))
      .limit(query.limit + 1);
    const res = page(rows, query.limit, (r) => encodeCursor(r));
    return { items: await Promise.all(res.items.map((j) => jobToDto(app, j))), nextCursor: res.nextCursor };
  });
};

export default projectsRoutes;
