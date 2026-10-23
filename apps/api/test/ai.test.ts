import type { Board, DraftTaskResponse, WorkspaceRole } from "@taskplanner/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { AiNoResultError, AiUnavailableError } from "../src/ai/provider";
import { READ_TASK_RESERVATION, toDraft } from "../src/services/ai";
import { FakeAiProvider } from "./fake-ai";
import { as, createUser, createWorkspace, setupIntegration } from "./helpers";

/* AI-assisted task entry, against a fake provider (no network, no cost). */
const fake = new FakeAiProvider();
const ctx = setupIntegration({
  ai: fake,
  // Small limits so the tests can reach them: each call reserves READ_TASK_RESERVATION.
  config: {
    AI_DAILY_TOKENS_PER_USER: READ_TASK_RESERVATION * 3,
    AI_DAILY_REQUESTS_PER_USER: 5,
    AI_DAILY_TOKENS_TOTAL: READ_TASK_RESERVATION * 5,
  },
});
const disabled = setupIntegration();

beforeEach(() => fake.reset());

const TODAY = "2026-10-23"; // a Friday

async function fixture(context = ctx) {
  const users = {
    editor: await createUser(context, "editor"),
    viewer: await createUser(context, "viewer"),
    outsider: await createUser(context, "outsider"),
  };
  const roles: Array<[string, WorkspaceRole]> = [
    [users.editor, "editor"],
    [users.viewer, "viewer"],
  ];
  const workspaceId = await createWorkspace(context, roles);
  const editor = as(context, users.editor);
  const board = (
    await editor.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Board" })
  ).json<Board>();
  return { users, boardId: board.id, editor };
}

function draft(
  api: ReturnType<typeof as>,
  boardId: string,
  text = "Submit the report next Friday, high priority",
) {
  return api.post(`/api/v1/boards/${boardId}/tasks/draft`, { text, today: TODAY });
}

async function usageRows() {
  const { rows } = await ctx.database.pool.query<{
    scope: string;
    tokens: string;
    requests: number;
  }>("select scope, tokens, requests from ai_usage order by scope");
  return rows.map((row) => ({ ...row, tokens: Number(row.tokens) }));
}

describe("drafting a task from a note", () => {
  it("returns a draft with the due date worked out in code, and saves nothing", async () => {
    const { boardId, editor } = await fixture();
    const response = await draft(editor, boardId);
    expect(response.statusCode).toBe(200);
    expect(response.json<DraftTaskResponse>()).toEqual({
      draft: {
        title: "Submit the report",
        description: "",
        status: "todo",
        priority: "high",
        dueDate: "2026-10-30", // "next Friday" from Friday 23 October
      },
    });
    expect(fake.calls).toEqual([
      { note: "Submit the report next Friday, high priority", today: TODAY, weekday: "Friday" },
    ]);
    const { rows } = await ctx.database.pool.query("select count(*)::int as n from tasks");
    expect(rows[0].n).toBe(0);
  });

  it("validates the request (400)", async () => {
    const { boardId, editor } = await fixture();
    for (const body of [
      { text: "", today: TODAY },
      { text: "x".repeat(501), today: TODAY },
      { text: "ok", today: "23/10/2026" },
      { text: "ok" },
    ]) {
      expect((await editor.post(`/api/v1/boards/${boardId}/tasks/draft`, body)).statusCode).toBe(
        400,
      );
    }
    expect(fake.calls).toEqual([]);
  });

  it("needs write access: viewers 403, outsiders 404, and neither reaches the model", async () => {
    const { users, boardId } = await fixture();
    expect((await draft(as(ctx, users.viewer), boardId)).statusCode).toBe(403);
    expect((await draft(as(ctx, users.outsider), boardId)).statusCode).toBe(404);
    expect(fake.calls).toEqual([]);
  });

  it("answers 503 while the provider is unavailable, and 400 when it gives nothing usable", async () => {
    const { boardId, editor } = await fixture();
    fake.failWith = new AiUnavailableError("overloaded");
    expect((await draft(editor, boardId)).statusCode).toBe(503);
    fake.failWith = new AiNoResultError("refused", { inputTokens: 500, outputTokens: 20 });
    const response = await draft(editor, boardId);
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toMatch(/rephras/);
  });
});

