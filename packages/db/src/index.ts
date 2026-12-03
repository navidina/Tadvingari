/**
 * @tadvingari/db — Drizzle schema + client. Node-only (never import from the web app).
 *
 *   import { createDb, schema, eq } from '@tadvingari/db';
 *   const db = createDb(env.DATABASE_URL);
 *   await db.select().from(schema.users).where(eq(schema.users.phone, '09120000000'));
 */
import * as schema from './schema/index';

export { schema };
export * from './schema/index';
export * from './client';
export { migrateDb, runMigrations, MIGRATIONS_DIR } from './migrate';
export { seedDatabase, SAMPLE_MUSIC, DEFAULT_PROVIDER_USD_COSTS, type SeedOptions, type SeedResult } from './seed';
// Re-export query helpers so consumers use the exact same drizzle-orm instance.
export { and, asc, between, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, not, notInArray, or, sql, sum } from 'drizzle-orm';
export type { InferInsertModel, InferSelectModel, SQL } from 'drizzle-orm';
