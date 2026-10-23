import type { TaskStatus } from "@taskplanner/shared";
import { and, asc, between, desc, eq, getTableColumns, gt, inArray, ne, sql } from "drizzle-orm";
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
    .select({ ...getTableColumns(tasks), workspaceId: boards.workspaceId, role: memberships.role })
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

/**
 * Applies the given changes only if the task is still at `expectedVersion`, and bumps the
 * version: a compare-and-set in one statement. If another transaction updated the row first,
 * Postgres re-checks the WHERE clause against the new row once that transaction commits, the
 * version no longer matches, and no row is returned (the caller answers 409). No lock is held
 * between the client reading the task and writing it back.
 */
export async function updateTask(
  db: DbOrTx,
  taskId: string,
  expectedVersion: number,
  changes: TaskChanges,
) {
  const [task] = await db
    .update(tasks)
    .set({ ...changes, version: sql`${tasks.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(tasks.id, taskId), eq(tasks.version, expectedVersion)))
    .returning();
  return task ?? null;
}

/** A task's column and position, if it is on `boardId` (used as a drop anchor). */
export async function findTaskOnBoard(db: DbOrTx, taskId: string, boardId: string) {
  const [row] = await db
    .select({ id: tasks.id, status: tasks.status, position: tasks.position })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.boardId, boardId)));
  return row ?? null;
}

/**
 * The position of the task that follows `after` in a column (the first task when `after` is
 * null), ignoring the task being moved. Null when nothing follows.
 */
export async function nextPositionInColumn(
  db: DbOrTx,
  boardId: string,
  status: TaskStatus,
  after: string | null,
  movingTaskId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ position: tasks.position })
    .from(tasks)
    .where(
      and(
        eq(tasks.boardId, boardId),
        eq(tasks.status, status),
        ne(tasks.id, movingTaskId),
        after === null ? undefined : gt(tasks.position, after),
      ),
    )
    .orderBy(asc(tasks.position))
    .limit(1);
  return row?.position ?? null;
}

export async function deleteTask(db: DbOrTx, taskId: string): Promise<void> {
  await db.delete(tasks).where(eq(tasks.id, taskId));
}

export async function deleteTasksForBoard(db: DbOrTx, boardId: string): Promise<number> {
  const result = await db.delete(tasks).where(eq(tasks.boardId, boardId));
  return result.rowCount ?? 0;
}

/** A task by id, with no access check: only for server-internal use (the realtime listener). */
export async function findTask(db: DbOrTx, taskId: string) {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  return task ?? null;
}

/**
 * Unassigns a member from every task in a workspace (they were removed from it). Bumps each
 * task's version, since its content changed, and returns the tasks so they can be announced.
 */
export async function clearAssignments(db: DbOrTx, workspaceId: string, userId: string) {
  return db
    .update(tasks)
    .set({ assigneeId: null, version: sql`${tasks.version} + 1`, updatedAt: sql`now()` })
    .where(
      and(
        eq(tasks.assigneeId, userId),
        inArray(
          tasks.boardId,
          db.select({ id: boards.id }).from(boards).where(eq(boards.workspaceId, workspaceId)),
        ),
      ),
    )
    .returning({ id: tasks.id, boardId: tasks.boardId });
}

/** Escapes LIKE wildcards so a search for "100%" means the characters, not "100 then anything". */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Tasks whose title or description contains `query` (case-insensitive), in boards of
 * workspaces the user belongs to, optionally narrowed to one workspace or board. The join on
 * memberships is the access check: other people's tasks can't match. Newest first.
 */
export function searchTasks(
  db: DbOrTx,
  userId: string,
  query: string,
  filters: { workspaceId?: string | null; boardId?: string | null },
  limit: number,
) {
  const pattern = likePattern(query);
  return db
    .select({ ...getTableColumns(tasks), boardName: boards.name, workspaceId: boards.workspaceId })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(
      memberships,
      and(eq(memberships.workspaceId, boards.workspaceId), eq(memberships.userId, userId)),
    )
    .where(
      and(
        sql`(${tasks.title} ilike ${pattern} or ${tasks.description} ilike ${pattern})`,
        filters.workspaceId ? eq(boards.workspaceId, filters.workspaceId) : undefined,
        filters.boardId ? eq(tasks.boardId, filters.boardId) : undefined,
      ),
    )
    .orderBy(desc(tasks.updatedAt), desc(tasks.id))
    .limit(limit);
}
