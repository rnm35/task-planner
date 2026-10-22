import type { MeResponse, Task } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { as, createUser, createWorkspace, setupIntegration, type TestContext } from "./helpers";

/*
 * Authorisation matrix: every /api/v1 endpoint × every kind of caller.
 *
 *   unauthenticated        → 401 everywhere
 *   outsider (other tenant) → 404 everywhere: can't read, can't write, can't even learn the ID exists
 *   viewer                 → reads OK, writes 403
 *   editor                 → reads and writes OK
 *
 * Adding an endpoint means adding a row here.
 */

const ctx = setupIntegration();

interface Fixture {
  workspaceId: string;
  boardId: string;
  taskId: string;
}

interface Endpoint {
  name: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: (f: Fixture) => string;
  body?: unknown;
  write: boolean;
}

const ENDPOINTS: Endpoint[] = [
  {
    name: "list boards",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/boards`,
    write: false,
  },
  {
    name: "create board",
    method: "POST",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/boards`,
    body: { name: "X" },
    write: true,
  },
  {
    name: "calendar tasks",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/tasks?dueFrom=2024-01-01&dueTo=2024-12-31`,
    write: false,
  },
  { name: "get board", method: "GET", url: (f) => `/api/v1/boards/${f.boardId}`, write: false },
  {
    name: "rename board",
    method: "PATCH",
    url: (f) => `/api/v1/boards/${f.boardId}`,
    body: { name: "Y" },
    write: true,
  },
  {
    name: "delete board",
    method: "DELETE",
    url: (f) => `/api/v1/boards/${f.boardId}`,
    write: true,
  },
  {
    name: "list board tasks",
    method: "GET",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    write: false,
  },
  {
    name: "create task",
    method: "POST",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    body: { title: "New" },
    write: true,
  },
  {
    name: "clear board",
    method: "DELETE",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    write: true,
  },
  { name: "get task", method: "GET", url: (f) => `/api/v1/tasks/${f.taskId}`, write: false },
  {
    name: "update task",
    method: "PATCH",
    url: (f) => `/api/v1/tasks/${f.taskId}`,
    body: { title: "Changed" },
    write: true,
  },
  { name: "delete task", method: "DELETE", url: (f) => `/api/v1/tasks/${f.taskId}`, write: true },
];

/** Workspace A (owner, editor, viewer) with one board and task; an outsider owns workspace B. */
async function fixture(context: TestContext) {
  const owner = await createUser(context, "owner");
  const editor = await createUser(context, "editor");
  const viewer = await createUser(context, "viewer");
  const outsider = await createUser(context, "outsider");
  const workspaceId = await createWorkspace(context, [
    [owner, "owner"],
    [editor, "editor"],
    [viewer, "viewer"],
  ]);
  await createWorkspace(context, [[outsider, "owner"]], "Outsider's workspace");
  const api = as(context, owner);
  const board = (
    await api.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Board" })
  ).json<{ id: string }>();
  const task = (
    await api.post(`/api/v1/boards/${board.id}/tasks`, { title: "Task", dueDate: "2024-05-15" })
  ).json<Task>();
  return {
    users: { owner, editor, viewer, outsider },
    ids: { workspaceId, boardId: board.id, taskId: task.id },
  };
}

function send(userId: string | null, endpoint: Endpoint, ids: Fixture) {
  const headers = userId ? { "x-test-user-id": userId } : {};
  return ctx.app.inject({
    method: endpoint.method,
    url: endpoint.url(ids),
    headers,
    ...(endpoint.body !== undefined && { payload: endpoint.body as object }),
  });
}

describe.each(ENDPOINTS)("$method $name", (endpoint) => {
  it("rejects unauthenticated requests with 401", async () => {
    const { ids } = await fixture(ctx);
    const res = await send(null, endpoint, ids);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHENTICATED");
  });

  it("hides other tenants' resources from outsiders (404, IDOR)", async () => {
    const { users, ids } = await fixture(ctx);
    const res = await send(users.outsider, endpoint, ids);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it(endpoint.write ? "forbids viewers (403)" : "allows viewers", async () => {
    const { users, ids } = await fixture(ctx);
    const res = await send(users.viewer, endpoint, ids);
    if (endpoint.write) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("FORBIDDEN");
    } else {
      expect(res.statusCode).toBe(200);
    }
  });

  it("allows editors", async () => {
    const { users, ids } = await fixture(ctx);
    const res = await send(users.editor, endpoint, ids);
    expect([200, 201, 204]).toContain(res.statusCode);
  });
});

describe("cross-tenant writes leave data untouched", () => {
  it("an outsider's PATCH and DELETE change nothing", async () => {
    const { users, ids } = await fixture(ctx);
    const outsider = as(ctx, users.outsider);
    await outsider.patch(`/api/v1/tasks/${ids.taskId}`, { title: "Hacked" });
    await outsider.delete(`/api/v1/tasks/${ids.taskId}`);
    await outsider.patch(`/api/v1/boards/${ids.boardId}`, { name: "Hacked" });
    await outsider.delete(`/api/v1/boards/${ids.boardId}/tasks`);

    const owner = as(ctx, users.owner);
    expect((await owner.get(`/api/v1/tasks/${ids.taskId}`)).json<Task>().title).toBe("Task");
    expect((await owner.get(`/api/v1/boards/${ids.boardId}`)).json<{ name: string }>().name).toBe(
      "Board",
    );
  });

  it("an outsider can't create a task on another tenant's board", async () => {
    const { users, ids } = await fixture(ctx);
    const res = await as(ctx, users.outsider).post(`/api/v1/boards/${ids.boardId}/tasks`, {
      title: "Planted",
    });
    expect(res.statusCode).toBe(404);
    const items = (await as(ctx, users.owner).get(`/api/v1/boards/${ids.boardId}/tasks`)).json<{
      items: Task[];
    }>().items;
    expect(items.map((t) => t.title)).toEqual(["Task"]);
  });
});

describe("GET /me", () => {
  it("requires authentication", async () => {
    expect((await as(ctx, null).get("/api/v1/me")).statusCode).toBe(401);
  });

  it("returns only the caller's own workspaces with their role", async () => {
    const { users, ids } = await fixture(ctx);
    const me = (await as(ctx, users.viewer).get("/api/v1/me")).json<MeResponse>();
    expect(me.user.id).toBe(users.viewer);
    expect(me.workspaces).toEqual([{ id: ids.workspaceId, name: "Workspace", role: "viewer" }]);

    const outsiderMe = (await as(ctx, users.outsider).get("/api/v1/me")).json<MeResponse>();
    expect(outsiderMe.workspaces.map((w) => w.name)).toEqual(["Outsider's workspace"]);
  });

  it("rejects a caller whose user no longer exists", async () => {
    const res = await as(ctx, "00000000-0000-4000-8000-000000000000").get("/api/v1/me");
    expect(res.statusCode).toBe(401);
  });
});
