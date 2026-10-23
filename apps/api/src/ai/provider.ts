import type { DueExpression, TaskPriority, TaskStatus } from "@taskplanner/shared";

/*
 * The AI provider seam. Services depend on this interface, not on a vendor SDK, so the provider
 * can be swapped (or faked in tests) without touching business logic. One implementation ships:
 * Anthropic (ai/anthropic.ts).
 */

/** What the model reads out of a note: task fields plus an unresolved due-date expression. */
export interface TaskReading {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due: DueExpression;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AiProvider {
  /**
   * Reads a free-text note into task fields. `today` and `weekday` locate relative dates;
   * the provider never resolves them itself (see ai/due-dates.ts).
   */
  readTask(input: { note: string; today: string; weekday: string }): Promise<{
    reading: TaskReading;
    usage: TokenUsage;
  }>;
}

/** The provider couldn't be reached or is overloaded: worth retrying later (503). */
export class AiUnavailableError extends Error {
  constructor(
    message: string,
    readonly usage: TokenUsage = { inputTokens: 0, outputTokens: 0 },
  ) {
    super(message);
    this.name = "AiUnavailableError";
  }
}

/** The provider answered but gave nothing usable (a refusal, or cut off): not worth retrying. */
export class AiNoResultError extends Error {
  constructor(
    message: string,
    readonly usage: TokenUsage = { inputTokens: 0, outputTokens: 0 },
  ) {
    super(message);
    this.name = "AiNoResultError";
  }
}
