import type { TestProject } from "vitest/node";
import { runMigrations } from "../src/db/migrate";
import { startEmbeddedPostgres } from "../scripts/embedded-postgres";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/**
 * Runs once before the integration tests: provides a migrated, empty database.
 * - TEST_DATABASE_URL set (CI service container, docker compose): use it as is.
 * - Otherwise: start an embedded Postgres in a temp directory and remove it afterwards.
 * Migrations run through the same code path as production deploys.
 */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    await runMigrations(external);
    project.provide("databaseUrl", external);
    return;
  }

  const postgres = await startEmbeddedPostgres();
  await postgres.createDatabase("taskplanner_test");
  const url = postgres.url("taskplanner_test");
  await runMigrations(url);
  project.provide("databaseUrl", url);

  return async () => {
    await postgres.stop();
  };
}
