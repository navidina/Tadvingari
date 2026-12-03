import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { credit, getBalance, getOrCreateWallet, reserve } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { closeQueues, closeRedis, createRedis, type JobPayload, type Redis, type TadvJob } from '@tadvingari/queue';
import { synthTestVideo } from '@tadvingari/renderer';
import { estimateTokens, loadEnv, tokenOpForJobType, type Env, type JobType, type PlanId, type ProjectDoc } from '@tadvingari/shared';
import { LocalDiskStorage } from '@tadvingari/storage';
import { createWorkerRuntime, runJob, type RunOutcome, type WorkerRuntimeWithBilling } from '../src/index';
import { storeAsset, type AssetRow } from '../src/lib/assets';
import { createProject } from '../src/lib/projects';

export const BROWSER =
  process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
export const HAS_BROWSER = existsSync(BROWSER);

export interface Harness {
  tdb: TestDatabase;
  env: Env;
  redis: Redis;
  runtime: WorkerRuntimeWithBilling;
  storage: LocalDiskStorage;
  prefix: string;
  /** Scratch dir for fixture media. */
  dir: string;
  close(): Promise<void>;
}

/** Fresh seeded Postgres DB + local-disk storage + local Redis (unique queue prefix) + mock AI + real renderer. */
export async function createHarness(name: string, envOverrides: Record<string, string> = {}): Promise<Harness> {
  const tdb = await createTestDatabase(name, { seed: true });
  const dir = await mkdtemp(path.join(tmpdir(), `tadvtest-${name}-`));
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: tdb.url,
    HYPERFRAMES_BROWSER_PATH: BROWSER,
    RENDER_WORKDIR: path.join(dir, 'renders'),
    RENDER_TIMEOUT_SEC: '600',
    // Fixture servers (product pages, webhooks) listen on 127.0.0.1.
    ALLOW_PRIVATE_FETCH: 'true',
    ...envOverrides,
  });
  const redis = createRedis(env.REDIS_URL);
  const storage = new LocalDiskStorage({ rootDir: path.join(dir, 'storage'), publicBaseUrl: 'http://127.0.0.1:1', secret: 'test-secret' });
  const prefix = `tw-${name}-${randomUUID().slice(0, 8)}`;
  const runtime = createWorkerRuntime({ env, db: tdb.db, redis, storage, log: pino({ level: 'silent' }), queuePrefix: prefix, cancelPollMs: 200 });
  return {
    tdb,
    env,
    redis,
    runtime,
    storage,
    prefix,
    dir,
    async close() {
      await closeQueues(redis).catch(() => undefined);
      const keys = await redis.keys(`${prefix}:*`).catch(() => [] as string[]);
      if (keys.length) await redis.del(...keys).catch(() => undefined);
      await closeRedis(redis);
      await tdb.drop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export interface TestUser {
  id: string;
  walletId: string;
}

let phoneSeq = 0;
/** A user on `plan` with `tokens` purchased tokens in a personal wallet. */
export async function createUser(h: Harness, opts: { plan?: PlanId; tokens?: number } = {}): Promise<TestUser> {
  phoneSeq += 1;
  const phone = `0912${String(phoneSeq).padStart(7, '0')}`;
  const [u] = await h.tdb.db.insert(schema.users).values({ phone, plan: opts.plan ?? 'free', name: 'کاربر آزمایشی' }).returning();
  const wallet = await getOrCreateWallet(h.tdb.db, { type: 'user', userId: u!.id });
  if (opts.tokens) await credit(h.tdb.db, { walletId: wallet.id, amount: opts.tokens, source: 'purchase', refType: 'test', refId: randomUUID() });
  return { id: u!.id, walletId: wallet.id };
}

export async function balanceOf(h: Harness, walletId: string) {
  return getBalance(h.tdb.db, walletId, { sweep: false });
}

/** Upload a local fixture file as a ready `upload` asset of the user. */
export async function uploadAsset(h: Harness, user: TestUser, file: string, kind: AssetRow['kind'], mime: string): Promise<AssetRow> {
  return storeAsset(h.runtime, { owner: { userId: user.id, teamId: null }, kind, source: 'upload', file, filename: path.basename(file), mime });
}

/** Synthetic test video: testsrc2 + 440 Hz tone, silent in `silentRanges`. */
export async function makeVideo(h: Harness, name: string, durationSec: number, silentRanges: [number, number][] = [], size = { width: 640, height: 360 }): Promise<string> {
  return synthTestVideo(path.join(h.dir, `${name}.mp4`), { durationSec, ...size, silentRanges: silentRanges.map(([start, end]) => ({ start, end })) });
}

export async function createUserProject(h: Harness, user: TestUser, doc: ProjectDoc, title = 'پروژهٔ آزمایشی') {
  return createProject(h.tdb.db, { userId: user.id, teamId: null }, { title, doc, label: 'test' });
}

export interface CreatedJob<T extends JobType> {
  payload: JobPayload<T>;
  reservationId: string | null;
  reserved: number;
}

/**
 * Insert a `jobs` row like the API does (estimate → reservation on the user's wallet) and return
 * the queue payload. `reserved` overrides the estimate; 0 → no reservation.
 */
export async function createJob<T extends JobType>(
  h: Harness,
  user: TestUser | null,
  type: T,
  input: Record<string, unknown>,
  opts: { reserved?: number; estimate?: { seconds?: number; count?: number }; projectId?: string | null } = {},
): Promise<CreatedJob<T>> {
  const jobId = randomUUID();
  const reserved = opts.reserved ?? (type === 'render' ? 0 : estimateTokens(tokenOpForJobType(type), opts.estimate ?? {}));
  let reservationId: string | null = null;
  if (user && reserved > 0) {
    reservationId = (await reserve(h.tdb.db, { walletId: user.walletId, amount: reserved, op: tokenOpForJobType(type), jobId, userId: user.id })).id;
  }
  await h.tdb.db.insert(schema.jobs).values({
    id: jobId,
    type,
    queue: type === 'render' ? 'render' : 'ai',
    status: 'queued',
    userId: user?.id ?? null,
    projectId: opts.projectId ?? null,
    input,
    tokensReserved: reserved,
    reservationId,
    walletId: user && reservationId ? user.walletId : null,
  });
  return {
    reserved,
    reservationId,
    payload: {
      jobId,
      type,
      input: input as JobPayload<T>['input'],
      userId: user?.id ?? null,
      teamId: null,
      projectId: opts.projectId ?? null,
      walletId: user && reservationId ? user.walletId : null,
      reservationId,
      requestedAt: new Date().toISOString(),
    },
  };
}

/** Minimal BullMQ job stand-in for calling `runJob` directly (single attempt unless given). */
export function fakeJob(payload: JobPayload, attempts = 1, attemptsMade = 0): TadvJob {
  return {
    id: payload.jobId,
    data: payload,
    attemptsMade,
    opts: { attempts },
    updateProgress: async () => undefined,
    moveToDelayed: async () => undefined,
  } as unknown as TadvJob;
}

export interface RunResult {
  outcome: RunOutcome | 'threw';
  error?: unknown;
  row: typeof schema.jobs.$inferSelect;
}

/** Run a job through the real runner (lifecycle + billing) and return the final row. */
export async function run(h: Harness, payload: JobPayload, attempts = 1): Promise<RunResult> {
  let outcome: RunResult['outcome'];
  let error: unknown;
  try {
    outcome = await runJob(h.runtime, fakeJob(payload, attempts));
  } catch (err) {
    outcome = 'threw';
    error = err;
  }
  const [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, payload.jobId));
  return { outcome, error, row: row! };
}

export async function reservationRow(h: Harness, id: string) {
  const [row] = await h.tdb.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, id));
  return row!;
}

export async function assetRow(h: Harness, id: string) {
  const [row] = await h.tdb.db.select().from(schema.assets).where(eq(schema.assets.id, id));
  return row!;
}

/** Absolute path of an asset's stored object. */
export function assetPath(h: Harness, asset: Pick<AssetRow, 'storageKey'>): string {
  return h.storage.localPath(asset.storageKey);
}
