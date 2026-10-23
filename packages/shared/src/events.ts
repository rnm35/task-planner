import { z } from "zod";
import { activitySchema } from "./activity";
import { boardSchema } from "./boards";
import { commentSchema } from "./comments";
import { idSchema } from "./common";
import { taskSchema } from "./tasks";

/*
 * Real-time board events, sent by the server over the board's WebSocket
 * (GET /api/v1/boards/:boardId/live). Each carries the resulting state, not a diff, so applying
 * one is idempotent and a client can apply them in any order by keeping the higher `version`.
 */
/** Someone with the board open. */
export const viewerSchema = z.object({ userId: idSchema, displayName: z.string() });
export type Viewer = z.infer<typeof viewerSchema>;

export const boardEventSchema = z.discriminatedUnion("type", [
  /** A task was created, edited or moved (or its column changed): its full current state. */
  z.object({ type: z.literal("task.upserted"), boardId: idSchema, task: taskSchema }),
  z.object({ type: z.literal("task.deleted"), boardId: idSchema, taskId: idSchema }),
  z.object({ type: z.literal("board.updated"), boardId: idSchema, board: boardSchema }),
  z.object({ type: z.literal("board.deleted"), boardId: idSchema }),
  /** Every task on the board was deleted at once. */
  z.object({ type: z.literal("board.cleared"), boardId: idSchema }),
  /**
   * Refetch the board. Sent right after the connection is set up (the client is subscribed from
   * then on, so the refetch can't miss anything) and whenever events may have been missed (the
   * server's database listener reconnected).
   */
  z.object({ type: z.literal("resync"), boardId: idSchema }),
  /** A comment on one of the board's tasks was added or edited: its full current state. */
  z.object({ type: z.literal("comment.upserted"), boardId: idSchema, comment: commentSchema }),
  z.object({ type: z.literal("comment.deleted"), boardId: idSchema, commentId: idSchema }),
  /** Something was added to the board's activity log. */
  z.object({ type: z.literal("activity.added"), boardId: idSchema, activity: activitySchema }),
  /**
   * Everyone who has the board open right now (the receiver included), each once however many
   * tabs they have, in the order they arrived. Sent whenever someone opens or leaves it.
   */
  z.object({ type: z.literal("presence"), boardId: idSchema, viewers: z.array(viewerSchema) }),
]);
export type BoardEvent = z.infer<typeof boardEventSchema>;

/**
 * WebSocket close codes (4000-4999 are for applications). The client reconnects after
 * GOING_AWAY or an abnormal close, but not after these: it refetches instead, and the normal
 * 401/404 handling takes over.
 */
export const LIVE_CLOSE_CODES = {
  /** The session ended (signed out, revoked, expired). */
  UNAUTHENTICATED: 4401,
  /** The board is gone, or the user no longer has access to it. */
  NO_ACCESS: 4404,
} as const;
