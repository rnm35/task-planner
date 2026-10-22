import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
/** A transaction handle; repositories accept either so callers can compose them in one transaction. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export interface Database {
  db: Db;
  pool: pg.Pool;
}

export function createDatabase(connectionString: string, options: pg.PoolConfig = {}): Database {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    // Fail fast rather than hang a request when the database is unreachable.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    ...options,
  });
  return { pool, db: drizzle(pool, { schema }) };
}
