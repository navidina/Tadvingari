import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { closeDb, createDb, type Database } from './client';
import { migrateDb } from './migrate';
import { seedDatabase, type SeedOptions } from './seed';

/*
 * Test helper: every test file gets its own freshly-migrated database so engineers and parallel
 * vitest workers never collide. Requires a role with CREATEDB (scripts/dev-services.sh sets it).
 */

export const DEFAULT_TEST_DATABASE_URL = 'postgres://tadvingari:tadvingari@localhost:5432/tadvingari';

export interface TestDatabase {
  db: Database;
  /** Connection URL of the throwaway database. */
  url: string;
  name: string;
  /** Close the pool and drop the database. Idempotent. */
  drop(): Promise<void>;
}

export interface CreateTestDatabaseOptions {
  /** Base URL used to reach the server (default: TEST_DATABASE_URL, DATABASE_URL, or local default). */
  baseUrl?: string;
  /** Also run the seed (plans, packages, pricing config, admin, music). Default false. */
  seed?: boolean | SeedOptions;
}

function sanitizePrefix(prefix: string): string {
  const clean = prefix.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  return (clean || 'test').slice(0, 30);
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

async function adminQuery(baseUrl: string, sqlText: string): Promise<void> {
  const client = new pg.Client({ connectionString: withDatabase(baseUrl, 'postgres') });
  await client.connect();
  try {
    await client.query(sqlText);
  } finally {
    await client.end();
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isInsufficientPrivilege(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === '42501';
}

/**
 * `DROP DATABASE … WITH (FORCE)` terminates the other sessions in the database, which a
 * non-superuser role may only do for sessions of roles it belongs to. An autovacuum worker that
 * happens to be processing the freshly written database has no role, so FORCE fails with
 * "permission denied to terminate process" (42501). A plain DROP DATABASE asks autovacuum workers
 * to exit by itself, so fall back to it (our own pool is already closed), retrying briefly.
 */
export interface DropDatabaseOptions {
  /** Rounds of FORCE → plain DROP before giving up (default 5). */
  attempts?: number;
  /** Runs one statement against the `postgres` database (injectable for tests). */
  query?: (sqlText: string) => Promise<void>;
  /** Base delay between rounds in ms (default 200, grows linearly). */
  delayMs?: number;
}

export async function dropDatabase(baseUrl: string, name: string, options: DropDatabaseOptions = {}): Promise<void> {
  const { attempts = 5, delayMs = 200 } = options;
  const query = options.query ?? ((sqlText: string) => adminQuery(baseUrl, sqlText));
  const quoted = `"${name.replace(/"/g, '""')}"`;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(delayMs * i);
    try {
      await query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
      return;
    } catch (err) {
      if (!isInsufficientPrivilege(err)) throw err;
      lastErr = err;
    }
    try {
      // Signals autovacuum workers itself and waits for them; fails (55006) if a real session is left.
      await query(`DROP DATABASE IF EXISTS ${quoted}`);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

/** Create a uniquely-named database `t_<prefix>_<random>`, migrate it, and return a client. */
export async function createTestDatabase(prefix = 'test', options: CreateTestDatabaseOptions = {}): Promise<TestDatabase> {
  const baseUrl = options.baseUrl ?? process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  const name = `t_${sanitizePrefix(prefix)}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  await adminQuery(baseUrl, `CREATE DATABASE "${name}"`);
  const url = withDatabase(baseUrl, name);
  const db = createDb(url, { max: 5, applicationName: `test-${name}` });
  let dropped = false;
  const drop = async () => {
    if (dropped) return;
    dropped = true;
    await closeDb(db).catch(() => undefined);
    await dropDatabase(baseUrl, name);
  };
  try {
    await migrateDb(db);
    if (options.seed) await seedDatabase(db, options.seed === true ? {} : options.seed);
  } catch (err) {
    await drop();
    throw err;
  }
  return { db, url, name, drop };
}

/**
 * Drop leftover test databases older than `maxAgeMs` (from crashed runs).
 * Only touches databases whose name starts with `t_`.
 */
export async function dropStaleTestDatabases(maxAgeMs = 6 * 3600_000, baseUrl?: string): Promise<string[]> {
  const url = baseUrl ?? process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  const client = new pg.Client({ connectionString: withDatabase(url, 'postgres') });
  await client.connect();
  const dropped: string[] = [];
  try {
    const { rows } = await client.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 't\\_%'`);
    for (const { datname } of rows) {
      const m = /^t_.+_([0-9a-z]+)_[0-9a-f]{8}$/.exec(datname);
      if (!m) continue;
      const createdMs = parseInt(m[1]!, 36);
      if (Number.isFinite(createdMs) && Date.now() - createdMs > maxAgeMs) {
        await dropDatabase(url, datname);
        dropped.push(datname);
      }
    }
  } finally {
    await client.end();
  }
  return dropped;
}
