import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { boardPresence, users } from "../db/schema";

export async function addPresence(
  db: DbOrTx,
  row: { connectionId: string; boardId: string; userId: string; instanceId: string },
): Promise<void> {
  await db.insert(boardPresence).values(row);
}

/** Removes one connection's row; returns its board, or null if it was already gone. */
export async function removePresence(db: DbOrTx, connectionId: string): Promise<string | null> {
  const [row] = await db
    .delete(boardPresence)
    .where(eq(boardPresence.connectionId, connectionId))
    .returning({ boardId: boardPresence.boardId });
  return row?.boardId ?? null;
}

/** Heartbeat: marks every connection this instance holds as still there (one statement). */
export async function touchPresence(db: DbOrTx, instanceId: string): Promise<void> {
  await db
    .update(boardPresence)
    .set({ lastSeenAt: sql`now()` })
    .where(eq(boardPresence.instanceId, instanceId));
}

/**
 * Deletes rows nobody has refreshed for `staleSeconds` (their instance stopped without cleaning
 * up, e.g. it crashed) and returns the boards affected, so their viewers can be re-announced.
 */
export async function deleteStalePresence(db: DbOrTx, staleSeconds: number): Promise<string[]> {
  const rows = await db
    .delete(boardPresence)
    .where(lt(boardPresence.lastSeenAt, sql`now() - make_interval(secs => ${staleSeconds})`))
    .returning({ boardId: boardPresence.boardId });
  return [...new Set(rows.map((row) => row.boardId))];
}

/** Deletes every row this instance holds (on shutdown); returns the boards affected. */
export async function removeInstancePresence(db: DbOrTx, instanceId: string): Promise<string[]> {
  const rows = await db
    .delete(boardPresence)
    .where(eq(boardPresence.instanceId, instanceId))
    .returning({ boardId: boardPresence.boardId });
  return [...new Set(rows.map((row) => row.boardId))];
}

/**
 * The people currently viewing a board, once each (however many tabs), in the order they
 * arrived. Rows past `staleSeconds` are ignored even before cleanup deletes them.
 */
export async function listViewers(db: DbOrTx, boardId: string, staleSeconds: number) {
  return db
    .select({ userId: users.id, displayName: users.displayName })
    .from(boardPresence)
    .innerJoin(users, eq(users.id, boardPresence.userId))
    .where(
      and(
        eq(boardPresence.boardId, boardId),
        gt(boardPresence.lastSeenAt, sql`now() - make_interval(secs => ${staleSeconds})`),
      ),
    )
    .groupBy(users.id, users.displayName)
    .orderBy(asc(sql`min(${boardPresence.connectedAt})`), asc(users.id));
}
