import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, isNull, ne, schema, sql, type DbOrTx } from '@tadvingari/db';
import { makeThumbnail, probe, type MediaProbe } from '@tadvingari/renderer';
import {
  AppError,
  formatBytes,
  formatDuration,
  isAcceptedMime,
  isUuid,
  type AssetDto,
  type AssetKind,
  type CreateAssetBody,
  type PlanEntitlements,
  type UploadInstructions,
} from '@tadvingari/shared';
import { assetOriginalKey, assetThumbnailKey, isLocalDiskStorage, ownerKey, type ObjectStorage } from '@tadvingari/storage';
import type { OwnerContext } from '../../lib/context';
import { track } from '../../lib/analytics';
import { assertResourceAccess, assertUuid, beforeCursor, contextPlan, decodeCursor, encodeCursor, fa, ownerWhere, page } from './common';
import { readHead, sniffBuffer, sniffMatchesKind, type SniffResult } from './sniff';

export type AssetRow = typeof schema.assets.$inferSelect;

const NOT_FOUND_FA = 'فایل موردنظر پیدا نشد.';

/** Asset kinds that go through ffprobe (SVG images and fonts are not probed). */
function needsProbe(kind: AssetKind, mime: string): boolean {
  if (kind === 'font') return false;
  return mime !== 'image/svg+xml';
}

function baseMime(mime: string): string {
  return mime.split(';')[0]!.trim().toLowerCase();
}

/** Strip path components and control characters from a client-supplied filename. */
export function cleanFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return cleaned || 'file';
}

// ---------------------------------------------------------------------------------------------
// DTOs and signed URLs
// ---------------------------------------------------------------------------------------------

/** Signed URL for an object, or null when the storage cannot sign (never throws). */
export async function signedUrl(app: FastifyInstance, key: string | null, opts: { filename?: string } = {}): Promise<string | null> {
  if (!key) return null;
  try {
    return await app.storage.getSignedDownloadUrl(key, { expiresInSec: app.env.SIGNED_URL_TTL_SEC, ...(opts.filename ? { filename: opts.filename } : {}) });
  } catch (err) {
    app.log.warn({ err, key }, 'signing asset url failed');
    return null;
  }
}

export async function assetToDto(app: FastifyInstance, row: AssetRow): Promise<AssetDto> {
  const ready = row.status === 'ready';
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    filename: row.filename,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    durationSec: row.durationSec,
    width: row.width,
    height: row.height,
    url: ready ? await signedUrl(app, row.storageKey) : null,
    thumbnailUrl: ready ? await signedUrl(app, row.thumbnailKey) : null,
    teamId: row.teamId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Load a live (not deleted) asset and check access. */
export async function loadAsset(app: FastifyInstance, userId: string, id: string, permission: 'projects.view' | 'projects.edit' = 'projects.view'): Promise<AssetRow> {
  assertUuid(id, NOT_FOUND_FA);
  const [row] = await app.db
    .select()
    .from(schema.assets)
    .where(and(eq(schema.assets.id, id), isNull(schema.assets.deletedAt), ne(schema.assets.status, 'deleted')))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
  await assertResourceAccess(app.db, userId, row, permission, NOT_FOUND_FA);
  return row;
}

/** Load a ready asset of a given kind that the context may use (ids in AI inputs, docs, brand kits). */
export async function loadReadyAsset(app: FastifyInstance, userId: string, id: string, kinds: readonly AssetKind[]): Promise<AssetRow> {
  const row = await loadAsset(app, userId, id);
  if (row.status !== 'ready') throw new AppError('CONFLICT', { messageFa: 'این فایل هنوز آماده نیست؛ پس از پایان آپلود دوباره تلاش کنید.', details: { assetId: id, status: row.status } });
  if (!kinds.includes(row.kind)) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'نوع فایل انتخاب‌شده برای این کار مناسب نیست.', details: { issues: [{ path: 'assetId', message: `expected ${kinds.join('|')}`, code: 'invalid_kind' }] } });
  }
  return row;
}

// ---------------------------------------------------------------------------------------------
// Storage quota
// ---------------------------------------------------------------------------------------------

