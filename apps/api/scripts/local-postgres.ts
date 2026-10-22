import path from "node:path";
import { loadDotEnv } from "../src/config";
import { startEmbeddedPostgres } from "./embedded-postgres";

/*
 * `pnpm db:local`: runs a persistent local Postgres from the bundled binaries, for machines
 * without Docker. Uses the host, port, user, password and database name from DATABASE_URL and
 * keeps data in <repo>/.data/postgres. Stop with Ctrl+C. With Docker, use
 * `docker compose up -d db` instead.
 */
loadDotEnv();
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set (copy .env.example to .env)");

const url = new URL(databaseUrl);
const database = url.pathname.slice(1);
const postgres = await startEmbeddedPostgres({
  dataDir: path.resolve(import.meta.dirname, "../../../.data/postgres"),
  port: Number(url.port || 5432),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  persistent: true,
});

try {
  await postgres.createDatabase(database);
  console.info(`Created database "${database}"`);
} catch (error) {
  if (!String(error).includes("already exists")) throw error;
}
console.info(`Postgres listening on port ${url.port || 5432} (Ctrl+C to stop)`);

const stop = async () => {
  await postgres.stop();
  process.exit(0);
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
