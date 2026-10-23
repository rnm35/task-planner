import type { Task, TaskList, TaskStatus } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { ownerWithBoard, setupIntegration, waitForLockWaiters } from "./helpers";

/* Optimistic concurrency (task `version`) and drag-and-drop moves (POST /tasks/:id/move). */
const ctx = setupIntegration();

type Api = Awaited<ReturnType<typeof ownerWithBoard>>["api"];

async function addTasks(api: Api, boardId: string, titles: string[], status: TaskStatus = "todo") {
  const tasks: Task[] = [];
  for (const title of titles) {
    tasks.push((await api.post(`/api/v1/boards/${boardId}/tasks`, { title, status })).json<Task>());
  }
  return tasks;
}

async function column(api: Api, boardId: string, status: TaskStatus) {
  const items = (await api.get(`/api/v1/boards/${boardId}/tasks`)).json<TaskList>().items;
  return items.filter((t) => t.status === status);
}

const titles = (tasks: Task[]) => tasks.map((t) => t.title);

function move(api: Api, task: Task, status: TaskStatus, afterId: string | null) {
  return api.post(`/api/v1/tasks/${task.id}/move`, { version: task.version, status, afterId });
}

describe("optimistic concurrency", () => {
  it("refuses an update based on an old version (409) and leaves the task alone", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [task] = await addTasks(api, boardId, ["Original"]);
    expect(
      (await api.patch(`/api/v1/tasks/${task!.id}`, { version: 1, title: "First edit" }))
        .statusCode,
    ).toBe(200);

    // A second client still holding version 1.
    const stale = await api.patch(`/api/v1/tasks/${task!.id}`, { version: 1, title: "Stale" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("CONFLICT");
    expect((await api.get(`/api/v1/tasks/${task!.id}`)).json<Task>()).toMatchObject({
      title: "First edit",
      version: 2,
    });
  });

  it("of two simultaneous edits from the same version, exactly one wins", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [task] = await addTasks(api, boardId, ["Original"]);

    // Force the race: hold the task's row lock, so both requests have read version 1 and are
    // queued at their UPDATE before either can write.
    const blocker = await ctx.database.pool.connect();
    await blocker.query("begin");
    await blocker.query("select 1 from tasks where id = $1 for update", [task!.id]);
    const requests = Promise.all([
      api.patch(`/api/v1/tasks/${task!.id}`, { version: 1, title: "Alice" }),
      api.patch(`/api/v1/tasks/${task!.id}`, { version: 1, title: "Bob" }),
    ]);
    await waitForLockWaiters(ctx, 2);
    await blocker.query("commit");
    blocker.release();
    const results = await requests;

    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.statusCode === 200)!.json<Task>();
    expect((await api.get(`/api/v1/tasks/${task!.id}`)).json<Task>()).toMatchObject({
      title: winner.title,
      version: 2,
    });
  });

  it("a stale move is refused too", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [task] = await addTasks(api, boardId, ["A"]);
    await api.patch(`/api/v1/tasks/${task!.id}`, { version: 1, priority: "high" });
    const response = await move(api, task!, "done", null);
    expect(response.statusCode).toBe(409);
    expect((await api.get(`/api/v1/tasks/${task!.id}`)).json<Task>().status).toBe("todo");
  });
});