export async function storageUsage(db: DbOrTx, ctx: OwnerContext): Promise<number> {
  const [row] = await db
    .select({ used: sql<number>`coalesce(sum(${schema.assets.sizeBytes}), 0)::float8` })
    .from(schema.assets)
    .where(and(ownerWhere(ctx, schema.assets), isNull(schema.assets.deletedAt), inArray(schema.assets.status, ['pending', 'processing', 'ready'])));
  return Number(row?.used ?? 0);
}

function tooLarge(limitBytes: number): AppError {
  return new AppError('UPLOAD_TOO_LARGE', {
    messageFa: `حجم فایل بیش از حد مجاز است؛ حداکثر حجم هر فایل در پلن فعلی ${formatBytes(limitBytes)} است.`,
    details: { maxBytes: limitBytes },
  });
}

// ---------------------------------------------------------------------------------------------
// Upload init
// ---------------------------------------------------------------------------------------------

export interface InitUploadResult {
  asset: AssetRow;
  upload: UploadInstructions;
}

/**
 * Create a pending asset and return upload instructions:
 * - S3: presigned PUT of the raw bytes;
 * - local disk: signed `POST /v1/files/:token` (multipart field `file`, no auth header needed);
 * - any other driver: authenticated `POST /v1/assets/:id/upload` (multipart field `file`).
 */
export async function initUpload(app: FastifyInstance, ctx: OwnerContext, body: CreateAssetBody): Promise<InitUploadResult> {
  const mime = baseMime(body.mime);
  if (!isAcceptedMime(body.kind, mime)) {
    throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این نوع فایل پشتیبانی نمی‌شود.', details: { kind: body.kind, mime } });
  }
  const { entitlements } = await contextPlan(app, ctx);
  if (body.sizeBytes > entitlements.maxUploadBytes) throw tooLarge(entitlements.maxUploadBytes);
  const used = await storageUsage(app.db, ctx);
  if (used + body.sizeBytes > entitlements.storageBytes) {
    throw new AppError('QUOTA_EXCEEDED', {
      messageFa: `فضای ذخیره‌سازی شما پر است (${formatBytes(used)} از ${formatBytes(entitlements.storageBytes)}). چند فایل قدیمی را حذف کنید یا پلن خود را ارتقا دهید.`,
      details: { usedBytes: used, limitBytes: entitlements.storageBytes, requestedBytes: body.sizeBytes },
    });
  }
  const id = randomUUID();
  const filename = cleanFilename(body.filename);
  const key = assetOriginalKey(ownerKey({ userId: ctx.userId, teamId: ctx.teamId }), id, filename);
  const now = app.now();
  const [asset] = await app.db
    .insert(schema.assets)
    .values({
      id,
      ownerType: ctx.ownerType,
      userId: ctx.userId,
      teamId: ctx.teamId,
      kind: body.kind,
      status: 'pending',
      source: 'upload',
      storageKey: key,
      filename,
      mime,
      sizeBytes: body.sizeBytes,
      createdAt: now,
    })
    .returning();
  const upload = await uploadInstructions(app, asset!, body.sizeBytes);
  return { asset: asset!, upload };
}

async function uploadInstructions(app: FastifyInstance, asset: AssetRow, maxBytes: number): Promise<UploadInstructions> {
  const ttl = Math.max(600, app.env.SIGNED_URL_TTL_SEC);
  const storage = app.storage;
  if (storage.driver === 's3' || isLocalDiskStorage(storage)) {
    const signed = await storage.getSignedUploadUrl(asset.storageKey, { contentType: asset.mime, expiresInSec: ttl, maxBytes });
    if (/^https?:\/\//i.test(signed.url)) {
      return {
        method: signed.method,
        url: signed.url,
        headers: signed.headers,
        ...(signed.fileField ? { fileField: signed.fileField } : {}),
        expiresAt: signed.expiresAt.toISOString(),
      };
    }
  }
  return {
    method: 'POST',
    url: `${app.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/v1/assets/${asset.id}/upload`,
    headers: {},
    fileField: 'file',
    expiresAt: new Date(app.now().getTime() + ttl * 1000).toISOString(),
  };
}

/** Transform that fails with UPLOAD_TOO_LARGE once more than `max` bytes pass through. */
export function byteLimiter(max: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > max) return cb(tooLarge(max));
      cb(null, chunk);
    },
  });
}

