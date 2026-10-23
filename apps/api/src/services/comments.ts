import {
  canDeleteComment,
  canEditComment,
  type Comment,
  type CommentPage,
  type CommentPageQuery,
  type CreateCommentBody,
  type UpdateCommentBody,
} from "@taskplanner/shared";
import type { Db, Tx } from "../db/client";
import type { CommentRow } from "../db/schema";
import { ForbiddenError, NotFoundError } from "../errors";
import type { Actor } from "../http/actor";
import { notifyChange } from "../realtime/changes";
import * as commentsRepo from "../repositories/comments";
import { findTaskWithRole } from "../repositories/tasks";
import { recordActivity } from "./activity";
import { authorize } from "./authz";
import { decodeCursor, pageOf } from "./cursor";

export function toCommentDto(row: CommentRow): Comment {
  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
  };
}

/**
 * Comments on tasks. Reading needs any role in the task's workspace, writing needs write access,
 * and editing or deleting an existing comment follows canEditComment / canDeleteComment from
 * packages/shared (author only; owners may also delete). Writes NOTIFY like task changes, so
 * open boards get them live.
 */
export class CommentService {
  constructor(private readonly db: Db) {}

  async list(actor: Actor, taskId: string, query: CommentPageQuery): Promise<CommentPage> {
    authorize(await findTaskWithRole(this.db, taskId, actor.userId), "read", "Task");
    const before = query.before ? decodeCursor(query.before) : null;
    const rows = await commentsRepo.listCommentsPage(this.db, taskId, before, query.limit);
    const { page, nextCursor } = pageOf(rows, query.limit);
    // Fetched newest first (to page backwards from the end); shown oldest first.
    return { items: page.reverse().map(toCommentDto), olderCursor: nextCursor };
  }

  async create(actor: Actor, taskId: string, body: CreateCommentBody): Promise<Comment> {
    return this.db.transaction(async (tx) => {
      const task = authorize(await findTaskWithRole(tx, taskId, actor.userId), "write", "Task");
      const row = await commentsRepo.insertComment(tx, {
        taskId,
        authorId: actor.userId,
        body: body.body,
      });
      await notifyChange(tx, { kind: "comment", boardId: task.boardId, commentId: row.id });
      await recordActivity(tx, {
        boardId: task.boardId,
        actorId: actor.userId,
        taskId,
        change: { kind: "comment.added", data: { title: task.title } },
      });
      return toCommentDto(row);
    });
  }

  async update(actor: Actor, commentId: string, body: UpdateCommentBody): Promise<Comment> {
    return this.db.transaction(async (tx) => {
      const found = await this.findForChange(tx, actor, commentId);
      if (!canEditComment(found.role, actor.userId, found)) {
        throw new ForbiddenError("Only the author can edit a comment");
      }
      const row = await commentsRepo.updateCommentBody(tx, commentId, body.body);
      if (!row) throw new NotFoundError("Comment");
      await notifyChange(tx, { kind: "comment", boardId: found.boardId, commentId });
      return toCommentDto(row);
    });
  }

  async delete(actor: Actor, commentId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const found = await this.findForChange(tx, actor, commentId);
      if (!canDeleteComment(found.role, actor.userId, found)) {
        throw new ForbiddenError("Only the author or a workspace owner can delete a comment");
      }
      await commentsRepo.deleteComment(tx, commentId);
      await notifyChange(tx, { kind: "comment", boardId: found.boardId, commentId });
    });
  }

  /** Outsiders get 404 (as everywhere); members then face the comment-specific rules. */
  private async findForChange(tx: Tx, actor: Actor, commentId: string) {
    return authorize(
      await commentsRepo.findCommentWithRole(tx, commentId, actor.userId),
      "read",
      "Comment",
    );
  }
}
