import { z } from "zod";
import { isoDateSchema, taskPrioritySchema, taskStatusSchema } from "./common";

/*
 * AI-assisted features. They are optional: the API reports whether they are on (it needs a
 * provider key), and the web app hides them otherwise.
 */
export const featuresSchema = z
  .object({ ai: z.boolean().describe("Whether AI features are available on this server") })
  .meta({ id: "Features" });
export type Features = z.infer<typeof featuresSchema>;

export const TASK_NOTE_MAX = 500;

/**
 * "Turn this note into a task". `today` is the caller's local date, so "tomorrow" or "next
 * Friday" means what the person typing it means, whatever the server's timezone.
 */
export const draftTaskBodySchema = z.strictObject({
  text: z.string().trim().min(1, "Describe the task").max(TASK_NOTE_MAX),
  today: isoDateSchema,
});
export type DraftTaskBody = z.infer<typeof draftTaskBodySchema>;

/**
 * A suggested task, for the person to check and edit before saving. Nothing is created: the
 * client fills its form with this and the person saves it the normal way.
 */
export const taskDraftSchema = z
  .object({
    title: z.string(),
    description: z.string(),
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    dueDate: isoDateSchema.nullable(),
  })
  .meta({ id: "TaskDraft" });
export type TaskDraft = z.infer<typeof taskDraftSchema>;

export const draftTaskResponseSchema = z
  .object({ draft: taskDraftSchema })
  .meta({ id: "DraftTaskResponse" });
export type DraftTaskResponse = z.infer<typeof draftTaskResponseSchema>;

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

/**
 * When a task is due, as the model reads it from the note. The model only says what was meant;
 * the API turns it into a date with plain calendar arithmetic (apps/api/src/ai/due-dates.ts),
 * which a language model is not reliable at.
 */
export const dueExpressionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  /** An explicit calendar date, e.g. "on 3 March" or "2026-11-05". */
  z.object({ kind: z.literal("date"), date: z.string().describe("YYYY-MM-DD") }),
  /** "today" (0), "tomorrow" (1), "in 3 days" (3), "in two weeks" (14). */
  z.object({ kind: z.literal("in_days"), days: z.number().int() }),
  /**
   * A weekday. `this` = the soonest one after today ("Friday", "by Friday", "this Friday");
   * `next` = the one in the following week ("next Friday", Monday-start weeks).
   */
  z.object({
    kind: z.literal("weekday"),
    weekday: z.enum(WEEKDAYS),
    week: z.enum(["this", "next"]),
  }),
  /** "end of the month" (the last day of this month), "end of next month". */
  z.object({ kind: z.literal("end_of_month"), monthsAhead: z.number().int() }),
]);
export type DueExpression = z.infer<typeof dueExpressionSchema>;