/** Direct upload (authenticated multipart) into the asset's storage key. */
export async function storeDirectUpload(app: FastifyInstance, asset: AssetRow, file: Readable, entitlements: PlanEntitlements): Promise<number> {
  if (asset.status !== 'pending') throw new AppError('CONFLICT', { messageFa: 'آپلود این فایل قبلاً انجام شده است.', details: { status: asset.status } });
  const max = Math.min(Math.max(asset.sizeBytes, 1), entitlements.maxUploadBytes);
  const limiter = byteLimiter(max);
  file.on('error', (err) => limiter.destroy(err));
  const res = await app.storage.putObject(asset.storageKey, file.pipe(limiter), { contentType: asset.mime, filename: asset.filename });
  return res.sizeBytes;
}

// ---------------------------------------------------------------------------------------------
// Complete: sniff, probe, enforce limits, thumbnail
// ---------------------------------------------------------------------------------------------

async function failAsset(app: FastifyInstance, asset: AssetRow, error: AppError): Promise<never> {
  await app.db
    .update(schema.assets)
    .set({ status: 'failed', meta: { ...(asset.meta ?? {}), error: { code: error.code, messageFa: error.messageFa } } })
    .where(eq(schema.assets.id, asset.id));
  await app.storage.deleteObject(asset.storageKey).catch((err: unknown) => app.log.warn({ err, key: asset.storageKey }, 'delete of rejected upload failed'));
  throw error;
}

interface MediaInput {
  /** Path or URL ffprobe/ffmpeg can read. */
  input: string;
  cleanup(): Promise<void>;
}

