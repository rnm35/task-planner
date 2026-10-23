import {
  canDeleteComment,
  canEditComment,
  type Comment,
  type CommentPage,
  type CommentPageQuery,
  type CreateCommentBody,
  type UpdateCommentBody,
} from "@taskplanner/shared";
import { z } from "zod";
import type { Db, Tx } from "../db/client";
import type { CommentRow } from "../db/schema";
import { AppError, ForbiddenError, NotFoundError } from "../errors";
import type { Actor } from "../http/actor";
import { notifyChange } from "../realtime/changes";
import * as commentsRepo from "../repositories/comments";
import { findTaskWithRole } from "../repositories/tasks";
import { authorize } from "./authz";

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

/*
 * Pagination cursors are opaque to clients: base64url of [createdAt, id] of the oldest comment
 * on the page. Decoding validates both parts, so a tampered cursor is a 400, not a SQL error.
 */
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

function encodeCursor(row: CommentRow): string {
  return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [createdAt, id] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return { createdAt: new Date(createdAt), id };
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid cursor", [
      { path: "querystring.before", message: "Not a cursor from a previous page" },
    ]);
  }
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
    const page = rows.slice(0, query.limit);
    const oldest = page.at(-1);
    return {
      // Fetched newest first (to page backwards from the end); shown oldest first.
      items: page.reverse().map(toCommentDto),
      olderCursor: rows.length > query.limit && oldest ? encodeCursor(oldest) : null,
    };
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