describe("POST /tasks/:id/move", () => {
  it("moves a task to the top of its column, changing only that task", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a, b, c] = await addTasks(api, boardId, ["A", "B", "C"]);

    const response = await move(api, c!, "todo", null);
    expect(response.statusCode).toBe(200);
    expect(response.json<Task>()).toMatchObject({ status: "todo", version: 2 });

    const after = await column(api, boardId, "todo");
    expect(titles(after)).toEqual(["C", "A", "B"]);
    // A and B are untouched: same key, same version.
    expect(after.find((t) => t.id === a!.id)).toMatchObject({ position: a!.position, version: 1 });
    expect(after.find((t) => t.id === b!.id)).toMatchObject({ position: b!.position, version: 1 });
  });

  it("moves a task between two others and to the end", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a, b, c] = await addTasks(api, boardId, ["A", "B", "C"]);

    await move(api, a!, "todo", b!.id);
    expect(titles(await column(api, boardId, "todo"))).toEqual(["B", "A", "C"]);

    const [, movedA] = await column(api, boardId, "todo");
    await move(api, movedA!, "todo", c!.id);
    expect(titles(await column(api, boardId, "todo"))).toEqual(["B", "C", "A"]);
  });

  it("dropping a task where it already is keeps the order", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a, b] = await addTasks(api, boardId, ["A", "B", "C"]);
    expect((await move(api, b!, "todo", a!.id)).statusCode).toBe(200);
    expect(titles(await column(api, boardId, "todo"))).toEqual(["A", "B", "C"]);
  });

  it("moves a task into another column at the chosen place", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [todo] = await addTasks(api, boardId, ["Todo"]);
    const [x] = await addTasks(api, boardId, ["X", "Y"], "done");

    const response = await move(api, todo!, "done", x!.id);
    expect(response.json<Task>().status).toBe("done");
    expect(titles(await column(api, boardId, "done"))).toEqual(["X", "Todo", "Y"]);
    expect(await column(api, boardId, "todo")).toEqual([]);
  });

  it("moves a task into an empty column", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [task] = await addTasks(api, boardId, ["A"]);
    expect((await move(api, task!, "inprogress", null)).statusCode).toBe(200);
    expect(titles(await column(api, boardId, "inprogress"))).toEqual(["A"]);
  });

  it("refuses an anchor that is no longer in that column, or not on the board (409)", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a, b] = await addTasks(api, boardId, ["A", "B"]);
    // B is in "todo", not "done": the client's view is out of date.
    expect((await move(api, a!, "done", b!.id)).statusCode).toBe(409);

    const other = await ownerWithBoard(ctx);
    const [foreign] = await addTasks(other.api, other.boardId, ["Elsewhere"]);
    expect((await move(api, a!, "todo", foreign!.id)).statusCode).toBe(409);

    await api.delete(`/api/v1/tasks/${b!.id}`);
    expect((await move(api, a!, "todo", b!.id)).statusCode).toBe(409);
    expect((await api.get(`/api/v1/tasks/${a!.id}`)).json<Task>().version).toBe(1);
  });

  it("rejects placing a task after itself, and malformed bodies (400)", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a] = await addTasks(api, boardId, ["A"]);
    expect((await move(api, a!, "todo", a!.id)).statusCode).toBe(400);
    for (const body of [
      { status: "todo", afterId: null },
      { version: 1, afterId: null },
      { version: 1, status: "blocked", afterId: null },
      { version: 1, status: "todo", afterId: "not-a-uuid" },
      { version: 1, status: "todo" },
    ]) {
      expect((await api.post(`/api/v1/tasks/${a!.id}/move`, body)).statusCode).toBe(400);
    }
  });

  it("two tasks dropped into the same gap at once both land, in some order", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    const [a, , , d, e] = await addTasks(api, boardId, ["A", "B", "C", "D", "E"]);
    // Both drop directly after A. The board lock serialises them, so the second sees the
    // first's new key and they can't collide on the unique (board, status, position) index.
    const results = await Promise.all([move(api, d!, "todo", a!.id), move(api, e!, "todo", a!.id)]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    const order = titles(await column(api, boardId, "todo"));
    expect(order[0]).toBe("A");
    expect(order.slice(1, 3).sort()).toEqual(["D", "E"]);
    expect(order.slice(3)).toEqual(["B", "C"]);
  });

  it("keeps working when tasks are dropped into the same gap many times", async () => {
    const { boardId, api } = await ownerWithBoard(ctx);
    await addTasks(api, boardId, ["A", "B", "C"]);
    // Repeatedly move whichever task is last to sit directly after the first: always the gap
    // right after A, which is the worst case for key length.
    for (let i = 0; i < 30; i++) {
      const current = await column(api, boardId, "todo");
      const last = current.at(-1)!;
      expect((await move(api, last, "todo", current[0]!.id)).statusCode).toBe(200);
    }
    const final = await column(api, boardId, "todo");
    expect(final).toHaveLength(3);
    expect(final[0]!.title).toBe("A");
    const keys = final.map((t) => t.position);
    expect([...keys].sort()).toEqual(keys);
  });
});
