import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, asc, desc, eq, gte, ilike, lte, or, schema, sql } from '@tadvingari/db';
import { probe } from '@tadvingari/renderer';
import { AppError, normalizePersian, type PlanEntitlements } from '@tadvingari/shared';
import { systemMusicKey } from '@tadvingari/storage';
import { signedUrl } from './assets';
import { readHead, sniffBuffer } from './sniff';

/*
 * Royalty-free music & SFX library (system assets). Everyone can browse and use it; only admins add
 * tracks, and every track must carry its licence so we can prove the right to use it.
 */

export type MusicRow = typeof schema.musicTracks.$inferSelect;

export const MOOD_LABELS_FA: Record<string, string> = {
  happy: 'شاد',
  calm: 'آرام',
  energetic: 'پرانرژی',
  focus: 'تمرکز',
  inspiring: 'انگیزشی',
  epic: 'حماسی',
  sad: 'غمگین',
  romantic: 'عاشقانه',
  transition: 'ترنزیشن',
  ui: 'رابط کاربری',
  shop: 'فروشگاهی',
  notification: 'اعلان',
};

export const MUSIC_KINDS = ['music', 'sfx'] as const;

export const musicListQuerySchema = z.object({
  kind: z.enum(MUSIC_KINDS).optional(),
  mood: z.string().max(40).optional(),
  genre: z.string().max(40).optional(),
  bpmMin: z.coerce.number().int().min(20).max(300).optional(),
  bpmMax: z.coerce.number().int().min(20).max(300).optional(),
  maxDurationSec: z.coerce.number().positive().optional(),
  tag: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
  premium: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(['title', 'bpm', 'duration', 'newest']).default('title'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type MusicListQuery = z.output<typeof musicListQuerySchema>;

const slugSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'lowercase letters, digits and dashes');
const csv = z
  .union([z.array(z.string()), z.string()])
  .transform((v) => (Array.isArray(v) ? v : v.split(/[,،]/)).map((s) => s.trim()).filter(Boolean).slice(0, 20));

/** Metadata of an uploaded track (multipart fields or JSON). `license` is mandatory. */
export const musicMetaSchema = z.object({
  title: z.string().trim().min(1).max(120),
  titleFa: z.string().trim().max(120).optional(),
  artist: z.string().trim().min(1).max(120),
  kind: z.enum(MUSIC_KINDS).default('music'),
  license: z.string().trim().min(2).max(120),
  licenseUrl: z.url().max(500).optional(),
  attribution: z.string().trim().max(500).optional(),
  mood: z.string().trim().max(40).optional(),
  genre: z.string().trim().max(40).optional(),
  bpm: z.coerce.number().int().min(20).max(300).optional(),
  tags: csv.default([]),
  premium: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(false),
  slug: slugSchema.optional(),
});
export type MusicMeta = z.output<typeof musicMetaSchema>;

export const musicPatchSchema = musicMetaSchema.omit({ slug: true }).partial().extend({ active: z.boolean().optional() });

export interface MusicView {
  id: string;
  slug: string;
  title: string;
  titleFa: string | null;
  artist: string;
  kind: 'music' | 'sfx';
  mood: string | null;
  moodLabelFa: string | null;
  genre: string | null;
  bpm: number | null;
  durationSec: number | null;
  tags: string[];
  premium: boolean;
  locked: boolean;
  license: string;
  licenseUrl: string | null;
  attribution: string | null;
  /** Asset id to put on an audio clip (null until the file is ingested). */
  assetId: string | null;
  previewUrl: string | null;
  active: boolean;
}

export async function musicToView(app: FastifyInstance, row: MusicRow, entitlements: PlanEntitlements | null): Promise<MusicView> {
  let previewUrl: string | null = null;
  if (row.assetId) {
    const [asset] = await app.db
      .select({ key: schema.assets.storageKey, status: schema.assets.status })
      .from(schema.assets)
      .where(eq(schema.assets.id, row.assetId));
    if (asset?.status === 'ready') previewUrl = await signedUrl(app, asset.key);
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    titleFa: row.titleFa,
    artist: row.artist,
    kind: row.kind,
    mood: row.mood,
    moodLabelFa: row.mood ? (MOOD_LABELS_FA[row.mood] ?? null) : null,
    genre: row.genre,
    bpm: row.bpm,
    durationSec: row.durationSec,
    tags: row.tags,
    premium: row.premium,
    locked: row.premium && !(entitlements?.premiumTemplates ?? false),
    license: row.license,
    licenseUrl: row.licenseUrl,
    attribution: row.attribution,
    assetId: row.assetId,
    previewUrl,
    active: row.active,
  };
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listMusic(app: FastifyInstance, q: MusicListQuery, opts: { includeInactive?: boolean } = {}): Promise<{ items: MusicRow[]; total: number }> {
  const t = schema.musicTracks;
  const search = q.q ? normalizePersian(q.q.trim()) : '';
  const like = search ? `%${escapeLike(search)}%` : '';
  const where = and(
    opts.includeInactive ? undefined : eq(t.active, true),
    q.kind ? eq(t.kind, q.kind) : undefined,
    q.mood ? eq(t.mood, q.mood) : undefined,
    q.genre ? eq(t.genre, q.genre) : undefined,
    q.bpmMin !== undefined ? gte(t.bpm, q.bpmMin) : undefined,
    q.bpmMax !== undefined ? lte(t.bpm, q.bpmMax) : undefined,
    q.maxDurationSec !== undefined ? lte(t.durationSec, q.maxDurationSec) : undefined,
    q.premium !== undefined ? eq(t.premium, q.premium) : undefined,
    q.tag ? sql`${normalizePersian(q.tag.trim())} = ANY(${t.tags})` : undefined,
    like ? or(ilike(t.title, like), ilike(t.titleFa, like), ilike(t.artist, like), ilike(t.genre, like), sql`array_to_string(${t.tags}, ' ') ILIKE ${like}`) : undefined,
  );
  const order =
    q.sort === 'bpm' ? [asc(t.bpm), asc(t.id)] : q.sort === 'duration' ? [asc(t.durationSec), asc(t.id)] : q.sort === 'newest' ? [desc(t.createdAt), asc(t.id)] : [asc(t.title), asc(t.id)];
  const [count] = await app.db.select({ n: sql<number>`count(*)::int` }).from(t).where(where);
  const items = await app.db.select().from(t).where(where).orderBy(...order).limit(q.limit).offset(q.offset);
  return { items, total: count?.n ?? 0 };
}

/** Moods and genres present in the active library (for filter chips). */
export async function musicFacets(app: FastifyInstance): Promise<{ moods: { key: string; labelFa: string | null; count: number }[]; genres: { key: string; count: number }[] }> {
  const t = schema.musicTracks;
  const moods = await app.db
    .select({ key: t.mood, count: sql<number>`count(*)::int` })
    .from(t)
    .where(and(eq(t.active, true), sql`${t.mood} IS NOT NULL`))
    .groupBy(t.mood)
    .orderBy(desc(sql`count(*)`));
  const genres = await app.db
    .select({ key: t.genre, count: sql<number>`count(*)::int` })
    .from(t)
    .where(and(eq(t.active, true), sql`${t.genre} IS NOT NULL`))
    .groupBy(t.genre)
    .orderBy(desc(sql`count(*)`));
  return {
    moods: moods.map((m) => ({ key: m.key!, labelFa: MOOD_LABELS_FA[m.key!] ?? null, count: m.count })),
    genres: genres.map((g) => ({ key: g.key!, count: g.count })),
  };
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'track'}-${randomBytes(3).toString('hex')}`;
}

const AUDIO_EXT: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'video/mp4': 'm4a', 'video/webm': 'webm' };

/**
 * Ingest an audio file (already on local disk) as a system asset: sniff, probe, upload to
 * `system/music/<slug>.<ext>`. Returns the asset row.
 */
/** What ingesting a system audio file needs (a Fastify app satisfies it; so do CLI scripts). */
export type SystemAudioDeps = Pick<FastifyInstance, 'db' | 'storage' | 'now'>;

export async function ingestSystemAudio(app: SystemAudioDeps, file: string, slug: string, filename: string): Promise<typeof schema.assets.$inferSelect> {
  const sniff = sniffBuffer(await readHead(createReadStream(file)));
  if (!sniff || !(sniff.family === 'audio' || sniff.mime === 'video/mp4' || sniff.mime === 'video/webm')) {
    throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'فایل صوتی معتبر نیست (mp3، wav، ogg، aac یا m4a).', details: { detected: sniff?.mime ?? null } });
  }
  let probed;
  try {
    probed = await probe(file);
  } catch {
    throw new AppError('MEDIA_UNREADABLE');
  }
  if (!probed.hasAudio) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل صدا ندارد.' });
  const ext = AUDIO_EXT[sniff.mime] ?? 'mp3';
  const mime = sniff.family === 'audio' ? sniff.mime : 'audio/mp4';
  const key = systemMusicKey(slug, ext);
  const stored = await app.storage.putObject(key, createReadStream(file), { contentType: mime, cacheControl: 'public, max-age=86400', filename });
  const [asset] = await app.db
    .insert(schema.assets)
    .values({
      id: randomUUID(),
      ownerType: 'system',
      userId: null,
      teamId: null,
      kind: 'audio',
      status: 'ready',
      source: 'system',
      storageKey: key,
      filename,
      mime,
      sizeBytes: stored.sizeBytes,
      durationSec: probed.durationSec,
      hasAudio: true,
      meta: { probe: { ...probed }, library: 'music' },
    })
    .onConflictDoUpdate({
      target: schema.assets.storageKey,
      set: { status: 'ready', mime, sizeBytes: stored.sizeBytes, durationSec: probed.durationSec, deletedAt: null, updatedAt: app.now() },
    })
    .returning();
  return asset!;
}

export async function createMusicTrack(app: FastifyInstance, meta: MusicMeta, file: string, filename: string): Promise<MusicRow> {
  const slug = meta.slug ?? slugify(meta.title);
  const [exists] = await app.db.select({ id: schema.musicTracks.id }).from(schema.musicTracks).where(eq(schema.musicTracks.slug, slug));
  if (exists) throw new AppError('ALREADY_EXISTS', { messageFa: 'آهنگی با این شناسه (slug) وجود دارد.', details: { slug } });
  const asset = await ingestSystemAudio(app, file, slug, filename);
  const { slug: _slug, ...rest } = meta;
  void _slug;
  const [row] = await app.db
    .insert(schema.musicTracks)
    .values({ ...rest, slug, assetId: asset.id, durationSec: asset.durationSec, tags: meta.tags.map((t) => normalizePersian(t)) })
    .returning();
  return row!;
}

export async function attachMusicFile(app: FastifyInstance, row: MusicRow, file: string, filename: string): Promise<MusicRow> {
  const asset = await ingestSystemAudio(app, file, row.slug, filename);
  const [updated] = await app.db
    .update(schema.musicTracks)
    .set({ assetId: asset.id, durationSec: asset.durationSec })
    .where(eq(schema.musicTracks.id, row.id))
    .returning();
  return updated!;
}
