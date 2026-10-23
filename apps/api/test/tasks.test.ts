import type { Task, TaskList } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { tasks } from "../src/db/schema";
import { ownerWithBoard, setupIntegration } from "./helpers";

const ctx = setupIntegration();

describe("tasks", () => {
  it("creates a task with defaults and reads it back", async () => {
    const { userId, boardId, api } = await ownerWithBoard(ctx);
    const res = await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "Write tests" });
    expect(res.statusCode).toBe(201);
    const task = res.json<Task>();
    expect(task).toMatchObject({
      boardId,
      title: "Write tests",
      description: "",
      status: "todo",
      priority: "medium",
      dueDate: null,
      version: 1,
      createdBy: userId,
    });
    expect(res.headers.location).toBe(`/api/v1/tasks/${task.id}`);
    expect((await api.get(`/api/v1/tasks/${task.id}`)).json()).toEqual(task);
  });

  it("returns timestamps as ISO-8601 UTC", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const task = (await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })).json<Task>();
    expect(task.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("appends tasks to the end of their column, in creation order", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const titles = ["first", "second", "third", "fourth"];
    for (const title of titles) await api.post(`/api/v1/boards/${boardId}/tasks`, { title });
    await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "elsewhere", status: "done" });

    const items = (await api.get(`/api/v1/boards/${boardId}/tasks`)).json<TaskList>().items;
    expect(items.filter((t) => t.status === "todo").map((t) => t.title)).toEqual(titles);
  });

  it("gives concurrent appends distinct positions (board row lock)", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        api.post(`/api/v1/boards/${boardId}/tasks`, { title: `t${i}` }),
      ),
    );
    expect(responses.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    const positions = responses.map((r) => r.json<Task>().position);
    expect(new Set(positions).size).toBe(10);
  });

  it("orders positions byte-wise even though the database collation is en-US", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    // Under en-US collation these would sort a0v, a0V, a0Z. COLLATE "C" must give a0V, a0Z, a0v.
    await ctx.database.db.insert(tasks).values(
      ["a0v", "a0Z", "a0V"].map((position) => ({
        boardId,
        title: position,
        status: "todo" as const,
        priority: "low" as const,
        position,
      })),
    );
    const items = (await api.get(`/api/v1/boards/${boardId}/tasks`)).json<TaskList>().items;
    expect(items.map((t) => t.position)).toEqual(["a0V", "a0Z", "a0v"]);
  });

  describe("PATCH /tasks/:id", () => {
    it("updates only the fields sent and bumps the version", async () => {
      const { boardId, api } = await ownerWithBoard(ctx);
      const task = (
        await api.post(`/api/v1/boards/${boardId}/tasks`, {
          title: "Original",
          description: "Keep me",
          priority: "high",
          dueDate: "2024-05-15",
        })
      ).json<Task>();

      const res = await api.patch(`/api/v1/tasks/${task.id}`, {
        version: task.version,
        priority: "low",
      });
      expect(res.statusCode).toBe(200);
      expect(res.json<Task>()).toMatchObject({
        title: "Original",
        description: "Keep me",
        priority: "low",
        dueDate: "2024-05-15",
        status: "todo",
        position: task.position,
        version: 2,
      });
    });

    it("clears the due date with null", async () => {
      const { boardId, api } = await ownerWithBoard(ctx);
      const task = (
        await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T", dueDate: "2024-05-15" })
      ).json<Task>();
      const res = await api.patch(`/api/v1/tasks/${task.id}`, {
        version: task.version,
        dueDate: null,
      });
      expect(res.json<Task>().dueDate).toBeNull();
    });

    it("moves a task to the end of the new column when its status changes", async () => {
      const { boardId, api } = await ownerWithBoard(ctx);
      const done = (
        await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "Already done", status: "done" })
      ).json<Task>();
      const todo = (
        await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "Finish me" })
      ).json<Task>();

      const moved = (
        await api.patch(`/api/v1/tasks/${todo.id}`, { version: todo.version, status: "done" })
      ).json<Task>();
      expect(moved.status).toBe("done");
      expect(moved.position > done.position).toBe(true);

      const items = (await api.get(`/api/v1/boards/${boardId}/tasks`)).json<TaskList>().items;
      expect(items.filter((t) => t.status === "done").map((t) => t.title)).toEqual([
        "Already done",
        "Finish me",
      ]);
    });

    it.each([
      [{ version: 1 }, "body"],
      [{ title: "No version" }, "body.version"],
      [{ version: 0, title: "T" }, "body.version"],
      [{ version: 1, status: "blocked" }, "body.status"],
      [{ version: 1, priority: "urgent" }, "body.priority"],
      [{ version: 1, title: "" }, "body.title"],
      [{ version: 1, dueDate: "2024-02-30" }, "body.dueDate"],
      [{ version: 1, dueDate: "2024-05-15T00:00:00+01:00" }, "body.dueDate"],
      [{ version: 1, boardId: "00000000-0000-4000-8000-000000000000" }, "body"],
    ])("rejects %j", async (payload, path) => {
      const { boardId, api } = await ownerWithBoard(ctx);
      const task = (await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })).json<Task>();
      const res = await api.patch(`/api/v1/tasks/${task.id}`, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain(path);
    });
  });

  it("deletes a task with 204 and an empty body", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const task = (await api.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })).json<Task>();
    const res = await api.delete(`/api/v1/tasks/${task.id}`);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");
    expect((await api.delete(`/api/v1/tasks/${task.id}`)).statusCode).toBe(404);
  });

  describe("GET /workspaces/:id/tasks (calendar)", () => {
    it("returns tasks due in the range across all boards, inclusive at both ends", async () => {
      const { workspaceId, boardId, api } = await ownerWithBoard(ctx);
      const other = (
        await api.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Other" })
      ).json<{ id: string }>();
      const due = async (board: string, title: string, dueDate: string | null) =>
        api.post(`/api/v1/boards/${board}/tasks`, { title, dueDate });
      await due(boardId, "april", "2024-04-30");
      await due(boardId, "first", "2024-05-01");
      await due(other.id, "middle", "2024-05-15");
      await due(boardId, "last", "2024-05-31");
      await due(boardId, "june", "2024-06-01");
      await due(boardId, "undated", null);

      const res = await api.get(
        `/api/v1/workspaces/${workspaceId}/tasks?dueFrom=2024-05-01&dueTo=2024-05-31`,
      );
      expect(res.statusCode).toBe(200);
      expect(res.json<TaskList>().items.map((t) => t.title)).toEqual(["first", "middle", "last"]);
    });

    it.each([
      ["dueFrom=2024-05-01", "querystring.dueTo"],
      ["dueFrom=NaN&dueTo=2024-05-31", "querystring.dueFrom"],
      ["dueFrom=2024-06-01&dueTo=2024-05-01", "querystring.dueTo"],
      ["dueFrom=2020-01-01&dueTo=2024-01-01", "querystring.dueTo"],
    ])("rejects ?%s", async (query, path) => {
      const { workspaceId, api } = await ownerWithBoard(ctx);
      const res = await api.get(`/api/v1/workspaces/${workspaceId}/tasks?${query}`);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.map((d: { path: string }) => d.path)).toContain(path);
    });
  });
});
