import {
  activitySchema,
  type Activity,
  type ActivityChange,
  type ActivityPage,
  type ActivityPageQuery,
  type ActivityTaskField,
} from "@taskplanner/shared";
import type { Db, DbOrTx } from "../db/client";
import type { ActivityRow, TaskRow } from "../db/schema";
import type { Actor } from "../http/actor";
import { notifyChange } from "../realtime/changes";
import * as activityRepo from "../repositories/activity";
import { findBoardWithRole } from "../repositories/boards";
import { authorize } from "./authz";
import { decodeCursor, pageOf } from "./cursor";

/** How long entries are kept; `pnpm db:cleanup` deletes older ones. */
export const ACTIVITY_RETENTION_DAYS = 90;

/** Parses a stored row back into the shared shape (also catches a drifted `data` column). */
export function toActivityDto(row: ActivityRow): Activity {
  return activitySchema.parse({
    id: row.id,
    boardId: row.boardId,
    actorId: row.actorId,
    taskId: row.taskId,
    createdAt: row.createdAt.toISOString(),
    kind: row.kind,
    data: row.data,
  });
}

/**
 * Records an activity entry. Call it inside the transaction that makes the change, so the entry
 * commits or rolls back with it; the NOTIFY (delivered only on commit) puts it on open boards.
 */
export async function recordActivity(
  tx: DbOrTx,
  entry: { boardId: string; actorId: string; taskId: string | null; change: ActivityChange },
): Promise<void> {
  const row = await activityRepo.insertActivity(tx, {
    boardId: entry.boardId,
    actorId: entry.actorId,
    taskId: entry.taskId,
    kind: entry.change.kind,
    data: entry.change.data,
  });
  await notifyChange(tx, { kind: "activity", boardId: entry.boardId, activityId: row.id });
}

type TaskFields = Pick<TaskRow, "title" | "description" | "priority" | "dueDate" | "assigneeId">;

/**
 * The fields a PATCH actually changed (sending a field with its current value changes nothing
 * worth logging). Pure; unit-tested.
 */
export function changedTaskFields(
  before: TaskFields,
  patch: Partial<TaskFields>,
): ActivityTaskField[] {
  return (["title", "description", "priority", "dueDate", "assigneeId"] as const).filter(
    (field) => patch[field] !== undefined && patch[field] !== before[field],
  );
}

/** A board's activity log, newest first; any member can read it. */
export class ActivityService {
  constructor(private readonly db: Db) {}

  async list(actor: Actor, boardId: string, query: ActivityPageQuery): Promise<ActivityPage> {
    authorize(await findBoardWithRole(this.db, boardId, actor.userId), "read", "Board");
    const before = query.before ? decodeCursor(query.before) : null;
    const rows = await activityRepo.listActivityPage(this.db, boardId, before, query.limit);
    const { page, nextCursor } = pageOf(rows, query.limit);
    return { items: page.map(toActivityDto), olderCursor: nextCursor };
  }
}
