import { z } from "zod";
import {
  idSchema,
  isoDateSchema,
  listOf,
  taskPrioritySchema,
  taskStatusSchema,
  timestampSchema,
} from "./common";

export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 5000;

export const taskTitleSchema = z.string().trim().min(1, "Title is required").max(TASK_TITLE_MAX);
export const taskDescriptionSchema = z.string().trim().max(TASK_DESCRIPTION_MAX);

export const taskSchema = z
  .object({
    id: idSchema,
    boardId: idSchema,
    title: z.string(),
    description: z.string(),
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    dueDate: isoDateSchema.nullable(),
    /** Ordering key within the task's status column (fractional index; compare as plain strings). */
    position: z.string(),
    /** Incremented on every update; used for optimistic concurrency control. */
    version: z.number().int().positive(),
    createdBy: idSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: "Task" });
export type Task = z.infer<typeof taskSchema>;

export const taskListSchema = listOf(taskSchema).meta({ id: "TaskList" });
export type TaskList = z.infer<typeof taskListSchema>;

export const createTaskBodySchema = z.strictObject({
  title: taskTitleSchema,
  description: taskDescriptionSchema.default(""),
  status: taskStatusSchema.default("todo"),
  priority: taskPrioritySchema.default("medium"),
  dueDate: isoDateSchema.nullable().default(null),
});
/** What a client sends (fields with defaults are optional). */
export type CreateTaskInput = z.input<typeof createTaskBodySchema>;
/** What the server works with after parsing (defaults applied). */
export type CreateTaskBody = z.output<typeof createTaskBodySchema>;

/**
 * PATCH semantics: only the keys present are changed. A missing key means "leave as is";
 * `dueDate: null` means "clear the due date". This replaces the original PUT, which wrote NULL
 * into every field the client didn't send.
 */
export const updateTaskBodySchema = z
  .strictObject({
    title: taskTitleSchema.optional(),
    description: taskDescriptionSchema.optional(),
    status: taskStatusSchema.optional(),
    priority: taskPrioritySchema.optional(),
    dueDate: isoDateSchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "At least one field must be provided",
  });
export type UpdateTaskBody = z.infer<typeof updateTaskBodySchema>;

export const taskParamsSchema = z.object({ taskId: idSchema });

/** Calendar query: tasks whose due date falls in [dueFrom, dueTo], both inclusive. */
export const MAX_DUE_RANGE_DAYS = 366;
export const dueDateRangeQuerySchema = z
  .object({ dueFrom: isoDateSchema, dueTo: isoDateSchema })
  .refine((q) => q.dueFrom <= q.dueTo, {
    message: "dueFrom must be on or before dueTo",
    path: ["dueTo"],
  })
  .refine((q) => daysBetween(q.dueFrom, q.dueTo) <= MAX_DUE_RANGE_DAYS, {
    message: `Range must be at most ${MAX_DUE_RANGE_DAYS} days`,
    path: ["dueTo"],
  });
export type DueDateRangeQuery = z.infer<typeof dueDateRangeQuerySchema>;

// "YYYY-MM-DD" strings parse as UTC midnight, so the difference is exact whole days.
function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}
