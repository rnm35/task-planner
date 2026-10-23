import { sql } from "drizzle-orm";
import { z } from "zod";
import type { DbOrTx } from "../db/client";

/*
 * Change notifications: Postgres LISTEN/NOTIFY as the event bus between API instances.
 *
 * Services call `notifyChange` inside the same transaction as the write. Postgres holds a NOTIFY
 * until the transaction commits and drops it on rollback, so "send the event only after the
 * change is committed" is guaranteed by the database, not by careful ordering in our code. Every
 * API instance LISTENs (realtime/listener.ts) and forwards events to its own WebSocket clients,
 * so it doesn't matter which instance handled the write.
 *
 * The payload is a small "doorbell" (what changed, by id), not the data itself: NOTIFY payloads
 * are limited to 8000 bytes and a task description alone can be 5000 characters. The listener
 * loads the current state once per change and per instance (not per client).
 */
export const CHANGES_CHANNEL = "board_changes";

export const changeSchema = z.discriminatedUnion("kind", [
  /** A task was created, updated, moved or deleted. */
  z.object({ kind: z.literal("task"), boardId: z.uuid(), taskId: z.uuid() }),
  /** A comment was added, edited or deleted. */
  z.object({ kind: z.literal("comment"), boardId: z.uuid(), commentId: z.uuid() }),
  /** An activity log entry was recorded. */
  z.object({ kind: z.literal("activity"), boardId: z.uuid(), activityId: z.uuid() }),
  /** A board was renamed. */
  z.object({ kind: z.literal("board"), boardId: z.uuid() }),
  z.object({ kind: z.literal("board-deleted"), boardId: z.uuid() }),
  z.object({ kind: z.literal("board-cleared"), boardId: z.uuid() }),
  /** Someone opened or left the board (realtime/presence.ts). */
  z.object({ kind: z.literal("presence"), boardId: z.uuid() }),
  /** A member's role changed or they left/were removed: re-check their open connections now. */
  z.object({ kind: z.literal("access"), workspaceId: z.uuid(), userId: z.uuid() }),
]);
export type Change = z.infer<typeof changeSchema>;

export async function notifyChange(db: DbOrTx, change: Change): Promise<void> {
  await db.execute(sql`select pg_notify(${CHANGES_CHANNEL}, ${JSON.stringify(change)})`);
}
