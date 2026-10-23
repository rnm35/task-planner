import { generateKeyBetween } from "fractional-indexing";
import { TASK_STATUSES, type Task, type TaskPriority, type TaskStatus } from "@taskplanner/shared";

export type PrioritySort = "board" | "high_to_low" | "low_to_high";

const PRIORITY_RANK: Record<TaskPriority, number> = { low: 1, medium: 2, high: 3 };

/**
 * Returns a sorted *copy*. The original called `tasks.sort()` on arrays owned by the TanStack
 * Query cache, mutating cached data in place; every other component reading that query
 * then saw the re-ordered array. `toSorted` never touches its input, and is stable, so tasks of
 * equal priority keep their board order.
 */
export function sortByPriority(tasks: readonly Task[], order: PrioritySort): Task[] {
  if (order === "board") return [...tasks];
  const direction = order === "high_to_low" ? -1 : 1;
  return tasks.toSorted(
    (a, b) => direction * (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]),
  );
}

/** Splits a board's tasks into its status columns, preserving order. */
export function groupByStatus(tasks: readonly Task[]): Record<TaskStatus, Task[]> {
  const columns = Object.fromEntries(
    TASK_STATUSES.map((status) => [status, [] as Task[]]),
  ) as Record<TaskStatus, Task[]>;
  for (const task of tasks) columns[task.status].push(task);
  return columns;
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "Todo",
  inprogress: "In progress",
  done: "Done",
};

/**
 * The board's tasks after moving one, for the optimistic update while the server confirms the
 * move: the task goes directly after `afterId`, or to the top of `status` when `afterId` is null.
 * Columns are read in array order (see groupByStatus), so only the array order matters here;
 * the server assigns the real position key.
 */
export function applyMove(
  tasks: readonly Task[],
  taskId: string,
  status: TaskStatus,
  afterId: string | null,
): Task[] {
  const moving = tasks.find((task) => task.id === taskId);
  if (!moving) return [...tasks];
  const rest = tasks.filter((task) => task.id !== taskId);
  let index: number;
  if (afterId === null) {
    index = rest.findIndex((task) => task.status === status); // before the column's first task
  } else {
    const anchor = rest.findIndex((task) => task.id === afterId);
    index = anchor === -1 ? -1 : anchor + 1;
  }
  // Empty column, or an anchor that has vanished: append.
  if (index === -1) index = rest.length;
  const position = optimisticPosition(rest, index, status) ?? moving.position;
  return [...rest.slice(0, index), { ...moving, status, position }, ...rest.slice(index)];
}

/**
 * A key between the moved task's new neighbours, like the server will choose. Without it the
 * task would keep its old key, and anything that re-sorts the list by key before the server
 * answers (a live update, see live.ts) would snap it back to where it was.
 */
function optimisticPosition(rest: readonly Task[], index: number, status: TaskStatus) {
  const sameColumn = (task: Task | undefined) => task?.status === status;
  const before = rest.slice(0, index).findLast(sameColumn)?.position ?? null;
  const after = rest.slice(index).find(sameColumn)?.position ?? null;
  try {
    return generateKeyBetween(before, after);
  } catch {
    return null; // neighbours out of order in a stale cache; the refetch will settle it
  }
}

/** Board order: by position key, then id (the API's ORDER BY), compared as plain strings. */
export function compareBoardOrder(a: Task, b: Task): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The task a dropped task now follows in its column (null when it is first). */
export function previousInColumn(columnIds: readonly string[], taskId: string): string | null {
  const index = columnIds.indexOf(taskId);
  return index > 0 ? (columnIds[index - 1] ?? null) : null;
}
