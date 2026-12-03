import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { AppError, idParamSchema } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import {
  assertBrandKitEntitlement,
  brandKitBodySchema,
  brandKitPatchSchema,
  brandKitToView,
  createBrandKit,
  deleteBrandKit,
  listBrandKits,
  loadBrandKit,
  updateBrandKit,
} from '../../services/editor/brandkits';
import { ownerContext } from '../../services/editor/common';
import { currentState, loadProject, projectToDto, saveVersion, versionToDto } from '../../services/editor/projects';

/**
 * Route area `brandkits` — brand kits (Business plan): logo, palette, fonts, intro/outro.
 * Team kits need the `brandkit.manage` permission to change; any member can read and apply them.
 *
 *   GET    /v1/brandkits                 kits of the personal/team workspace
 *   POST   /v1/brandkits                 create
 *   GET    /v1/brandkits/:id
 *   PATCH  /v1/brandkits/:id
 *   DELETE /v1/brandkits/:id
 *   POST   /v1/brandkits/apply           { projectId, brandKitId | null, baseVersionId? } → new project version with doc.brandKitId
 */

const applyBodySchema = z.object({
  projectId: z.string().min(1),
  brandKitId: z.string().min(1).nullable(),
  baseVersionId: z.string().nullable().optional(),
});

const brandkitsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'brandkits' }));

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const ctx = await ownerContext(req, 'projects.view');
    const rows = await listBrandKits(app, ctx);
    return { items: await Promise.all(rows.map((r) => brandKitToView(app, r))) };
  });

  app.post('/', { preHandler: app.requireUser }, async (req, reply) => {
    const { body } = validate(req, { body: brandKitBodySchema });
    const ctx = await ownerContext(req, 'brandkit.manage');
    const row = await createBrandKit(app, ctx, body);
    return reply.status(201).send({ brandKit: await brandKitToView(app, row) });
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    return { brandKit: await brandKitToView(app, await loadBrandKit(app, req.user!.id, params.id)) };
  });

  app.patch('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: brandKitPatchSchema });
    const row = await loadBrandKit(app, req.user!.id, params.id, 'brandkit.manage');
    return { brandKit: await brandKitToView(app, await updateBrandKit(app, req.user!.id, row, body)) };
  });

  app.delete('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const row = await loadBrandKit(app, req.user!.id, params.id, 'brandkit.manage');
    await deleteBrandKit(app, row);
    return { ok: true as const };
  });

  app.post('/apply', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: applyBodySchema });
    const userId = req.user!.id;
    const project = await loadProject(app, userId, body.projectId, 'projects.edit');
    let label = 'حذف کیت برند';
    if (body.brandKitId) {
      const kit = await loadBrandKit(app, userId, body.brandKitId);
      const same = project.teamId ? kit.teamId === project.teamId : kit.ownerType === 'user' && kit.userId === project.userId;
      if (!same) throw new AppError('VALIDATION_ERROR', { messageFa: 'این کیت برند متعلق به فضای کاری این پروژه نیست.' });
      await assertBrandKitEntitlement(app, { userId, teamId: project.teamId });
      label = `اعمال کیت برند «${kit.name}»`.slice(0, 80);
    }
    const { doc } = await currentState(app.db, project);
    const res = await saveVersion(app, userId, project.id, { doc: { ...doc, brandKitId: body.brandKitId }, baseVersionId: body.baseVersionId, label, autosave: false });
    return { project: await projectToDto(app, res.project), version: versionToDto(res.version), doc: res.version.doc };
  });
};

export default brandkitsRoutes;
