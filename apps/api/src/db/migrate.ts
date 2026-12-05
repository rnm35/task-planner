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

export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, pool } = createDatabase(databaseUrl, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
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
