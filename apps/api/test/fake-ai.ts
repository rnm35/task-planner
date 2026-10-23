import type { AiProvider, TaskReading, TokenUsage } from "../src/ai/provider";

/**
 * A stand-in AI provider for tests: no network, no cost, fully controllable. Each test sets
 * what the next call returns (or throws) and can inspect what it was asked.
 */
export class FakeAiProvider implements AiProvider {
  calls: Array<{ note: string; today: string; weekday: string }> = [];
  usage: TokenUsage = { inputTokens: 800, outputTokens: 200 };
  reading: TaskReading = {
    title: "Submit the report",
    description: "",
    status: "todo",
    priority: "high",
    due: { kind: "weekday", weekday: "friday", week: "next" },
  };
  /** If set, the next calls throw this instead of answering. */
  failWith: Error | null = null;
  /** Holds every call until released (for concurrency tests). */
  gate: Promise<void> | null = null;

  async readTask(input: { note: string; today: string; weekday: string }) {
    this.calls.push(input);
    if (this.gate) await this.gate;
    if (this.failWith) throw this.failWith;
    return { reading: this.reading, usage: this.usage };
  }

  reset(): void {
    this.calls = [];
    this.usage = { inputTokens: 800, outputTokens: 200 };
    this.reading = {
      title: "Submit the report",
      description: "",
      status: "todo",
      priority: "high",
      due: { kind: "weekday", weekday: "friday", week: "next" },
    };
    this.failWith = null;
    this.gate = null;
  }
}
