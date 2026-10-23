import type { TaskPriority, TaskStatus, UpdateTaskBody } from "@taskplanner/shared";
import { generateKeyBetween } from "fractional-indexing";

/*
 * Ordering: each task has a `position` key that sorts it within its (board, status) column.
 * Keys are fractional indexes (rocicorp/fractional-indexing): strings such that a key can always
 * be generated between any two others, so moving a task updates one row instead of
 * renumbering the column. New tasks go to the end of their column; drag and drop places a task
 * between two neighbours.
 *
 * Keys only grow when tasks are repeatedly dropped into the same gap (each such drop can add a
 * character). That is harmless at Kanban scale; a periodic "rebalance" that rewrites a column's
 * keys evenly would be the fix if it ever mattered.
 */

/** Position for a task appended after `lastPosition` (null when the column is empty). */
export function positionAfter(lastPosition: string | null): string {
  return generateKeyBetween(lastPosition, null);
}

/** Position strictly between two neighbours; null means "start" or "end" of the column. */
export function positionBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

/** The fields of a PATCH body (the version is checked separately). */
export type TaskPatch = Omit<UpdateTaskBody, "version">;

export interface TaskChanges {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: string | null;
  assigneeId?: string | null;
  position?: string;
}

/**
 * Turns a PATCH body into the column changes to apply.
 *
 * - Only keys present in the patch are copied; absent keys are left untouched.
 * - Moving a task to a different status column also gives it a new position at the end of that
 *   column; positions are only meaningful within a column.
 * - `lastPositionInTarget` is the last key in the target column; it is only used when the
 *   status changes (see `isColumnChange`, which callers use to decide whether to look it up).
 */
export function isColumnChange(current: { status: TaskStatus }, patch: TaskPatch): boolean {
  return patch.status !== undefined && patch.status !== current.status;
}

export function planTaskUpdate(
  current: { status: TaskStatus },
  patch: TaskPatch,
  lastPositionInTarget: string | null,
): TaskChanges {
  const changes: TaskChanges = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.description !== undefined) changes.description = patch.description;
  if (patch.priority !== undefined) changes.priority = patch.priority;
  if (patch.dueDate !== undefined) changes.dueDate = patch.dueDate;
  if (patch.assigneeId !== undefined) changes.assigneeId = patch.assigneeId;
  if (isColumnChange(current, patch)) {
    changes.status = patch.status;
    changes.position = positionAfter(lastPositionInTarget);
  }
  return changes;
}
