import path from "node:path";
import { pathToFileURL } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { z } from "zod";
import { loadDotEnv } from "../config";
import { createDatabase } from "./client";

/**
 * Applies pending SQL migrations from ./migrations, in order, inside a transaction, recording
 * them in drizzle.__drizzle_migrations. Already-applied migrations are skipped, so this is safe
 * to run on every deploy. The build copies the folder next to the bundled migrate.js, so the
 * same relative path works from source (tsx) and from dist (node).
 */
export const MIGRATIONS_FOLDER = path.join(import.meta.dirname, "migrations");

/**
 * Arbitrary, fixed key for the advisory lock below; any process migrating this database uses it.
 * (Advisory locks are per database, so other databases on the same server aren't affected.)
 */
const MIGRATION_LOCK_KEY = 726_412_009;

/**
 * Several processes may migrate at once: on Azure every new replica runs migrations in an init
 * container before it starts, and two replicas can start together. Drizzle's migrator doesn't
 * guard against that (two transactions creating the same table: the second fails), so the
 * whole run is serialised with a session-level advisory lock. Whoever waits gets the lock after
 * the first has committed, finds everything applied, and does nothing.
 *
 * The lock is held on its own connection (a pool of two: one for the lock, one for the
 * migrator), so it doesn't depend on which connection the migrator happens to use. If the
 * process dies, Postgres drops the session and the lock with it.
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, pool } = createDatabase(databaseUrl, { max: 2 });
  try {
    const lock = await pool.connect();
    try {
      await lock.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
      try {
        await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
      } finally {
        await lock.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
      }
    } finally {
      lock.release();
    }
  } finally {
    await pool.end();
  }
}

// Run as a script: `pnpm db:migrate` or `node dist/migrate.js`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  // Only what migrating needs, not the whole API configuration: the migration step (a release
  // command, or the one-shot container in docker compose) shouldn't need the auth secret or the
  // email settings, and shouldn't be given them.
  const env = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  await runMigrations(env.DATABASE_URL);
  console.info("Migrations applied");
}
