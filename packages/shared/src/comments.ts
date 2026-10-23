import { z } from "zod";
import { idSchema, timestampSchema, type WorkspaceRole } from "./common";
import { roleCan } from "./permissions";

export const COMMENT_BODY_MAX = 2000;
/** Plain text (never rendered as HTML). Leading and trailing whitespace is trimmed. */
export const commentBodySchema = z
  .string()
  .trim()
  .min(1, "Write something first")
  .max(COMMENT_BODY_MAX, `At most ${COMMENT_BODY_MAX} characters`);

export const commentSchema = z
  .object({
    id: idSchema,
    taskId: idSchema,
    /** Null once the author's account has been deleted (the comment stays). */
    authorId: idSchema.nullable(),
    body: z.string(),
    createdAt: timestampSchema,
    /** When the author last changed it, or null if never edited. */
    editedAt: timestampSchema.nullable(),
  })
  .meta({ id: "Comment" });
export type Comment = z.infer<typeof commentSchema>;

/**
 * One page of a task's comments, oldest first. `olderCursor` fetches the page before this one;
 * null means this page reaches the first comment.
 */
export const commentPageSchema = z
  .object({ items: z.array(commentSchema), olderCursor: z.string().nullable() })
  .meta({ id: "CommentPage" });
export type CommentPage = z.infer<typeof commentPageSchema>;

export const COMMENT_PAGE_MAX = 100;
export const commentPageQuerySchema = z.object({
  /** Opaque cursor from a previous page's `olderCursor`. */
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(COMMENT_PAGE_MAX).default(50),
});
export type CommentPageQuery = z.infer<typeof commentPageQuerySchema>;

export const createCommentBodySchema = z.strictObject({ body: commentBodySchema });
export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;
export const updateCommentBodySchema = createCommentBodySchema;
export type UpdateCommentBody = CreateCommentBody;

export const commentParamsSchema = z.object({ commentId: idSchema });

/*
 * Who may do what with a comment. Reading needs any role; writing a comment needs write access
 * (viewers stay read-only). The API enforces these; the web app uses them to decide what to show.
 */

/** Only the author may change their words, and only while they can still write. */
export function canEditComment(
  role: WorkspaceRole,
  actorId: string,
  comment: { authorId: string | null },
): boolean {
  return roleCan(role, "write") && comment.authorId === actorId;
}

/** The author (while they can write) may delete their comment; owners may delete any (moderation). */
export function canDeleteComment(
  role: WorkspaceRole,
  actorId: string,
  comment: { authorId: string | null },
): boolean {
  return canEditComment(role, actorId, comment) || roleCan(role, "manage");
}
