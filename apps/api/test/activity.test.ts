import type { Activity, ActivityPage, Board, Task, WorkspaceRole } from "@taskplanner/shared";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { cleanup } from "../src/db/cleanup";
import { boardActivity } from "../src/db/schema";
import { as, createUser, createWorkspace, setupIntegration } from "./helpers";

/* The board activity log: what gets recorded, in which order, and only for committed changes. */
const ctx = setupIntegration();

async function fixture() {
  const users = {
    owner: await createUser(ctx, "owner"),
    editor: await createUser(ctx, "editor"),
    viewer: await createUser(ctx, "viewer"),
  };
  const roles: Array<[string, WorkspaceRole]> = [
    [users.owner, "owner"],
    [users.editor, "editor"],
    [users.viewer, "viewer"],
  ];
  const workspaceId = await createWorkspace(ctx, roles);
  const editor = as(ctx, users.editor);
  const board = (
    await editor.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Board" })
  ).json<Board>();
  return { users, boardId: board.id, editor, viewer: as(ctx, users.viewer) };
}

type Api = Awaited<ReturnType<typeof fixture>>["editor"];

async function feed(api: Api, boardId: string, query = ""): Promise<ActivityPage> {
  return (await api.get(`/api/v1/boards/${boardId}/activity${query}`)).json<ActivityPage>();
}

/** The feed, oldest first, as "kind" or "kind: detail" strings: easy to read in assertions. */
async function story(api: Api, boardId: string): Promise<string[]> {
  const { items } = await feed(api, boardId, "?limit=100");
  return items.toReversed().map(summarise);
}

function summarise(entry: Activity): string {
  switch (entry.kind) {
    case "task.created":
      return `created ${entry.data.title} in ${entry.data.status}`;
    case "task.updated":
      return `updated ${entry.data.title}: ${entry.data.fields.join(", ")}`;
    case "task.moved":
      return `moved ${entry.data.title} ${entry.data.from}->${entry.data.to}`;
    case "task.deleted":
      return `deleted ${entry.data.title}`;
    case "comment.added":
      return `commented on ${entry.data.title}`;
    case "board.renamed":
      return `renamed ${entry.data.from}->${entry.data.to}`;
    case "board.cleared":
      return `cleared ${entry.data.count}`;
  }
}

describe("what is recorded", () => {
  it("records each kind of change, attributed and in order", async () => {
    const { users, boardId, editor } = await fixture();
    const a = (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "A" })).json<Task>();
    const b = (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "B" })).json<Task>();
    await editor.patch(`/api/v1/tasks/${a.id}`, { version: 1, title: "A2", priority: "high" });
    // A PATCH that changes the column and something else: one move and one update.
    await editor.patch(`/api/v1/tasks/${a.id}`, {
      version: 2,
      status: "done",
      dueDate: "2026-11-01",
    });
    await editor.post(`/api/v1/tasks/${b.id}/move`, {
      version: 1,
      status: "inprogress",
      afterId: null,
    });
    await editor.post(`/api/v1/tasks/${b.id}/comments`, { body: "On it" });
    await editor.patch(`/api/v1/boards/${boardId}`, { name: "Renamed" });
    await editor.delete(`/api/v1/tasks/${b.id}`);
    await editor.delete(`/api/v1/boards/${boardId}/tasks`);

    const entries = await story(editor, boardId);
    // Entries from one request share its transaction's timestamp, so their order is arbitrary
    // (stable, but not meaningful): the move and the edit from the same PATCH may come either way.
    expect(entries.slice(3, 5).sort()).toEqual(["moved A2 todo->done", "updated A2: dueDate"]);
    entries.splice(3, 2);
    expect(entries).toEqual([
      "created A in todo",
      "created B in todo",
      "updated A2: title, priority",
      "moved B todo->inprogress",
      "commented on B",
      "renamed Board->Renamed",
      "deleted B",
      "cleared 1",
    ]);
    const { items } = await feed(editor, boardId);
    expect(new Set(items.map((entry) => entry.actorId))).toEqual(new Set([users.editor]));
    // The deleted task's entries keep their details but no longer point at it.
    expect(items.filter((e) => e.taskId === b.id)).toEqual([]);
  });

  it("skips no-op changes and reordering within a column", async () => {
    const { boardId, editor } = await fixture();
    const [first, second] = [
      (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "First" })).json<Task>(),
      (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Second" })).json<Task>(),
    ];
    await editor.patch(`/api/v1/tasks/${first.id}`, { version: 1, title: "First" }); // unchanged
    await editor.post(`/api/v1/tasks/${second.id}/move`, {
      version: 1,
      status: "todo",
      afterId: null,
    });
    await editor.patch(`/api/v1/boards/${boardId}`, { name: "Board" }); // same name
    expect(await story(editor, boardId)).toEqual([
      "created First in todo",
      "created Second in todo",
    ]);
  });

  it("records the new assignee", async () => {
    const { users, boardId, editor } = await fixture();
    const task = (
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })
    ).json<Task>();
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, assigneeId: users.viewer });
    const [latest] = (await feed(editor, boardId)).items;
    expect(latest).toMatchObject({
      kind: "task.updated",
      taskId: task.id,
      data: { fields: ["assigneeId"], assigneeId: users.viewer },
    });
  });

  it("records nothing for a change that was refused", async () => {
    const { boardId, editor, viewer } = await fixture();
    const task = (
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })
    ).json<Task>();
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, title: "T2" });
    expect(
      (await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, title: "Stale" })).statusCode,
    ).toBe(409);
    expect(
      (await viewer.patch(`/api/v1/tasks/${task.id}`, { version: 2, title: "No" })).statusCode,
    ).toBe(403);
    expect(await story(editor, boardId)).toEqual(["created T in todo", "updated T2: title"]);
  });
});

describe("reading the log", () => {
  it("is readable by viewers, newest first, a page at a time", async () => {
    const { boardId, editor, viewer } = await fixture();
    for (let i = 1; i <= 5; i++)
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: `T${i}` });

    const first = await feed(viewer, boardId, "?limit=2");
    expect(first.items.map((e) => (e.kind === "task.created" ? e.data.title : ""))).toEqual([
      "T5",
      "T4",
    ]);
    const titles: string[] = [];
    let before: string | null = first.olderCursor;
    while (before) {
      const page = await feed(viewer, boardId, `?limit=2&before=${encodeURIComponent(before)}`);
      titles.push(...page.items.map((e) => (e.kind === "task.created" ? e.data.title : "")));
      before = page.olderCursor;
    }
    expect(titles).toEqual(["T3", "T2", "T1"]);
  });

  it("goes with its board", async () => {
    const { boardId, editor } = await fixture();
    await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" });
    await editor.delete(`/api/v1/boards/${boardId}`);
    expect(await ctx.database.db.select().from(boardActivity)).toEqual([]);
  });

  it("db:cleanup removes entries older than 90 days and keeps the rest", async () => {
    const { boardId, editor } = await fixture();
    await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Recent" });
    await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Old" });
    await ctx.database.db.execute(
      sql`update board_activity set created_at = now() - interval '91 days' where data->>'title' = 'Old'`,
    );
    expect(await cleanup(ctx.database.db)).toMatchObject({ activity: 1 });
    expect(await story(editor, boardId)).toEqual(["created Recent in todo"]);
  });
});
