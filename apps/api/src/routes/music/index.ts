import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { eq, schema } from '@tadvingari/db';
import { AppError, idParamSchema, normalizePersian } from '@tadvingari/shared';
import { validate, parse } from '../../lib/validate';
import { writeAudit } from '../../services/audit';
import { byteLimiter, cleanFilename } from '../../services/editor/assets';
import { assertUuid, contextPlan, ownerContext } from '../../services/editor/common';
import {
  attachMusicFile,
  createMusicTrack,
  listMusic,
  musicFacets,
  musicListQuerySchema,
  musicMetaSchema,
  musicPatchSchema,
  musicToView,
  type MusicRow,
} from '../../services/editor/music';

/**
 * Route area `music` — royalty-free music & SFX library.
 *
 *   GET    /v1/music                list/search (kind, mood, genre, bpmMin/bpmMax, tag, q, premium, sort, offset)
 *   GET    /v1/music/facets         moods (with Persian labels) and genres present in the library
 *   GET    /v1/music/:id            one track with a signed preview URL
 *   POST   /v1/music                admin: multipart upload (`file` + metadata fields; `license` required)
 *   POST   /v1/music/:id/file       admin: attach/replace the audio file of an existing track
 *   PATCH  /v1/music/:id            admin: edit metadata / (de)activate
 *   DELETE /v1/music/:id            admin: deactivate (kept for projects that already use it)
 */

const MAX_MUSIC_BYTES = 50 * 1024 * 1024;

interface MultipartUpload {
  fields: Record<string, string>;
  file: string | null;
  filename: string | null;
  cleanup(): Promise<void>;
}

/** Read a multipart request: text fields + one `file` part streamed to a temp file. */
async function readMultipart(req: FastifyRequest): Promise<MultipartUpload> {
  if (!req.isMultipart()) throw new AppError('BAD_REQUEST', { messageFa: 'درخواست باید multipart/form-data باشد.' });
  const dir = await mkdtemp(path.join(tmpdir(), 'tadv-music-'));
  const out: MultipartUpload = { fields: {}, file: null, filename: null, cleanup: () => rm(dir, { recursive: true, force: true }) };
  try {
    for await (const part of req.parts({ limits: { fileSize: MAX_MUSIC_BYTES + 1, files: 1, fields: 30 } })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || out.file) {
          part.file.resume();
          continue;
        }
        const filename = cleanFilename(part.filename || 'audio');
        const dest = path.join(dir, 'upload.bin');
        await pipeline(part.file, byteLimiter(MAX_MUSIC_BYTES), createWriteStream(dest));
        out.file = dest;
        out.filename = filename;
      } else if (typeof part.value === 'string') {
        out.fields[part.fieldname] = part.value;
      }
    }
    return out;
  } catch (err) {
    await out.cleanup();
    throw err;
  }
}

async function loadTrack(req: FastifyRequest, id: string): Promise<MusicRow> {
  assertUuid(id, 'آهنگ پیدا نشد.');
  const [row] = await req.server.db.select().from(schema.musicTracks).where(eq(schema.musicTracks.id, id));
  if (!row) throw new AppError('NOT_FOUND', { messageFa: 'آهنگ پیدا نشد.' });
  return row;
}

const musicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'music' }));

  /**
   * Plan entitlements of the viewer's workspace: the team in `X-Team-Id` (membership checked) when
   * given — the editor lists music for a team project in that team's context, matching the plan
   * export checks premium music against — otherwise the personal plan.
   */
  async function viewerEntitlements(req: FastifyRequest) {
    if (!req.user) return null;
    const ctx = await ownerContext(req, 'projects.view');
    return (await contextPlan(app, { userId: ctx.userId, teamId: ctx.teamId })).entitlements;
  }

  app.get('/', { preHandler: app.optionalUser }, async (req) => {
    const { query } = validate(req, { query: musicListQuerySchema });
    const res = await listMusic(app, query);
    const ent = await viewerEntitlements(req);
    return {
      items: await Promise.all(res.items.map((r) => musicToView(app, r, ent))),
      total: res.total,
      nextOffset: query.offset + query.limit < res.total ? query.offset + query.limit : null,
    };
  });

  app.get('/facets', async () => musicFacets(app));

  app.get('/:id', { preHandler: app.optionalUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const row = await loadTrack(req, params.id);
    if (!row.active && req.user?.role !== 'admin') throw new AppError('NOT_FOUND', { messageFa: 'آهنگ پیدا نشد.' });
    return { track: await musicToView(app, row, await viewerEntitlements(req)) };
  });

  app.post('/', { preHandler: app.requireAdmin }, async (req, reply) => {
    const upload = await readMultipart(req);
    try {
      const meta = parse(musicMetaSchema, upload.fields);
      if (!upload.file || !upload.filename) throw new AppError('VALIDATION_ERROR', { messageFa: 'فایل صوتی را در فیلد file بفرستید.', details: { issues: [{ path: 'file', message: 'required', code: 'required' }] } });
      const row = await createMusicTrack(app, meta, upload.file, upload.filename);
      await writeAudit(app.db, { actorType: 'admin', actorId: req.user!.id, action: 'music.created', targetType: 'music_track', targetId: row.id, meta: { license: row.license, slug: row.slug } });
      return reply.status(201).send({ track: await musicToView(app, row, null) });
    } finally {
      await upload.cleanup();
    }
  });

  app.post('/:id/file', { preHandler: app.requireAdmin }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const row = await loadTrack(req, params.id);
    const upload = await readMultipart(req);
    try {
      if (!upload.file || !upload.filename) throw new AppError('VALIDATION_ERROR', { messageFa: 'فایل صوتی را در فیلد file بفرستید.' });
      const updated = await attachMusicFile(app, row, upload.file, upload.filename);
      await writeAudit(app.db, { actorType: 'admin', actorId: req.user!.id, action: 'music.file_attached', targetType: 'music_track', targetId: row.id });
      return { track: await musicToView(app, updated, null) };
    } finally {
      await upload.cleanup();
    }
  });

  app.patch('/:id', { preHandler: app.requireAdmin }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: musicPatchSchema });
    const row = await loadTrack(req, params.id);
    const set: Partial<typeof schema.musicTracks.$inferInsert> = { ...body };
    if (body.tags) set.tags = body.tags.map((t) => normalizePersian(t));
    if (Object.keys(set).length === 0) return { track: await musicToView(app, row, null) };
    const [updated] = await app.db.update(schema.musicTracks).set(set).where(eq(schema.musicTracks.id, row.id)).returning();
    await writeAudit(app.db, { actorType: 'admin', actorId: req.user!.id, action: 'music.updated', targetType: 'music_track', targetId: row.id, meta: { fields: Object.keys(body) } });
    return { track: await musicToView(app, updated!, null) };
  });

  app.delete('/:id', { preHandler: app.requireAdmin }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const row = await loadTrack(req, params.id);
    await app.db.update(schema.musicTracks).set({ active: false }).where(eq(schema.musicTracks.id, row.id));
    await writeAudit(app.db, { actorType: 'admin', actorId: req.user!.id, action: 'music.deactivated', targetType: 'music_track', targetId: row.id });
    return { ok: true as const };
  });
};

export default musicRoutes;
