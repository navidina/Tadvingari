import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { AppError, createAssetBodySchema, idParamSchema, listAssetsQuerySchema } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import {
  assetToDto,
  completeUpload,
  deleteAsset,
  initUpload,
  listAssets,
  loadAsset,
  projectsUsingAsset,
  resolveAssetUrls,
  signedUrl,
  storageUsage,
  storeDirectUpload,
} from '../../services/editor/assets';
import { contextPlan, ownerContext } from '../../services/editor/common';

/**
 * Route area `assets` — uploads and the media library.
 *
 *   POST   /v1/assets                 create a pending asset → upload instructions
 *                                     (S3 presigned PUT | local `POST /v1/files/:token` | `POST /v1/assets/:id/upload`)
 *   POST   /v1/assets/:id/upload      direct multipart upload (field `file`), Bearer auth
 *   POST   /v1/assets/:id/complete    sniff + ffprobe + plan limits (≤ 3 min video on Free) + thumbnail
 *   GET    /v1/assets                 list (kind filter, cursor) in the personal or team (`X-Team-Id`) workspace
 *   GET    /v1/assets/usage           storage used / limit
 *   POST   /v1/assets/urls            signed playback/thumbnail URLs for many ids (editor preview)
 *   GET    /v1/assets/:id             one asset (with signed URLs)
 *   GET    /v1/assets/:id/download    signed attachment URL
 *   GET    /v1/assets/:id/usage       projects using the asset
 *   DELETE /v1/assets/:id[?force=true] soft delete + remove objects (409 while used by projects)
 */
const assetsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'assets' }));

  app.post('/', { preHandler: app.requireUser, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { body } = validate(req, { body: createAssetBodySchema });
    const ctx = await ownerContext(req, 'projects.edit');
    const { asset, upload } = await initUpload(app, ctx, body);
    return reply.status(201).send({ asset: await assetToDto(app, asset), upload });
  });

  app.post('/:id/upload', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const asset = await loadAsset(app, req.user!.id, params.id, 'projects.edit');
    if (!req.isMultipart()) throw new AppError('BAD_REQUEST', { messageFa: 'فایل باید به‌صورت multipart با فیلد file ارسال شود.' });
    const { entitlements } = await contextPlan(app, { userId: req.user!.id, teamId: asset.teamId });
    const file = await req.file({ limits: { fileSize: Math.min(Math.max(asset.sizeBytes, 1), entitlements.maxUploadBytes) + 1 } });
    if (!file || file.fieldname !== 'file') throw new AppError('BAD_REQUEST', { messageFa: 'فیلد file در درخواست نیست.' });
    const sizeBytes = await storeDirectUpload(app, asset, file.file, entitlements);
    if (file.file.truncated) throw new AppError('UPLOAD_TOO_LARGE');
    return { ok: true, sizeBytes };
  });

  app.post('/:id/complete', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const asset = await loadAsset(app, req.user!.id, params.id, 'projects.edit');
    const ready = await completeUpload(app, asset, { userId: req.user!.id, teamId: asset.teamId });
    return { asset: await assetToDto(app, ready) };
  });

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: listAssetsQuerySchema });
    const ctx = await ownerContext(req, 'projects.view');
    const res = await listAssets(app, ctx, query);
    return { items: await Promise.all(res.items.map((a) => assetToDto(app, a))), nextCursor: res.nextCursor };
  });

  app.get('/usage', { preHandler: app.requireUser }, async (req) => {
    const ctx = await ownerContext(req, 'projects.view');
    const { plan, entitlements } = await contextPlan(app, ctx);
    const usedBytes = await storageUsage(app.db, ctx);
    return { usedBytes, limitBytes: entitlements.storageBytes, maxUploadBytes: entitlements.maxUploadBytes, maxUploadSeconds: entitlements.maxUploadSeconds, plan };
  });

  app.post('/urls', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: z.object({ ids: z.array(z.string().max(64)).min(1).max(200) }) });
    return { assets: await resolveAssetUrls(app, req.user!.id, body.ids) };
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    return { asset: await assetToDto(app, await loadAsset(app, req.user!.id, params.id)) };
  });

  app.get('/:id/download', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const asset = await loadAsset(app, req.user!.id, params.id);
    if (asset.status !== 'ready') throw new AppError('CONFLICT', { messageFa: 'این فایل هنوز آماده نیست.' });
    const url = await signedUrl(app, asset.storageKey, { filename: asset.filename });
    if (!url) throw new AppError('SERVICE_UNAVAILABLE');
    return { url, filename: asset.filename, expiresAt: new Date(app.now().getTime() + app.env.SIGNED_URL_TTL_SEC * 1000).toISOString() };
  });

  app.get('/:id/usage', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const asset = await loadAsset(app, req.user!.id, params.id);
    return { projects: await projectsUsingAsset(app.db, asset) };
  });

  app.delete('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params, query } = validate(req, {
      params: idParamSchema,
      query: z.object({ force: z.enum(['true', 'false', '1', '0']).optional() }),
    });
    const asset = await loadAsset(app, req.user!.id, params.id, 'projects.edit');
    await deleteAsset(app, asset, { force: query.force === 'true' || query.force === '1' });
    return { ok: true as const };
  });
};

export default assetsRoutes;
