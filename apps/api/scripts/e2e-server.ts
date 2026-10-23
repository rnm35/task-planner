import { appendFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { buildApp } from "../src/app";
import { createAuth } from "../src/auth";
import { loadConfig } from "../src/config";
import { createDatabase } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import type { EmailSender } from "../src/email";
import { startEmbeddedPostgres } from "./embedded-postgres";

/*
 * The API for the browser end-to-end tests (apps/web/e2e). The real app, on a throwaway
 * embedded Postgres, with two test-only choices made here rather than in the app:
 * - emails are appended to a JSON-lines file (E2E_OUTBOX) the tests read links from, so
 *   sign-up and email confirmation run exactly as for a user;
 * - request limits are off, because one test run signs up many accounts from one address.
 * Never used outside the tests: it lives in scripts/, and the app itself has no such mode.
 */
const outbox = process.env.E2E_OUTBOX;
const port = Number(process.env.E2E_API_PORT ?? 3100);
const appOrigin = process.env.E2E_APP_ORIGIN ?? "http://localhost:5174";
if (!outbox) throw new Error("E2E_OUTBOX must be set");

await mkdir(path.dirname(outbox), { recursive: true });
await rm(outbox, { force: true });

const postgres = await startEmbeddedPostgres();
await postgres.createDatabase("taskplanner_e2e");
const databaseUrl = postgres.url("taskplanner_e2e");
await runMigrations(databaseUrl);

const config = loadConfig({
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: String(port),
  DATABASE_URL: databaseUrl,
  LOG_LEVEL: "warn",
  AUTH_SECRET: "e2e-only-secret-e2e-only-secret-e2e-only",
  APP_ORIGIN: appOrigin,
  RATE_LIMIT_ENABLED: "false",
});

const fileOutbox: EmailSender = {
  async send(message) {
    await appendFile(outbox, `${JSON.stringify(message)}\n`);
  },
};

const { db, pool } = createDatabase(databaseUrl);
const auth = createAuth(db, config, fileOutbox);
const app = await buildApp({ config, db, pool, auth });
await app.listen({ host: config.HOST, port: config.PORT });
console.info(`e2e API listening on ${config.PORT}`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  await pool.end();
  await postgres.stop();
  process.exit(0);
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
