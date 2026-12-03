import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, stat as fsStat } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, isNull, schema, type DbOrTx } from '@tadvingari/db';
import { makeThumbnail, probe, type MediaProbe } from '@tadvingari/renderer';
import { AppError, isUuid, type AssetKind } from '@tadvingari/shared';
import { assetOriginalKey, assetThumbnailKey, ownerKey, type ObjectStorage } from '@tadvingari/storage';
import type { WorkerRuntime } from '../types';
import { ownerOf, type JobOwner } from './owner';

export type AssetRow = typeof schema.assets.$inferSelect;
export type AssetSource = 'upload' | 'generated' | 'render' | 'system';

const NOT_FOUND_FA = 'فایل موردنظر پیدا نشد یا هنوز آماده نیست.';

/** True when the job owner may read the asset (own, own team's, or a system asset). Ownerless jobs (internal) see all. */
export function canReadAsset(owner: JobOwner, asset: Pick<AssetRow, 'ownerType' | 'userId' | 'teamId'>): boolean {
  if (asset.ownerType === 'system') return true;
  if (!owner.userId && !owner.teamId) return true;
  if (owner.teamId) return asset.teamId === owner.teamId;
  return asset.teamId === null && asset.userId === owner.userId;
}

/** Load a ready asset the job owner may use; 404 AppError otherwise (non-retryable). */
export async function loadAsset(db: DbOrTx, owner: JobOwner, assetId: string, kinds?: readonly AssetKind[]): Promise<AssetRow> {
  if (!isUuid(assetId)) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA, details: { assetId } });
  const [row] = await db
    .select()
    .from(schema.assets)
    .where(and(eq(schema.assets.id, assetId), isNull(schema.assets.deletedAt)))
    .limit(1);
  if (!row || row.status !== 'ready' || !canReadAsset(owner, row)) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA, details: { assetId } });
  if (kinds && !kinds.includes(row.kind)) {
    throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'نوع این فایل برای این عملیات مناسب نیست.', details: { assetId, kind: row.kind, expected: kinds } });
  }
  return row;
}

/** Load several assets at once (all must exist and be readable). */
export async function loadAssets(db: DbOrTx, owner: JobOwner, ids: readonly string[]): Promise<Map<string, AssetRow>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, AssetRow>();
  if (!unique.length) return out;
  const bad = unique.find((id) => !isUuid(id));
  if (bad) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA, details: { assetId: bad } });
  const rows = await db
    .select()
    .from(schema.assets)
    .where(and(inArray(schema.assets.id, unique), isNull(schema.assets.deletedAt)));
  for (const r of rows) if (r.status === 'ready' && canReadAsset(owner, r)) out.set(r.id, r);
  const missing = unique.filter((id) => !out.has(id));
  if (missing.length) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA, details: { assetIds: missing } });
  return out;
}

function extOf(row: Pick<AssetRow, 'filename' | 'storageKey'>): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(row.storageKey) ?? /\.([a-z0-9]{1,8})$/i.exec(row.filename);
  return (m?.[1] ?? 'bin').toLowerCase();
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Local file path of an asset: the object itself for the local-disk driver (no copy), otherwise a
 * download into `dir`.
 */
export async function assetFile(storage: ObjectStorage, asset: Pick<AssetRow, 'id' | 'storageKey' | 'filename'>, dir: string): Promise<string> {
  if (storage.localPath) {
    const p = storage.localPath(asset.storageKey);
    if (await exists(p)) return p;
  }
  await mkdir(dir, { recursive: true });
  const dest = path.join(dir, `${asset.id}.${extOf(asset)}`);
  if (await exists(dest)) return dest;
  try {
    return await storage.downloadToFile(asset.storageKey, dest);
  } catch (err) {
    throw new AppError('NOT_FOUND', { messageFa: 'فایل در فضای ذخیره‌سازی پیدا نشد.', details: { assetId: asset.id }, cause: err });
  }
}

export interface StoreAssetInput {
  owner: JobOwner;
  kind: AssetKind;
  source: AssetSource;
  /** Local file to upload. */
  file: string;
  filename: string;
  mime: string;
  /** Object key override (default: assets/<owner>/<id>/original.<ext>). */
  storageKey?: (assetId: string, ownerKey: string) => string;
  meta?: Record<string, unknown>;
  /** Make a 480px jpg thumbnail (video/image/logo; default true for those kinds). */
  thumbnail?: boolean;
  /** Probe info when already known. */
  probed?: MediaProbe | null;
}

/**
 * Upload a local file as a new `ready` asset: probes media, stores a thumbnail for visual kinds and
 * inserts the `assets` row. The returned row is what processors put in their output.
 */
export async function storeAsset(runtime: Pick<WorkerRuntime, 'db' | 'storage' | 'log'>, input: StoreAssetInput): Promise<AssetRow> {
  const id = randomUUID();
  const ok = ownerKey({ userId: input.owner.userId, teamId: input.owner.teamId });
  const key = input.storageKey ? input.storageKey(id, ok) : assetOriginalKey(ok, id, input.filename);
  const size = (await fsStat(input.file)).size;
  const timed = input.kind === 'video' || input.kind === 'audio';
  const visual = input.kind === 'video' || input.kind === 'image' || input.kind === 'logo';
  let probed: MediaProbe | null = input.probed ?? null;
  if (!probed && (timed || visual) && input.mime !== 'image/svg+xml') {
    probed = await probe(input.file).catch((err: unknown) => {
      if (timed) throw err;
      return null;
    });
  }
  await runtime.storage.putObject(key, createReadStream(input.file), { contentType: input.mime, filename: input.filename });
  let thumbnailKey: string | null = null;
  if (visual && (input.thumbnail ?? true) && probed) {
    const thumb = `${input.file}.thumb.jpg`;
    try {
      await makeThumbnail(input.file, thumb, { atSec: input.kind === 'video' ? Math.min(1, probed.durationSec * 0.1) : 0, width: 480 });
      thumbnailKey = assetThumbnailKey(ok, id);
      await runtime.storage.putObject(thumbnailKey, createReadStream(thumb), { contentType: 'image/jpeg', cacheControl: 'private, max-age=86400' });
    } catch (err) {
      runtime.log.warn({ err, assetId: id }, 'thumbnail generation failed');
      thumbnailKey = null;
    }
  }
  const owner = ownerOf(input.owner);
  const [row] = await runtime.db
    .insert(schema.assets)
    .values({
      id,
      ownerType: owner.teamId ? 'team' : owner.userId ? 'user' : 'system',
      userId: owner.userId,
      teamId: owner.teamId,
      kind: input.kind,
      status: 'ready',
      source: input.source,
      storageKey: key,
      filename: input.filename,
      mime: input.mime,
      sizeBytes: size,
      durationSec: probed && timed ? probed.durationSec : null,
      width: probed?.width ?? null,
      height: probed?.height ?? null,
      fps: probed?.fps ?? null,
      hasAudio: probed ? probed.hasAudio : null,
      thumbnailKey,
      meta: { ...(input.meta ?? {}), ...(probed ? { probe: { ...probed } } : {}) },
    })
    .returning();
  return row!;
}
