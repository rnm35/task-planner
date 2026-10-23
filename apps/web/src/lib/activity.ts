import type { Activity, ActivityPage, ActivityTaskField } from "@taskplanner/shared";
import type { InfiniteData } from "@tanstack/react-query";
import { STATUS_LABELS } from "./tasks";

/*
 * The activity panel's text and cache helpers (pure; unit-tested). The feed is cached as pages,
 * newest first: pages[0] holds the newest entries.
 */
export type ActivityPages = InfiniteData<ActivityPage, unknown>;

const FIELD_LABELS: Record<ActivityTaskField, string> = {
  title: "the title",
  description: "the description",
  priority: "the priority",
  dueDate: "the due date",
  assigneeId: "the assignee",
};

/** "a", "a and b", "a, b and c". */
function listOf(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * What the actor did, as the rest of a sentence that starts with their name. `nameOf` turns a
 * user id into a display name (assignee changes name the new assignee).
 */
export function activityText(entry: Activity, nameOf: (userId: string) => string): string {
  switch (entry.kind) {
    case "task.created":
      return `added “${entry.data.title}” to ${STATUS_LABELS[entry.data.status]}`;
    case "task.moved":
      return `moved “${entry.data.title}” from ${STATUS_LABELS[entry.data.from]} to ${STATUS_LABELS[entry.data.to]}`;
    case "task.updated": {
      const { fields, assigneeId } = entry.data;
      if (fields.length === 1 && fields[0] === "assigneeId") {
        return assigneeId
          ? `assigned “${entry.data.title}” to ${nameOf(assigneeId)}`
          : `unassigned “${entry.data.title}”`;
      }
      return `changed ${listOf(fields.map((field) => FIELD_LABELS[field]))} of “${entry.data.title}”`;
    }
    case "task.deleted":
      return `deleted “${entry.data.title}”`;
    case "comment.added":
      return `commented on “${entry.data.title}”`;
    case "board.renamed":
      return `renamed the board from “${entry.data.from}” to “${entry.data.to}”`;
    case "board.cleared":
      return `cleared the board (${entry.data.count} ${entry.data.count === 1 ? "task" : "tasks"})`;
  }
}

/** Adds a live entry at the top, unless it's already there. */
export function prependActivity(data: ActivityPages, entry: Activity): ActivityPages {
  if (data.pages.some((page) => page.items.some((item) => item.id === entry.id))) return data;
  const [first, ...rest] = data.pages;
  if (!first) return data;
  return { ...data, pages: [{ ...first, items: [entry, ...first.items] }, ...rest] };
}
