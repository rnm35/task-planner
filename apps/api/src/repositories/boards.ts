import { and, asc, eq, getTableColumns, sql } from "drizzle-orm";
import type { DbOrTx, Tx } from "../db/client";
import { boards, memberships } from "../db/schema";

export function listBoards(db: DbOrTx, workspaceId: string) {
  return db
    .select()
    .from(boards)
    .where(eq(boards.workspaceId, workspaceId))
    .orderBy(asc(boards.createdAt), asc(boards.id));
}

/**
 * Loads a board together with the caller's role in its workspace. The inner join on memberships
 * means a board in someone else's workspace is indistinguishable from a missing one (null).
 *
 * `forUpdate` also locks the board row until the transaction ends (see lockBoard).
 */
export async function findBoardWithRole(
  db: DbOrTx,
  boardId: string,
  userId: string,
  options: { forUpdate?: boolean } = {},
) {
  const query = db
    .select({ ...getTableColumns(boards), role: memberships.role })
    .from(boards)
    .innerJoin(
      memberships,
      and(eq(memberships.workspaceId, boards.workspaceId), eq(memberships.userId, userId)),
    )
    .where(eq(boards.id, boardId));
  const [row] = options.forUpdate ? await query.for("update", { of: boards }) : await query;
  return row ?? null;
}

/**
 * Takes a row lock on the board for the rest of the transaction. Used to serialise writes that
 * assign task positions on this board, so two concurrent "append" operations can't compute the
 * same "last position" and collide on the unique (board_id, status, position) index.
 */
export async function lockBoard(tx: Tx, boardId: string): Promise<void> {
  await tx.execute(sql`select 1 from ${boards} where ${boards.id} = ${boardId} for update`);
}

export async function insertBoard(
  db: DbOrTx,
  values: { workspaceId: string; name: string; createdBy: string },
) {
  const [board] = await db.insert(boards).values(values).returning();
  if (!board) throw new Error("insert into boards returned no row");
  return board;
}

export async function renameBoard(db: DbOrTx, boardId: string, name: string) {
  const [board] = await db
    .update(boards)
    .set({ name, updatedAt: sql`now()` })
    .where(eq(boards.id, boardId))
    .returning();
  return board ?? null;
}

/** Deletes the board; tasks go with it via ON DELETE CASCADE. */
export async function deleteBoard(db: DbOrTx, boardId: string): Promise<void> {
  await db.delete(boards).where(eq(boards.id, boardId));
}

/** A board by id, with no access check: only for server-internal use (the realtime listener). */
export async function findBoard(db: DbOrTx, boardId: string) {
  const [board] = await db.select().from(boards).where(eq(boards.id, boardId));
  return board ?? null;
}

/** Ids of every board in a workspace (to announce their deletion with the workspace's). */
export async function listBoardIds(db: DbOrTx, workspaceId: string): Promise<string[]> {
  const rows = await db
    .select({ id: boards.id })
    .from(boards)
    .where(eq(boards.workspaceId, workspaceId));
  return rows.map((row) => row.id);
}
