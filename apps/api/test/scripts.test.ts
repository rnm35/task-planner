import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { inject, it, expect } from "vitest";

/*
 * The database scripts run as their own processes in deployment (a release step or a one-shot
 * container), with only the environment they are given. Each is run here the same way: a child
 * process, from a folder without a .env (from inside the repo, the root .env would fill in
 * whatever is missing), with nothing but DATABASE_URL.
 */
const run = promisify(execFile);
const apiDir = path.resolve(import.meta.dirname, "..");
const tsxCli = path.join(apiDir, "node_modules", "tsx", "dist", "cli.mjs");

async function runScript(script: string): Promise<string> {
  const cwd = await mkdtemp(path.join(tmpdir(), "taskplanner-script-"));
  try {
    const { stdout } = await run(process.execPath, [tsxCli, path.join(apiDir, script)], {
      cwd,
      env: { PATH: process.env.PATH, DATABASE_URL: inject("databaseUrl") },
      timeout: 60_000,
    });
    return stdout;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// Regression: migrate.ts validated the whole API configuration, so the migration container in
// docker compose (given only DATABASE_URL, rightly: it has no use for the auth secret) failed
// with "AUTH_SECRET: expected string". Migrations are already applied here, so this is a no-op
// run, which is the case on every deploy without a schema change.
it("applies migrations with only DATABASE_URL set", async () => {
  expect(await runScript("src/db/migrate.ts")).toContain("Migrations applied");
}, 90_000);