/** A local path (local disk), a presigned URL (S3) or a temp copy (other drivers) of an object. */
async function mediaInput(storage: ObjectStorage, key: string, filename: string): Promise<MediaInput> {
  if (storage.localPath && isLocalDiskStorage(storage)) return { input: storage.localPath(key), cleanup: async () => undefined };
  if (storage.driver === 's3') return { input: await storage.getSignedDownloadUrl(key, { expiresInSec: 900 }), cleanup: async () => undefined };
  const dir = await mkdtemp(path.join(tmpdir(), 'tadv-asset-'));
  const ext = path.extname(filename).replace(/[^.a-z0-9]/gi, '').slice(0, 9) || '.bin';
  const file = path.join(dir, `original${ext}`);
  await storage.downloadToFile(key, file);
  return { input: file, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Stored MIME type: the sniffed one, mapped to the audio flavour for audio-only BMFF/WebM files. */
function canonicalMime(kind: AssetKind, sniff: SniffResult): string {
  if (kind === 'audio' && sniff.family === 'video') return sniff.mime === 'video/webm' ? 'audio/webm' : 'audio/mp4';
  return sniff.mime;
}

/**
 * Finish an upload: verify the stored object exists, sniff its real type, ffprobe it, enforce the
 * plan's size/duration limits (rejected uploads are deleted and marked failed), make a thumbnail.
 * Idempotent for assets that are already ready.
 */
export async function completeUpload(app: FastifyInstance, asset: AssetRow, ctx: { userId: string; teamId: string | null }): Promise<AssetRow> {
  if (asset.status === 'ready') return asset;
  if (asset.status !== 'pending') {
    throw new AppError('CONFLICT', { messageFa: asset.status === 'processing' ? 'این فایل در حال پردازش است.' : 'این آپلود ناموفق بوده است؛ فایل را دوباره آپلود کنید.', details: { status: asset.status } });
  }
  const claimed = await app.db
    .update(schema.assets)
    .set({ status: 'processing' })
    .where(and(eq(schema.assets.id, asset.id), eq(schema.assets.status, 'pending')))
    .returning();
  if (claimed.length === 0) throw new AppError('CONFLICT', { messageFa: 'این فایل در حال پردازش است.' });
  const current = claimed[0]!;

  const stat = await app.storage.stat(current.storageKey);
  if (!stat) {
    await app.db.update(schema.assets).set({ status: 'pending' }).where(eq(schema.assets.id, current.id));
    throw new AppError('CONFLICT', { messageFa: 'فایل هنوز آپلود نشده است؛ ابتدا آپلود را کامل کنید.', details: { assetId: current.id } });
  }
  const { plan, entitlements } = await contextPlan(app, ctx);
  if (stat.sizeBytes > entitlements.maxUploadBytes) return failAsset(app, current, tooLarge(entitlements.maxUploadBytes));
  if (stat.sizeBytes === 0) return failAsset(app, current, new AppError('MEDIA_UNREADABLE', { messageFa: 'فایل آپلودشده خالی است.' }));

  const head = await readHead(await app.storage.getObjectStream(current.storageKey));
  const sniff = sniffBuffer(head);
  if (!sniff || !sniffMatchesKind(current.kind, sniff)) {
    return failAsset(app, current, new AppError('UNSUPPORTED_MEDIA', { messageFa: 'محتوای فایل با نوع اعلام‌شده هم‌خوانی ندارد یا پشتیبانی نمی‌شود.', details: { detected: sniff?.mime ?? null, kind: current.kind } }));
  }

  let probed: MediaProbe | null = null;
  let thumbnailKey: string | null = null;
  if (needsProbe(current.kind, sniff.mime)) {
    const media = await mediaInput(app.storage, current.storageKey, current.filename);
    try {
      try {
        probed = await probe(media.input);
      } catch (err) {
        app.log.info({ err, assetId: current.id }, 'ffprobe rejected upload');
        return await failAsset(app, current, new AppError('MEDIA_UNREADABLE'));
      }
      const timed = current.kind === 'video' || current.kind === 'audio';
      if (current.kind === 'video' && !probed.hasVideo) {
        return await failAsset(app, current, new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل تصویر ویدیویی ندارد؛ آن را به‌عنوان صدا آپلود کنید.' }));
      }
      if (current.kind === 'audio' && !probed.hasAudio) {
        return await failAsset(app, current, new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل صدا ندارد.' }));
      }
      if (timed && probed.durationSec > entitlements.maxUploadSeconds + 0.5) {
        const limitMin = Math.floor(entitlements.maxUploadSeconds / 60);
        return await failAsset(
          app,
          current,
          new AppError('MEDIA_TOO_LONG', {
            messageFa: `مدت این فایل ${formatDuration(probed.durationSec)} است؛ حداکثر مدت مجاز در پلن فعلی ${fa(limitMin)} دقیقه است. فایل کوتاه‌تری آپلود کنید یا پلن خود را ارتقا دهید.`,
            details: { durationSec: probed.durationSec, maxSeconds: entitlements.maxUploadSeconds, plan },
          }),
        );
      }
      if (current.kind === 'video' || current.kind === 'image' || current.kind === 'logo') {
        const dir = await mkdtemp(path.join(tmpdir(), 'tadv-thumb-'));
        try {
          const out = path.join(dir, 'thumb.jpg');
          const at = current.kind === 'video' ? Math.min(1, Math.max(0, probed.durationSec * 0.1)) : 0;
          await makeThumbnail(media.input, out, { atSec: at, width: 480 });
          thumbnailKey = assetThumbnailKey(ownerKey({ userId: current.userId, teamId: current.teamId }), current.id);
          await app.storage.putObject(thumbnailKey, createReadStream(out), { contentType: 'image/jpeg', cacheControl: 'private, max-age=86400' });
        } catch (err) {
          app.log.warn({ err, assetId: current.id }, 'thumbnail generation failed');
          thumbnailKey = null;
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
    } finally {
      await media.cleanup();
    }
  }

  const rotated = probed && (probed.rotation === 90 || probed.rotation === 270);
  const [ready] = await app.db
    .update(schema.assets)
    .set({
      status: 'ready',
      mime: canonicalMime(current.kind, sniff),
      sizeBytes: stat.sizeBytes,
      durationSec: probed && (current.kind === 'video' || current.kind === 'audio') ? probed.durationSec : null,
      width: probed ? (rotated ? probed.height : probed.width) : null,
      height: probed ? (rotated ? probed.width : probed.height) : null,
      fps: probed?.fps ?? null,
      hasAudio: probed ? probed.hasAudio : null,
      thumbnailKey,
      meta: { ...(current.meta ?? {}), sniffedMime: sniff.mime, declaredMime: current.mime, ...(probed ? { probe: { ...probed } } : {}) },
    })
    .where(eq(schema.assets.id, current.id))
    .returning();
  await track(app.db, ctx.userId, 'asset_uploaded', { kind: current.kind, sizeBytes: stat.sizeBytes, durationSec: probed?.durationSec ?? null, teamId: ctx.teamId }, { ts: app.now() }).catch(
    (err: unknown) => app.log.warn({ err }, 'analytics asset_uploaded failed'),
  );
  return ready!;
}

// ---------------------------------------------------------------------------------------------
// List / delete / references
// ---------------------------------------------------------------------------------------------

export async function listAssets(
  app: FastifyInstance,
  ctx: OwnerContext,
  q: { kind?: AssetKind; cursor?: string; limit: number },
): Promise<{ items: AssetRow[]; nextCursor: string | null }> {
  const cursor = decodeCursor(q.cursor);
  const rows = await app.db
    .select()
    .from(schema.assets)
    .where(
      and(
        ownerWhere(ctx, schema.assets),
        isNull(schema.assets.deletedAt),
        ne(schema.assets.status, 'deleted'),
        q.kind ? eq(schema.assets.kind, q.kind) : undefined,
        beforeCursor(cursor, schema.assets.createdAt, schema.assets.id),
      ),
    )
    .orderBy(desc(schema.assets.createdAt), desc(schema.assets.id))
    .limit(q.limit + 1);
  return page(rows, q.limit, (r) => encodeCursor(r));
}

/** Live projects whose current version references the asset. */
export async function projectsUsingAsset(db: DbOrTx, asset: AssetRow): Promise<{ id: string; title: string }[]> {
  const needle = `%"${asset.id}"%`;
  return db
    .select({ id: schema.projects.id, title: schema.projects.title })
    .from(schema.projects)
    .innerJoin(schema.projectVersions, eq(schema.projectVersions.id, schema.projects.currentVersionId))
    .where(
      and(
        isNull(schema.projects.deletedAt),
        asset.teamId ? eq(schema.projects.teamId, asset.teamId) : and(eq(schema.projects.userId, asset.userId ?? ''), isNull(schema.projects.teamId)),
        sql`${schema.projectVersions.doc}::text LIKE ${needle}`,
      ),
    )
    .limit(20);
}

/** Soft-delete an asset and remove its objects. Refuses when projects still use it unless `force`. */
export async function deleteAsset(app: FastifyInstance, asset: AssetRow, opts: { force?: boolean } = {}): Promise<void> {
  if (!opts.force) {
    const users = await projectsUsingAsset(app.db, asset);
    if (users.length) {
      throw new AppError('CONFLICT', {
        messageFa: `این فایل در ${fa(users.length)} پروژه استفاده شده است؛ ابتدا آن را از پروژه‌ها حذف کنید.`,
        details: { projects: users },
      });
    }
  }
  await app.db.update(schema.assets).set({ status: 'deleted', deletedAt: app.now() }).where(eq(schema.assets.id, asset.id));
  for (const key of [asset.storageKey, asset.thumbnailKey]) {
    if (key) await app.storage.deleteObject(key).catch((err: unknown) => app.log.warn({ err, key }, 'asset object delete failed'));
  }
}

/** Signed playback/thumbnail URLs for many assets the user may read (editor preview). */
export async function resolveAssetUrls(
  app: FastifyInstance,
  userId: string,
  ids: string[],
): Promise<Record<string, { url: string | null; thumbnailUrl: string | null; mime: string; kind: AssetKind; durationSec: number | null; width: number | null; height: number | null }>> {
  const valid = [...new Set(ids.filter(isUuid))];
  if (!valid.length) return {};
  const rows = await app.db
    .select()
    .from(schema.assets)
    .where(and(inArray(schema.assets.id, valid), isNull(schema.assets.deletedAt), eq(schema.assets.status, 'ready')));
  const out: Awaited<ReturnType<typeof resolveAssetUrls>> = {};
  const teamAccess = new Map<string, boolean>();
  for (const row of rows) {
    let ok = false;
    if (row.ownerType === 'system') ok = true;
    else if (row.ownerType === 'team' && row.teamId) {
      if (!teamAccess.has(row.teamId)) {
        teamAccess.set(
          row.teamId,
          await assertResourceAccess(app.db, userId, row, 'projects.view').then(
            () => true,
            () => false,
          ),
        );
      }
      ok = teamAccess.get(row.teamId)!;
    } else ok = row.userId === userId;
    if (!ok) continue;
    out[row.id] = {
      url: await signedUrl(app, row.storageKey),
      thumbnailUrl: await signedUrl(app, row.thumbnailKey),
      mime: row.mime,
      kind: row.kind,
      durationSec: row.durationSec,
      width: row.width,
      height: row.height,
    };
  }
  return out;
}
