import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { boards, memberships, taskComments, tasks } from "../db/schema";

/**
 * Up to `limit + 1` comments on a task, newest first, strictly older than `before` (keyset
 * pagination on (created_at, id)). The extra row tells the caller whether an older page exists.
 *
 * Keyset rather than OFFSET: each page is an index range scan however deep you go, and a
 * comment added while someone pages back can't shift the pages and cause a repeat or a gap.
 */
export function listCommentsPage(
  db: DbOrTx,
  taskId: string,
  before: { createdAt: Date; id: string } | null,
  limit: number,
) {
  return db
    .select()
    .from(taskComments)
    .where(
      and(
        eq(taskComments.taskId, taskId),
        before
          ? sql`(${taskComments.createdAt}, ${taskComments.id}) < (${before.createdAt.toISOString()}::timestamptz, ${before.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(taskComments.createdAt), desc(taskComments.id))
    .limit(limit + 1);
}

export async function insertComment(
  db: DbOrTx,
  values: { taskId: string; authorId: string; body: string },
) {
  const [comment] = await db.insert(taskComments).values(values).returning();
  if (!comment) throw new Error("insert into task_comments returned no row");
  return comment;
}

/**
 * A comment with its task's board and workspace and the caller's role there; null if the
 * comment doesn't exist or the caller isn't a member (indistinguishable, as elsewhere).
 */
export async function findCommentWithRole(db: DbOrTx, commentId: string, userId: string) {
  const [row] = await db
    .select({
      ...getTableColumns(taskComments),
      boardId: tasks.boardId,
      workspaceId: boards.workspaceId,
      role: memberships.role,
    })
    .from(taskComments)
    .innerJoin(tasks, eq(tasks.id, taskComments.taskId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(
      memberships,
      and(eq(memberships.workspaceId, boards.workspaceId), eq(memberships.userId, userId)),
    )
    .where(eq(taskComments.id, commentId));
  return row ?? null;
}

export async function updateCommentBody(db: DbOrTx, commentId: string, body: string) {
  const [comment] = await db
    .update(taskComments)
    .set({ body, editedAt: sql`now()` })
    .where(eq(taskComments.id, commentId))
    .returning();
  return comment ?? null;
}

export async function deleteComment(db: DbOrTx, commentId: string): Promise<void> {
  await db.delete(taskComments).where(eq(taskComments.id, commentId));
}

/** A comment by id, with no access check: only for server-internal use (the realtime listener). */
export async function findComment(db: DbOrTx, commentId: string) {
  const [comment] = await db.select().from(taskComments).where(eq(taskComments.id, commentId));
  return comment ?? null;
}
