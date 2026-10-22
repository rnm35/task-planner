import { buildApp } from "./app";
import { loadConfig, loadDotEnv } from "./config";
import { createDatabase } from "./db/client";
import { singleUserResolver } from "./http/actor";

loadDotEnv();
const config = loadConfig();
const { db, pool } = createDatabase(config.DATABASE_URL);

const app = await buildApp({
  config,
  db,
  resolveActor: singleUserResolver(db, config.SINGLE_USER_EMAIL),
});
app.log.warn(
  { email: config.SINGLE_USER_EMAIL },
  "Single-user mode: every request acts as this user (no authentication yet)",
);

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close the
// database pool. Platforms send SIGTERM before killing a container.
let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "shutting down");
  await app.close();
  await pool.end();
  process.exit(0);
}
process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

await app.listen({ host: config.HOST, port: config.PORT });
