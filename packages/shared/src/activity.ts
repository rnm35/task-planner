import { z } from "zod";
import { idSchema, taskStatusSchema, timestampSchema } from "./common";

/*
 * A board's activity log: who did what, newest first. Each entry keeps the facts it needs to be
 * read later (e.g. the task's title at the time), so "deleted 'Write tests'" still makes sense
 * after the task is gone. Reordering within a column and editing or deleting comments aren't
 * logged: they would drown out the changes people care about.
 */

/** Task fields whose change is worth naming in the log (status changes are logged as moves). */
export const ACTIVITY_TASK_FIELDS = [
  "title",
  "description",
  "priority",
  "dueDate",
  "assigneeId",
] as const;
export const activityTaskFieldSchema = z.enum(ACTIVITY_TASK_FIELDS);
export type ActivityTaskField = z.infer<typeof activityTaskFieldSchema>;

const title = z.string();

/** What happened, with its details. The server builds these; clients only read them. */
export const activityChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("task.created"),
    data: z.object({ title, status: taskStatusSchema }),
  }),
  z.object({
    kind: z.literal("task.updated"),
    data: z.object({
      title,
      fields: z.array(activityTaskFieldSchema).min(1),
      /** The new assignee, when `fields` includes assigneeId (null = unassigned). */
      assigneeId: idSchema.nullable().optional(),
    }),
  }),
  z.object({
    kind: z.literal("task.moved"),
    data: z.object({ title, from: taskStatusSchema, to: taskStatusSchema }),
  }),
  z.object({ kind: z.literal("task.deleted"), data: z.object({ title }) }),
  z.object({ kind: z.literal("comment.added"), data: z.object({ title }) }),
  z.object({
    kind: z.literal("board.renamed"),
    data: z.object({ from: z.string(), to: z.string() }),
  }),
  z.object({
    kind: z.literal("board.cleared"),
    data: z.object({ count: z.number().int().nonnegative() }),
  }),
]);
export type ActivityChange = z.infer<typeof activityChangeSchema>;

export const activitySchema = z
  .intersection(
    z.object({
      id: idSchema,
      boardId: idSchema,
      /** Who did it; null once their account has been deleted. */
      actorId: idSchema.nullable(),
      /** The task it was about (null for board-level entries, or once the task is deleted). */
      taskId: idSchema.nullable(),
      createdAt: timestampSchema,
    }),
    activityChangeSchema,
  )
  .meta({ id: "Activity" });
export type Activity = z.infer<typeof activitySchema>;

/** One page of a board's activity, newest first; `olderCursor` fetches the next (older) page. */
export const activityPageSchema = z
  .object({ items: z.array(activitySchema), olderCursor: z.string().nullable() })
  .meta({ id: "ActivityPage" });
export type ActivityPage = z.infer<typeof activityPageSchema>;

export const ACTIVITY_PAGE_MAX = 100;
export const activityPageQuerySchema = z.object({
  /** Opaque cursor from a previous page's `olderCursor`. */
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE_MAX).default(30),
});
export type ActivityPageQuery = z.infer<typeof activityPageQuerySchema>;
