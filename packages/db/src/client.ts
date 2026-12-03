import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index';

export type Schema = typeof schema;

/** Drizzle database bound to a `pg.Pool` (`db.$client`). */
export type Database = NodePgDatabase<Schema> & { $client: pg.Pool };

/** A transaction handle (same query API as `Database`). */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either a database or a transaction — accept this in services so callers can compose transactions. */
export type DbOrTx = Database | Transaction;

export interface CreateDbOptions {
  /** Max pool size (default 10). */
  max?: number;
  /** Log SQL to console (default false). */
  logger?: boolean;
  applicationName?: string;
}

// Return int8/numeric columns that drizzle doesn't map (e.g. raw `sql<number>` counts) as JS numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

/** Create a Drizzle client with its own connection pool. Close with `closeDb(db)`. */
export function createDb(url: string, options: CreateDbOptions = {}): Database {
  const pool = new pg.Pool({
    connectionString: url,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'tadvingari',
  });
  pool.on('error', (err) => {
    // Idle client errors (e.g. server restart) must not crash the process.
    console.error('[db] idle client error', err.message);
  });
  return drizzle(pool, { schema, logger: options.logger ?? false }) as Database;
}

/** Close the pool behind a database created with `createDb`. */
export async function closeDb(db: Database): Promise<void> {
  await db.$client.end();
}
