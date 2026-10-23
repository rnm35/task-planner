import type { Board, Comment, CommentPage, Task, WorkspaceRole } from "@taskplanner/shared";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { taskComments, users as usersTable } from "../src/db/schema";
import { as, createUser, createWorkspace, setupIntegration } from "./helpers";

/* Comments on tasks: who may read, write, edit and delete them, and paging through them. */
const ctx = setupIntegration();

async function fixture() {
  const users = {
    owner: await createUser(ctx, "owner"),
    editor: await createUser(ctx, "editor"),
    otherEditor: await createUser(ctx, "other editor"),
    viewer: await createUser(ctx, "viewer"),
    outsider: await createUser(ctx, "outsider"),
  };
  const roles: Array<[string, WorkspaceRole]> = [
    [users.owner, "owner"],
    [users.editor, "editor"],
    [users.otherEditor, "editor"],
    [users.viewer, "viewer"],
  ];
  const workspaceId = await createWorkspace(ctx, roles);
  const api = {
    owner: as(ctx, users.owner),
    editor: as(ctx, users.editor),
    otherEditor: as(ctx, users.otherEditor),
    viewer: as(ctx, users.viewer),
    outsider: as(ctx, users.outsider),
  };
  const board = (
    await api.editor.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Board" })
  ).json<Board>();
  const task = (
    await api.editor.post(`/api/v1/boards/${board.id}/tasks`, { title: "T" })
  ).json<Task>();
  return { users, workspaceId, api, task };
}