describe("daily limits", () => {
  it("records what each call actually used, per user and in total", async () => {
    const { users, boardId, editor } = await fixture();
    await draft(editor, boardId);
    expect(await usageRows()).toEqual([
      { scope: "all", tokens: 1000, requests: 1 },
      { scope: `user:${users.editor}`, tokens: 1000, requests: 1 },
    ]);
  });

  it("refunds the reservation when the call fails before using anything", async () => {
    const { boardId, editor } = await fixture();
    fake.failWith = new AiUnavailableError("down");
    await draft(editor, boardId);
    expect((await usageRows()).map((row) => row.tokens)).toEqual([0, 0]);
  });

  it("stops a user at their daily token allowance (429), without calling the model", async () => {
    const { boardId, editor } = await fixture();
    // Each call uses its whole reservation, so the allowance (3 reservations) runs out after 3.
    fake.usage = { inputTokens: READ_TASK_RESERVATION, outputTokens: 0 };
    for (let i = 0; i < 3; i++) expect((await draft(editor, boardId)).statusCode).toBe(200);
    const refused = await draft(editor, boardId);
    expect(refused.statusCode).toBe(429);
    expect(refused.json().error).toMatchObject({ code: "RATE_LIMITED" });
    expect(fake.calls).toHaveLength(3);
  });

  it("stops a user at their daily request count", async () => {
    const { boardId, editor } = await fixture();
    fake.usage = { inputTokens: 10, outputTokens: 10 };
    for (let i = 0; i < 5; i++) expect((await draft(editor, boardId)).statusCode).toBe(200);
    expect((await draft(editor, boardId)).statusCode).toBe(429);
  });

  it("caps the whole server, across users", async () => {
    fake.usage = { inputTokens: READ_TASK_RESERVATION, outputTokens: 0 };
    const results: number[] = [];
    // Three workspaces' editors, two calls each: the server allows five reservations in total.
    for (let i = 0; i < 3; i++) {
      const { boardId, editor } = await fixture();
      for (let j = 0; j < 2; j++) results.push((await draft(editor, boardId)).statusCode);
    }
    expect(results).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("can't be overspent by many requests at once", async () => {
    const { boardId, editor } = await fixture();
    // Hold every call at the provider, so all ten reserve before any settles.
    let release!: () => void;
    fake.gate = new Promise((resolve) => (release = resolve));
    const responses = Promise.all(Array.from({ length: 10 }, () => draft(editor, boardId)));
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    const codes = (await responses).map((response) => response.statusCode).sort();
    // The user's allowance holds exactly three reservations.
    expect(codes).toEqual([200, 200, 200, 429, 429, 429, 429, 429, 429, 429]);
    expect(fake.calls).toHaveLength(3);
  });

  it("counts days in UTC, so yesterday's usage doesn't count today", async () => {
    const { users, boardId, editor } = await fixture();
    await ctx.database.pool.query(
      `insert into ai_usage (scope, day, tokens, requests)
       values ($1, (now() at time zone 'utc')::date - 1, 999999, 999)`,
      [`user:${users.editor}`],
    );
    expect((await draft(editor, boardId)).statusCode).toBe(200);
  });
});

describe("when AI is off (no key)", () => {
  it("reports it, and the draft endpoint answers 503", async () => {
    const { boardId, editor } = await fixture(disabled);
    expect((await editor.get("/api/v1/features")).json()).toEqual({ ai: false });
    expect((await draft(editor, boardId)).statusCode).toBe(503);
  });

  it("reports it on when a provider is configured", async () => {
    const { editor } = await fixture();
    expect((await editor.get("/api/v1/features")).json()).toEqual({ ai: true });
  });
});

describe("toDraft (the model's output is untrusted too)", () => {
  const reading = {
    title: "  Plan the offsite  ",
    description: "Venue and agenda",
    status: "todo" as const,
    priority: "medium" as const,
    due: { kind: "in_days" as const, days: 1 },
  };

  it("trims, resolves the date, and validates", () => {
    expect(toDraft(reading, "note", TODAY)).toEqual({
      title: "Plan the offsite",
      description: "Venue and agenda",
      status: "todo",
      priority: "medium",
      dueDate: "2026-10-24",
    });
  });

  it("falls back to the note when the title is empty, and clamps lengths", () => {
    const long = toDraft(
      { ...reading, title: "", description: "x".repeat(6000) },
      "Call Ada",
      TODAY,
    );
    expect(long.title).toBe("Call Ada");
    expect(long.description).toHaveLength(5000);
    expect(toDraft({ ...reading, title: "t".repeat(300) }, "n", TODAY).title).toHaveLength(200);
  });

  it("drops an impossible date rather than failing", () => {
    expect(
      toDraft({ ...reading, due: { kind: "date", date: "2026-02-31" } }, "n", TODAY).dueDate,
    ).toBeNull();
  });
});

describe("GET /features", () => {
  it("needs a session like every other /api/v1 route", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/features" })).statusCode).toBe(401);
  });
});
