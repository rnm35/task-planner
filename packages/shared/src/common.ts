import { z } from "zod";

/** Resource identifiers are random UUIDs, so they can't be enumerated by guessing. */
export const idSchema = z.uuid();

/**
 * A calendar date with no time or timezone, e.g. a due date. Always "YYYY-MM-DD" on the wire.
 * Zod's ISO date check rejects impossible dates such as 2024-02-30 or 2023-02-29.
 */
export const isoDateSchema = z.iso.date();
export type IsoDate = z.infer<typeof isoDateSchema>;

/** An instant in time, always ISO-8601 in UTC with a trailing "Z" (no offsets accepted). */
export const timestampSchema = z.iso.datetime();

export const TASK_STATUSES = ["todo", "inprogress", "done"] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

export const WORKSPACE_ROLES = ["owner", "editor", "viewer"] as const;
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

/** Collections are wrapped in an object so metadata (e.g. pagination) can be added later. */
export function listOf<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item) });
}