describe("writing and reading", () => {
  it("adds a comment (trimmed, attributed to the caller) and lists it", async () => {
    const { users, api, task } = await fixture();
    const created = await api.editor.post(`/api/v1/tasks/${task.id}/comments`, {
      body: "  Starting on this today  ",
    });
    expect(created.statusCode).toBe(201);
    const comment = created.json<Comment>();
    expect(comment).toMatchObject({
      taskId: task.id,
      authorId: users.editor,
      body: "Starting on this today",
      editedAt: null,
    });
    expect(created.headers.location).toBe(`/api/v1/comments/${comment.id}`);

    // Every member can read, viewers included.
    const page = (await api.viewer.get(`/api/v1/tasks/${task.id}/comments`)).json<CommentPage>();
    expect(page).toEqual({ items: [comment], olderCursor: null });
  });

  it.each([
    [{ body: "" }, "body.body"],
    [{ body: "   " }, "body.body"],
    [{ body: "x".repeat(2001) }, "body.body"],
    [{ body: "ok", authorId: "00000000-0000-4000-8000-000000000000" }, "body"],
  ])("rejects %j", async (payload, path) => {
    const { api, task } = await fixture();
    const response = await api.editor.post(`/api/v1/tasks/${task.id}/comments`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json().error.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it("keeps markup as plain text", async () => {
    const { api, task } = await fixture();
    const body = '<img src=x onerror="alert(1)">';
    const comment = (
      await api.editor.post(`/api/v1/tasks/${task.id}/comments`, { body })
    ).json<Comment>();
    expect(comment.body).toBe(body); // stored and returned as typed; the UI renders it as text
  });
});

describe("editing and deleting", () => {
  async function withComment() {
    const setup = await fixture();
    const comment = (
      await setup.api.editor.post(`/api/v1/tasks/${setup.task.id}/comments`, { body: "First" })
    ).json<Comment>();
    return { ...setup, comment };
  }

  it("the author can edit, which records when", async () => {
    const { api, comment } = await withComment();
    const edited = await api.editor.patch(`/api/v1/comments/${comment.id}`, { body: "Fixed typo" });
    expect(edited.statusCode).toBe(200);
    expect(edited.json<Comment>()).toMatchObject({
      body: "Fixed typo",
      createdAt: comment.createdAt,
    });
    expect(edited.json<Comment>().editedAt).not.toBeNull();
  });

  it("nobody else can edit, not even an owner (403); outsiders get 404", async () => {
    const { api, comment } = await withComment();
    for (const caller of [api.otherEditor, api.owner, api.viewer]) {
      const response = await caller.patch(`/api/v1/comments/${comment.id}`, { body: "Mine now" });
      expect(response.statusCode).toBe(403);
    }
    expect(
      (await api.outsider.patch(`/api/v1/comments/${comment.id}`, { body: "x" })).statusCode,
    ).toBe(404);
  });

  it("the author or an owner can delete; other members can't", async () => {
    const { api, task, comment } = await withComment();
    expect((await api.otherEditor.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(403);
    expect((await api.viewer.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(403);
    expect((await api.outsider.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(404);
    expect((await api.editor.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(204);
    expect((await api.editor.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(404);

    const moderated = (
      await api.editor.post(`/api/v1/tasks/${task.id}/comments`, { body: "Off topic" })
    ).json<Comment>();
    expect((await api.owner.delete(`/api/v1/comments/${moderated.id}`)).statusCode).toBe(204);
  });

  it("an author demoted to viewer can no longer edit or delete their comment", async () => {
    const { users, workspaceId, api, comment } = await withComment();
    await api.owner.patch(`/api/v1/workspaces/${workspaceId}/members/${users.editor}`, {
      role: "viewer",
    });
    expect(
      (await api.editor.patch(`/api/v1/comments/${comment.id}`, { body: "x" })).statusCode,
    ).toBe(403);
    expect((await api.editor.delete(`/api/v1/comments/${comment.id}`)).statusCode).toBe(403);
  });

  it("keeps a comment when its author's account is deleted, and drops comments with their task", async () => {
    const { users, api, task, comment } = await withComment();
    await ctx.database.db.delete(usersTable).where(eq(usersTable.id, users.editor));
    const page = (await api.owner.get(`/api/v1/tasks/${task.id}/comments`)).json<CommentPage>();
    expect(page.items).toEqual([{ ...comment, authorId: null }]);

    await api.owner.delete(`/api/v1/tasks/${task.id}`);
    expect(await ctx.database.db.select().from(taskComments)).toEqual([]);
  });
});

describe("paging (keyset on created_at, id)", () => {
  async function pages(api: ReturnType<typeof as>, taskId: string, limit: number) {
    const seen: string[][] = [];
    let before: string | null | undefined;
    do {
      const query = new URLSearchParams({ limit: String(limit), ...(before && { before }) });
      const page = (
        await api.get(`/api/v1/tasks/${taskId}/comments?${query.toString()}`)
      ).json<CommentPage>();
      seen.push(page.items.map((c) => c.body));
      before = page.olderCursor;
    } while (before);
    return seen;
  }

  it("pages backwards from the newest, each page oldest first", async () => {
    const { api, task } = await fixture();
    for (let i = 1; i <= 7; i++) {
      await api.editor.post(`/api/v1/tasks/${task.id}/comments`, { body: `c${i}` });
    }
    expect(await pages(api.editor, task.id, 3)).toEqual([
      ["c5", "c6", "c7"],
      ["c2", "c3", "c4"],
      ["c1"],
    ]);
  });

  it("visits every comment exactly once even when many share the same millisecond", async () => {
    const { users, api, task } = await fixture();
    await ctx.database.db.insert(taskComments).values(
      Array.from({ length: 10 }, (_, i) => ({
        taskId: task.id,
        authorId: users.editor,
        body: `same-${i}`,
        createdAt: sql`'2026-10-23T12:00:00.000Z'::timestamptz`,
      })),
    );
    const seen = (await pages(api.editor, task.id, 4)).flat();
    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);
  });

  it("rejects a tampered cursor (400) and an oversized page", async () => {
    const { api, task } = await fixture();
    const bad = await api.editor.get(`/api/v1/tasks/${task.id}/comments?before=not-a-cursor`);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details).toEqual([
      { path: "querystring.before", message: "Not a cursor from a previous page" },
    ]);
    expect((await api.editor.get(`/api/v1/tasks/${task.id}/comments?limit=101`)).statusCode).toBe(
      400,
    );
  });
});
