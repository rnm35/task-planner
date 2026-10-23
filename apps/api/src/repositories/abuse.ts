import { eq, sql } from "drizzle-orm";
import { backoffSeconds } from "../auth/backoff";
import type { DbOrTx } from "../db/client";
import { emailSendLog, signInThrottles } from "../db/schema";

/** Seconds until this address may try to sign in again, or 0 if it may now. */
export async function signInPausedFor(db: DbOrTx, email: string): Promise<number> {
  const [row] = await db
    .select({
      seconds: sql<number>`ceil(extract(epoch from (${signInThrottles.lockedUntil} - now())))::int`,
    })
    .from(signInThrottles)
    .where(eq(signInThrottles.email, email));
  return Math.max(row?.seconds ?? 0, 0);
}

/**
 * Counts a failed password for this address and, once past the free attempts, pauses sign-in.
 * One upsert, so concurrent failures can't lose a count. A run of failures older than a day is
 * forgotten (the count starts again), so occasional typos over months never add up to a pause.
 */
export async function recordSignInFailure(db: DbOrTx, email: string): Promise<void> {
  const [row] = await db
    .insert(signInThrottles)
    .values({ email, failures: 1 })
    .onConflictDoUpdate({
      target: signInThrottles.email,
      set: {
        failures: sql`case when ${signInThrottles.updatedAt} < now() - interval '1 day' then 1 else ${signInThrottles.failures} + 1 end`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ failures: signInThrottles.failures });
  const seconds = backoffSeconds(row?.failures ?? 0);
  if (seconds > 0) {
    await db
      .update(signInThrottles)
      .set({ lockedUntil: sql`now() + make_interval(secs => ${seconds})` })
      .where(eq(signInThrottles.email, email));
  }
}

export async function clearSignInFailures(db: DbOrTx, email: string): Promise<void> {
  await db.delete(signInThrottles).where(eq(signInThrottles.email, email));
}

/**
 * Claims the right to send an email of `kind` to `recipient`: true at most once per
 * `minIntervalSeconds` per (recipient, kind), however many requests ask at once. The insert or
 * the conditional update happens in one statement, so two concurrent requests can't both win.
 */
export async function claimEmailSlot(
  db: DbOrTx,
  recipient: string,
  kind: string,
  minIntervalSeconds: number,
): Promise<boolean> {
  const rows = await db
    .insert(emailSendLog)
    .values({ recipient, kind })
    .onConflictDoUpdate({
      target: [emailSendLog.recipient, emailSendLog.kind],
      set: { lastSentAt: sql`now()` },
      setWhere: sql`${emailSendLog.lastSentAt} < now() - make_interval(secs => ${minIntervalSeconds})`,
    })
    .returning({ recipient: emailSendLog.recipient });
  return rows.length > 0;
}
