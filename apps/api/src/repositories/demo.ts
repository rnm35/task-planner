import { and, count, eq, gt, isNotNull, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client";
import { insertSampleBoards } from "../db/sample-data";
import { emailSendLog, memberships, signInThrottles, users, workspaces } from "../db/schema";

/** Demo accounts that haven't expired yet (uses the partial index on demo_expires_at). */
export async function countActiveDemoAccounts(db: DbOrTx): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(users)
    .where(and(isNotNull(users.demoExpiresAt), gt(users.demoExpiresAt, sql`now()`)));
  return row?.n ?? 0;
}

/** Fills a new demo account's personal workspace with the sample boards, dated from today. */
export async function addSampleBoards(db: Db, userId: string, today: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [personal] = await tx
      .select({ workspaceId: memberships.workspaceId })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.role, "owner")));
    if (!personal) throw new Error("demo account has no personal workspace");
    await insertSampleBoards(tx, { workspaceId: personal.workspaceId, userId, today });
  });
}

/**
 * Deletes demo accounts past their expiry, with everything they own. Deleting the user cascades
 * to its sessions, accounts and memberships; boards and tasks it created keep existing (their
 * `created_by` becomes null) unless their workspace goes too.
 *
 * Then deletes workspaces left with no owner (boards, tasks and invites cascade). The app never
 * lets the last owner leave or be demoted, so the only way a workspace loses its last owner is
 * its owner's account being deleted, which today means an expired demo account. A real user who
 * joined a demo workspace through an invite loses that workspace with it: it was never theirs.
 */
export async function deleteExpiredDemoAccounts(
  db: Db,
): Promise<{ users: number; workspaces: number }> {
  return db.transaction(async (tx) => {
    const deletedUsers = await tx
      .delete(users)
      .where(and(isNotNull(users.demoExpiresAt), lte(users.demoExpiresAt, sql`now()`)))
      .returning({ id: users.id });
    const deletedWorkspaces = await tx
      .delete(workspaces)
      .where(
        sql`not exists (select 1 from ${memberships} where ${memberships.workspaceId} = ${workspaces.id} and ${memberships.role} = 'owner')`,
      )
      .returning({ id: workspaces.id });
    return { users: deletedUsers.length, workspaces: deletedWorkspaces.length };
  });
}

/**
 * Forgets abuse-limit bookkeeping that no longer matters: sign-in failure runs older than a day
 * (recordSignInFailure would restart them anyway) and email throttle entries older than a day.
 */
export async function pruneAbuseRecords(
  db: DbOrTx,
): Promise<{ throttles: number; emails: number }> {
  const throttles = await db
    .delete(signInThrottles)
    .where(
      and(
        lte(signInThrottles.updatedAt, sql`now() - interval '1 day'`),
        sql`(${signInThrottles.lockedUntil} is null or ${signInThrottles.lockedUntil} <= now())`,
      ),
    )
    .returning({ email: signInThrottles.email });
  const emails = await db
    .delete(emailSendLog)
    .where(lte(emailSendLog.lastSentAt, sql`now() - interval '1 day'`))
    .returning({ recipient: emailSendLog.recipient });
  return { throttles: throttles.length, emails: emails.length };
}
