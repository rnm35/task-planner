import {
  TASK_DESCRIPTION_MAX,
  TASK_TITLE_MAX,
  taskDraftSchema,
  type DraftTaskBody,
  type TaskDraft,
} from "@taskplanner/shared";
import {
  AiBudgetExceededError,
  reserveAiBudget,
  settleAiBudget,
  utcDay,
  type AiLimits,
} from "../ai/budget";
import { resolveDue, weekdayName } from "../ai/due-dates";
import {
  AiNoResultError,
  AiUnavailableError,
  type AiProvider,
  type TaskReading,
} from "../ai/provider";
import type { Db } from "../db/client";
import { AppError } from "../errors";
import type { Actor } from "../http/actor";
import { findBoardWithRole } from "../repositories/boards";
import { authorize } from "./authz";

/**
 * Reserved before each note is read, released down to actual usage afterwards (ai/budget.ts).
 * Covers the largest call: instructions and a 500-character note (~1.5k tokens), up to 4,096
 * output tokens, and a possible second run on a fallback model.
 */
export const READ_TASK_RESERVATION = 12_000;

/**
 * Turns the model's reading into a draft the rest of the app accepts. The model's output is
 * already schema-shaped (structured outputs), but it is still untrusted input: lengths are
 * clamped, an empty title falls back to the note itself, the due date is computed here, and the
 * result is validated with the shared schema before it leaves the API.
 */
export function toDraft(reading: TaskReading, note: string, today: string): TaskDraft {
  const title =
    reading.title.trim().slice(0, TASK_TITLE_MAX) || note.trim().slice(0, TASK_TITLE_MAX);
  return taskDraftSchema.parse({
    title,
    description: reading.description.trim().slice(0, TASK_DESCRIPTION_MAX),
    status: reading.status,
    priority: reading.priority,
    dueDate: resolveDue(reading.due, today),
  });
}

/**
 * AI-assisted task entry. Nothing here writes tasks: it returns a draft that the person checks
 * and saves through the normal create endpoint, so the model can't change data on its own.
 */
export class AiService {
  constructor(
    private readonly db: Db,
    private readonly provider: AiProvider | null,
    private readonly limits: AiLimits,
  ) {}

  get enabled(): boolean {
    return this.provider !== null;
  }

  async draftTask(actor: Actor, boardId: string, body: DraftTaskBody): Promise<TaskDraft> {
    // Same access as creating a task on the board (the draft is for creating one).
    authorize(await findBoardWithRole(this.db, boardId, actor.userId), "write", "Board");
    if (!this.provider) {
      throw new AppError(503, "SERVICE_UNAVAILABLE", "AI features are not enabled on this server");
    }

    const day = utcDay();
    try {
      await reserveAiBudget(this.db, day, actor.userId, READ_TASK_RESERVATION, this.limits);
    } catch (error) {
      if (error instanceof AiBudgetExceededError) {
        throw new AppError(
          429,
          "RATE_LIMITED",
          error.scope === "user"
            ? "You've used today's AI allowance. It resets at midnight UTC."
            : "AI features are busy today. Please try again tomorrow.",
        );
      }
      throw error;
    }

    let used = 0;
    try {
      const { reading, usage } = await this.provider.readTask({
        note: body.text,
        today: body.today,
        weekday: weekdayName(body.today),
      });
      used = usage.inputTokens + usage.outputTokens;
      return toDraft(reading, body.text, body.today);
    } catch (error) {
      if (error instanceof AiUnavailableError || error instanceof AiNoResultError) {
        used = error.usage.inputTokens + error.usage.outputTokens;
      }
      if (error instanceof AiUnavailableError) {
        throw new AppError(
          503,
          "SERVICE_UNAVAILABLE",
          "The AI service is unavailable. Try again shortly.",
        );
      }
      if (error instanceof AiNoResultError) {
        throw new AppError(
          400,
          "BAD_REQUEST",
          "Couldn't turn that into a task. Try rephrasing it.",
        );
      }
      throw error;
    } finally {
      // Replace the reservation with what was actually spent (nothing, if the call failed early).
      await settleAiBudget(this.db, day, actor.userId, READ_TASK_RESERVATION, used);
    }
  }
}
