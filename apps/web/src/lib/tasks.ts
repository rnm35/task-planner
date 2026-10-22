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
