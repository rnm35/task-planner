import { buildApp } from "./app";
import { createAuth } from "./auth";
import { loadConfig, loadDotEnv } from "./config";
import { createDatabase } from "./db/client";
import { emailSenderFromConfig, emailsSettled } from "./email";

loadDotEnv();
const config = loadConfig();
const { db, pool } = createDatabase(config.DATABASE_URL);
const auth = createAuth(db, config, emailSenderFromConfig(config));

const app = await buildApp({ config, db, pool, auth });

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close the
// database pool. Platforms send SIGTERM before killing a container.
let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "shutting down");
  await app.close();
  await emailsSettled(); // queued emails may still need the database (send throttle)
  await pool.end();
  process.exit(0);
}
process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

await app.listen({ host: config.HOST, port: config.PORT });
if (config.NODE_ENV === "production" && config.ALLOW_CONSOLE_EMAIL) {
  app.log.warn("ALLOW_CONSOLE_EMAIL is set: emails are printed to this log, not sent");
}
