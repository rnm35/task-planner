import type { Board, BoardList, Task } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { as, createUser, createWorkspace, ownerWithBoard, setupIntegration } from "./helpers";

const ctx = setupIntegration();

describe("boards", () => {
  it("creates, lists, renames and deletes a board", async () => {
    const userId = await createUser(ctx);
    const workspaceId = await createWorkspace(ctx, [[userId, "owner"]]);
    const api = as(ctx, userId);

    const created = await api.post(`/api/v1/workspaces/${workspaceId}/boards`, {
      name: "  Sprint 1  ",
    });
    expect(created.statusCode).toBe(201);
    const board = created.json<Board>();
    expect(board).toMatchObject({ workspaceId, name: "Sprint 1" });
    expect(created.headers.location).toBe(`/api/v1/boards/${board.id}`);

    const list = await api.get(`/api/v1/workspaces/${workspaceId}/boards`);
    expect(list.json<BoardList>().items.map((b) => b.id)).toEqual([board.id]);

    const renamed = await api.patch(`/api/v1/boards/${board.id}`, { name: "Sprint 2" });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<Board>().name).toBe("Sprint 2");
    expect(Date.parse(renamed.json<Board>().updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(board.updatedAt),
    );

    expect((await api.get(`/api/v1/boards/${board.id}`)).json<Board>().name).toBe("Sprint 2");

    const deleted = await api.delete(`/api/v1/boards/${board.id}`);
    expect(deleted.statusCode).toBe(204);
    expect((await api.get(`/api/v1/boards/${board.id}`)).statusCode).toBe(404);
  });

  it("lists only the boards of the requested workspace", async () => {
    const userId = await createUser(ctx);
    const first = await createWorkspace(ctx, [[userId, "owner"]]);
    const second = await createWorkspace(ctx, [[userId, "owner"]]);
    const api = as(ctx, userId);
    await api.post(`/api/v1/workspaces/${first}/boards`, { name: "A" });
    await api.post(`/api/v1/workspaces/${second}/boards`, { name: "B" });

    const list = await api.get(`/api/v1/workspaces/${first}/boards`);
    expect(list.json<BoardList>().items.map((b) => b.name)).toEqual(["A"]);
  });

  it("deleting a board deletes its tasks (cascade)", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const task = (await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })).json<Task>();
    await api.delete(`/api/v1/boards/${boardId}`);
    expect((await api.get(`/api/v1/tasks/${task.id}`)).statusCode).toBe(404);
  });

  it("clears every task on a board and reports how many", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "One" });
    await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "Two", status: "done" });

    const cleared = await api.delete(`/api/v1/boards/${boardId}/tasks`);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ deletedCount: 2 });
    expect((await api.get(`/api/v1/boards/${boardId}/tasks`)).json()).toEqual({ items: [] });
    // The board itself is still there.
    expect((await api.get(`/api/v1/boards/${boardId}`)).statusCode).toBe(200);
  });

  it.each([
    [{ name: "" }, "body.name"],
    [{ name: "   " }, "body.name"],
    [{ name: "x".repeat(101) }, "body.name"],
    [{}, "body.name"],
    [{ name: "ok", color: "red" }, "body"],
  ])("rejects invalid board body %j", async (payload, path) => {
    const { workspaceId, api } = await ownerWithBoard(ctx);
    const res = await api.post(`/api/v1/workspaces/${workspaceId}/boards`, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
    expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it("rejects malformed IDs with 400 instead of a database error", async () => {
    const { api } = await ownerWithBoard(ctx);
    const res = await api.get("/api/v1/boards/42");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].path).toBe("params.boardId");
  });

  it("returns 404 for a well-formed ID that doesn't exist", async () => {
    const { api } = await ownerWithBoard(ctx);
    const res = await api.get("/api/v1/boards/00000000-0000-4000-8000-000000000000");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Board not found" } });
  });
});
