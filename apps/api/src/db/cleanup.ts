import { pathToFileURL } from "node:url";
import { z } from "zod";
import { loadDotEnv } from "../config";
import { pruneActivity } from "../repositories/activity";
import { deleteExpiredDemoAccounts, pruneAbuseRecords } from "../repositories/demo";
import { ACTIVITY_RETENTION_DAYS } from "../services/activity";
import { createDatabase, type Db } from "./client";

/**
 * Housekeeping, meant to run nightly (a platform cron job running `node dist/cleanup.js`):
 * deletes expired demo accounts and the workspaces they leave without an owner, old
 * abuse-limit rows, and activity log entries past their retention. Safe to run at any time and
 * as often as you like; it only deletes what has expired. Demo starts also delete expired demo
 * accounts, so this mostly matters when nobody has started a demo for a while.
 */
export async function cleanup(db: Db) {
  const demo = await deleteExpiredDemoAccounts(db);
  const abuse = await pruneAbuseRecords(db);
  const activity = await pruneActivity(db, ACTIVITY_RETENTION_DAYS);
  return { ...demo, ...abuse, activity };
}

// Run as a script: `pnpm db:cleanup` or `node dist/cleanup.js`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadDotEnv();
  const env = z.object({ DATABASE_URL: z.url() }).parse(process.env);
  const { db, pool } = createDatabase(env.DATABASE_URL);
  try {
    const result = await cleanup(db);
    console.info(
      `Deleted ${result.users} expired demo accounts, ${result.workspaces} ownerless workspaces, ` +
        `${result.throttles} sign-in throttle rows, ${result.emails} email log rows and ` +
        `${result.activity} activity entries older than ${ACTIVITY_RETENTION_DAYS} days`,
    );
  } finally {
    await pool.end();
  }
}
