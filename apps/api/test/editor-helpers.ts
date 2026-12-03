import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { credit, getOrCreateWallet } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { closeQueues, closeRedis, createRedis, getQueue, type Redis } from '@tadvingari/queue';
import { synthTestVideo } from '@tadvingari/renderer';
import { loadEnv, type Env, type PlanId, type TeamRole, type UserRole } from '@tadvingari/shared';
import { LocalDiskStorage } from '@tadvingari/storage';
import { buildApp, signAccessToken } from '../src/app';

/*
 * Harness for the editor areas (assets, projects, templates, jobs, ai, music, brandkits, files):
 * like `createTestApp` but with the real local-disk storage driver (signed /v1/files URLs, Range),
 * a connected Redis, a controllable clock and helpers for plans, wallets, teams and uploads.
 */

export interface EditorUser {
  id: string;
  role: UserRole;
  token: string;
  headers: { authorization: string };
}

export interface EditorTestApp {
  app: FastifyInstance;
  db: TestDatabase['db'];
  redis: Redis;
  storage: LocalDiskStorage;
  env: Env;
  queuePrefix: string;
  storageDir: string;
  clock: { now: Date | null };
  createUser(opts?: { role?: UserRole; plan?: PlanId }): Promise<EditorUser>;
  createTeam(owner: EditorUser, opts?: { plan?: PlanId; members?: { user: EditorUser; role: TeamRole }[] }): Promise<string>;
  creditTokens(owner: { userId?: string; teamId?: string }, amount: number): Promise<string>;
  /** Run the full upload flow (init → signed multipart POST → complete) and return the final response. */
  uploadFile(user: EditorUser, file: { data: Buffer; filename: string; mime: string; kind: string }, extraHeaders?: Record<string, string>): Promise<LightMyRequestResponse>;
  queueJob(type: 'render' | 'ai', id: string): ReturnType<ReturnType<typeof getQueue>['getJob']>;
  close(): Promise<void>;
}

let phoneSeq = 0;
function phone(): string {
  phoneSeq += 1;
  return `0912${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}${String(phoneSeq % 10000).padStart(4, '0')}`;
}

/** Multipart body with one file field (and optional text fields before it). */
export function multipartBody(file: { field?: string; filename: string; mime: string; data: Buffer }, fields: Record<string, string> = {}): { body: Buffer; contentType: string } {
  const boundary = `----tadv${randomBytes(8).toString('hex')}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? 'file'}"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
    ),
  );
  parts.push(file.data);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Path + query of an absolute URL (for app.inject). */
export function pathOf(url: string): string {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
}

const videoCache = new Map<string, Promise<Buffer>>();

/** A small synthetic H.264/AAC mp4 (ffmpeg testsrc2 + sine), cached per spec. */
export function testVideo(durationSec: number, width = 180, height = 320, opts: { toneHz?: number; fps?: number } = {}): Promise<Buffer> {
  const key = `${durationSec}:${width}x${height}:${opts.toneHz ?? 440}:${opts.fps ?? 30}`;
  let p = videoCache.get(key);
  if (!p) {
    p = (async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'tadv-testvid-'));
      try {
        const out = path.join(dir, 'v.mp4');
        await synthTestVideo(out, { durationSec, width, height, fps: opts.fps ?? 30, toneHz: opts.toneHz });
        const { readFile } = await import('node:fs/promises');
        return await readFile(out);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    })();
    videoCache.set(key, p);
  }
  return p;
}

export async function createEditorTestApp(prefix: string, opts: { env?: Record<string, string> } = {}): Promise<EditorTestApp> {
  const tdb = await createTestDatabase(`ed_${prefix}`, { seed: true });
  const storageDir = await mkdtemp(path.join(tmpdir(), `tadv-storage-${prefix}-`));
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: tdb.url,
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: storageDir,
    PUBLIC_BASE_URL: 'http://api.test',
    ...opts.env,
  });
  const redis = createRedis(env.REDIS_URL);
  const clock: { now: Date | null } = { now: null };
  const storage = new LocalDiskStorage({ rootDir: storageDir, publicBaseUrl: env.PUBLIC_BASE_URL, secret: env.JWT_SECRET, defaultTtlSec: env.SIGNED_URL_TTL_SEC, now: () => (clock.now ?? new Date()).getTime() });
  const queuePrefix = `test-ed-${prefix}-${randomUUID().slice(0, 8)}`;
  const app = buildApp({ env, db: tdb.db, redis, storage, queuePrefix, logger: false, now: () => clock.now ?? new Date() });
  await app.ready();

  const t: EditorTestApp = {
    app,
    db: tdb.db,
    redis,
    storage,
    env,
    queuePrefix,
    storageDir,
    clock,
    async createUser(o = {}) {
      const role = o.role ?? 'user';
      const [row] = await tdb.db.insert(schema.users).values({ phone: phone(), role, name: 'کاربر آزمایشی', plan: o.plan ?? 'free' }).returning();
      const token = await signAccessToken({ userId: row!.id, role }, { secret: env.JWT_SECRET, issuer: env.JWT_ISSUER, ttlSec: 3600 });
      return { id: row!.id, role, token, headers: { authorization: `Bearer ${token}` } };
    },
    async createTeam(owner, o = {}) {
      const [team] = await tdb.db.insert(schema.teams).values({ name: 'تیم آزمایشی', ownerId: owner.id, plan: o.plan ?? 'business' }).returning();
      await tdb.db.insert(schema.teamMembers).values({ teamId: team!.id, userId: owner.id, role: 'owner' });
      for (const m of o.members ?? []) await tdb.db.insert(schema.teamMembers).values({ teamId: team!.id, userId: m.user.id, role: m.role });
      return team!.id;
    },
    async creditTokens(owner, amount) {
      const wallet = await getOrCreateWallet(tdb.db, owner.teamId ? { type: 'team', teamId: owner.teamId } : { type: 'user', userId: owner.userId! });
      await credit(tdb.db, { walletId: wallet.id, amount, source: 'purchase', expiresAt: null });
      return wallet.id;
    },
    async uploadFile(user, file, extraHeaders = {}) {
      const headers = { ...user.headers, ...extraHeaders };
      const init = await app.inject({ method: 'POST', url: '/v1/assets', headers, payload: { kind: file.kind, filename: file.filename, mime: file.mime, sizeBytes: file.data.length } });
      if (init.statusCode !== 201) return init;
      const { asset, upload } = init.json() as { asset: { id: string }; upload: { url: string; method: string; fileField?: string } };
      const mp = multipartBody({ field: upload.fileField ?? 'file', filename: file.filename, mime: file.mime, data: file.data });
      const put = await app.inject({ method: upload.method as 'POST', url: pathOf(upload.url), headers: { 'content-type': mp.contentType }, payload: mp.body });
      if (put.statusCode !== 201 && put.statusCode !== 200) return put;
      return app.inject({ method: 'POST', url: `/v1/assets/${asset.id}/complete`, headers });
    },
    queueJob(type, id) {
      return getQueue(type, redis, { prefix: queuePrefix }).getJob(id);
    },
    async close() {
      await app.close();
      await closeQueues(redis);
      const keys = await redis.keys(`${queuePrefix}:*`);
      if (keys.length) await redis.del(...keys);
      await closeRedis(redis);
      await tdb.drop();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
  return t;
}

/** Set a user's cached plan (effective plan = max(subscription, cache)). */
export async function setUserPlan(db: TestDatabase['db'], userId: string, plan: PlanId): Promise<void> {
  await db.update(schema.users).set({ plan }).where(eq(schema.users.id, userId));
}
