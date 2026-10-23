import { desc, eq, lt, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { boardActivity } from "../db/schema";

export async function insertActivity(
  db: DbOrTx,
  values: {
    boardId: string;
    actorId: string;
    taskId: string | null;
    kind: string;
    data: unknown;
  },
) {
  const [row] = await db.insert(boardActivity).values(values).returning();
  if (!row) throw new Error("insert into board_activity returned no row");
  return row;
}

/** Up to `limit + 1` entries for a board, newest first, older than `before` (keyset paging). */
export function listActivityPage(
  db: DbOrTx,
  boardId: string,
  before: { createdAt: Date; id: string } | null,
  limit: number,
) {
  return db
    .select()
    .from(boardActivity)
    .where(
      before
        ? sql`${boardActivity.boardId} = ${boardId} and (${boardActivity.createdAt}, ${boardActivity.id}) < (${before.createdAt.toISOString()}::timestamptz, ${before.id}::uuid)`
        : eq(boardActivity.boardId, boardId),
    )
    .orderBy(desc(boardActivity.createdAt), desc(boardActivity.id))
    .limit(limit + 1);
}

/** An entry by id, with no access check: only for server-internal use (the realtime listener). */
export async function findActivity(db: DbOrTx, activityId: string) {
  const [row] = await db.select().from(boardActivity).where(eq(boardActivity.id, activityId));
  return row ?? null;
}

/** Deletes entries older than `days` (retention, run by db:cleanup); returns how many. */
export async function pruneActivity(db: DbOrTx, days: number): Promise<number> {
  const rows = await db
    .delete(boardActivity)
    .where(lt(boardActivity.createdAt, sql`now() - make_interval(days => ${days})`))
    .returning({ id: boardActivity.id });
  return rows.length;
}
