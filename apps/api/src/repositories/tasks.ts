import type { TaskStatus } from "@taskplanner/shared";
import { and, asc, between, desc, eq, getTableColumns, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { boards, memberships, tasks } from "../db/schema";
import type { TaskChanges } from "../services/task-rules";

/** All tasks on a board in column order. Grouping into columns is the client's job. */
export function listTasksForBoard(db: DbOrTx, boardId: string) {
  return db
    .select()
    .from(tasks)
    .where(eq(tasks.boardId, boardId))
    .orderBy(asc(tasks.position), asc(tasks.id));
}

/** Tasks across all boards of a workspace whose due date is in [from, to] (inclusive). */
export function listTasksDueInWorkspace(db: DbOrTx, workspaceId: string, from: string, to: string) {
  return db
    .select(getTableColumns(tasks))
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .where(and(eq(boards.workspaceId, workspaceId), between(tasks.dueDate, from, to)))
    .orderBy(asc(tasks.dueDate), asc(tasks.position), asc(tasks.id));
}

/** A task plus the caller's role in the workspace that owns its board; null if not a member. */
export async function findTaskWithRole(db: DbOrTx, taskId: string, userId: string) {
  const [row] = await db
    .select({ ...getTableColumns(tasks), role: memberships.role })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(
      memberships,
      and(eq(memberships.workspaceId, boards.workspaceId), eq(memberships.userId, userId)),
    )
    .where(eq(tasks.id, taskId));
  return row ?? null;
}

/** Highest position key in a column, or null if the column is empty (index-only scan). */
export async function lastPositionInColumn(
  db: DbOrTx,
  boardId: string,
  status: TaskStatus,
): Promise<string | null> {
  const [row] = await db
    .select({ position: tasks.position })
    .from(tasks)
    .where(and(eq(tasks.boardId, boardId), eq(tasks.status, status)))
    .orderBy(desc(tasks.position))
    .limit(1);
  return row?.position ?? null;
}

export async function insertTask(db: DbOrTx, values: typeof tasks.$inferInsert) {
  const [task] = await db.insert(tasks).values(values).returning();
  if (!task) throw new Error("insert into tasks returned no row");
  return task;
}

/** Applies only the given changes and bumps `version` (groundwork for optimistic locking). */
export async function updateTask(db: DbOrTx, taskId: string, changes: TaskChanges) {
  const [task] = await db
    .update(tasks)
    .set({ ...changes, version: sql`${tasks.version} + 1`, updatedAt: sql`now()` })
    .where(eq(tasks.id, taskId))
    .returning();
  return task ?? null;
}

export async function deleteTask(db: DbOrTx, taskId: string): Promise<void> {
  await db.delete(tasks).where(eq(tasks.id, taskId));
}

export async function deleteTasksForBoard(db: DbOrTx, boardId: string): Promise<number> {
  const result = await db.delete(tasks).where(eq(tasks.boardId, boardId));
  return result.rowCount ?? 0;
}
