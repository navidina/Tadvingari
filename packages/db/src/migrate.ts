import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closeDb, createDb, type Database } from './client';

/** Absolute path of the generated SQL migrations folder. */
export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

/** Apply all pending migrations using an existing database handle. */
export async function migrateDb(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

/** Connect, apply pending migrations, disconnect. */
export async function runMigrations(url: string): Promise<void> {
  const db = createDb(url, { max: 1, applicationName: 'tadvingari-migrate' });
  try {
    await migrateDb(db);
  } finally {
    await closeDb(db);
  }
}
