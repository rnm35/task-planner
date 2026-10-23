import type { CreatedInvite, MeResponse, Task } from "@taskplanner/shared";
import { FakeAiProvider } from "./fake-ai";
import { describe, expect, it } from "vitest";
import { as, createUser, createWorkspace, setupIntegration, type TestContext } from "./helpers";

/*
 * Authorisation matrix: every workspace-scoped /api/v1 endpoint × every kind of caller.
 *
 *   unauthenticated         → 401 everywhere
 *   outsider (other tenant) → 404 everywhere: can't read, can't write, can't even learn the ID exists
 *   viewer                  → "read" endpoints only, otherwise 403
 *   editor                  → "read" and "write", 403 for "manage"
 *   owner                   → everything
 *
 * Adding an endpoint means adding a row here. (Invite preview/accept aren't scoped to a
 * workspace the caller belongs to; they are covered in workspaces.test.ts.)
 */

// A fake AI provider, so the AI endpoint answers too (no network, no cost).
const ctx = setupIntegration({ ai: new FakeAiProvider() });

interface Fixture {
  workspaceId: string;
  boardId: string;
  taskId: string;
  /** A viewer who is the subject of the member endpoints. */
  targetUserId: string;
  inviteId: string;
}

type Requirement = "read" | "write" | "manage";

interface Endpoint {
  name: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: (f: Fixture) => string;
  body?: unknown;
  requires: Requirement;
}

const ENDPOINTS: Endpoint[] = [
  // Workspace
  {
    name: "rename workspace",
    method: "PATCH",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}`,
    body: { name: "Renamed" },
    requires: "manage",
  },
  {
    name: "delete workspace",
    method: "DELETE",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}`,
    requires: "manage",
  },
  // Members
  {
    name: "list members",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/members`,
    requires: "read",
  },
  {
    name: "change a member's role",
    method: "PATCH",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/members/${f.targetUserId}`,
    body: { role: "editor" },
    requires: "manage",
  },
  {
    name: "remove another member",
    method: "DELETE",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/members/${f.targetUserId}`,
    requires: "manage",
  },
  // Invites
  {
    name: "list invites",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/invites`,
    requires: "manage",
  },
  {
    name: "create invite",
    method: "POST",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/invites`,
    body: { role: "viewer" },
    requires: "manage",
  },
  {
    name: "revoke invite",
    method: "DELETE",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/invites/${f.inviteId}`,
    requires: "manage",
  },
  // Boards
  {
    name: "list boards",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/boards`,
    requires: "read",
  },
  {
    name: "create board",
    method: "POST",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/boards`,
    body: { name: "X" },
    requires: "write",
  },
  {
    name: "calendar tasks",
    method: "GET",
    url: (f) => `/api/v1/workspaces/${f.workspaceId}/tasks?dueFrom=2024-01-01&dueTo=2024-12-31`,
    requires: "read",
  },
  { name: "get board", method: "GET", url: (f) => `/api/v1/boards/${f.boardId}`, requires: "read" },
  {
    name: "rename board",
    method: "PATCH",
    url: (f) => `/api/v1/boards/${f.boardId}`,
    body: { name: "Y" },
    requires: "write",
  },
  {
    name: "delete board",
    method: "DELETE",
    url: (f) => `/api/v1/boards/${f.boardId}`,
    requires: "write",
  },
  // Tasks
  {
    name: "list board tasks",
    method: "GET",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    requires: "read",
  },
  {
    name: "create task",
    method: "POST",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    body: { title: "New" },
    requires: "write",
  },
  {
    name: "clear board",
    method: "DELETE",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks`,
    requires: "write",
  },
  {
    name: "draft task with AI",
    method: "POST",
    url: (f) => `/api/v1/boards/${f.boardId}/tasks/draft`,
    body: { text: "Write the report by Friday", today: "2026-10-23" },
    requires: "write",
  },
  {
    name: "board activity",
    method: "GET",
    url: (f) => `/api/v1/boards/${f.boardId}/activity`,
    requires: "read",
  },
  { name: "get task", method: "GET", url: (f) => `/api/v1/tasks/${f.taskId}`, requires: "read" },
  {
    name: "update task",
    method: "PATCH",
    url: (f) => `/api/v1/tasks/${f.taskId}`,
    body: { version: 1, title: "Changed" },
    requires: "write",
  },
  {
    name: "move task",
    method: "POST",
    url: (f) => `/api/v1/tasks/${f.taskId}/move`,
    body: { version: 1, status: "done", afterId: null },
    requires: "write",
  },
  {
    name: "list comments",
    method: "GET",
    url: (f) => `/api/v1/tasks/${f.taskId}/comments`,
    requires: "read",
  },
  {
    name: "add comment",
    method: "POST",
    url: (f) => `/api/v1/tasks/${f.taskId}/comments`,
    body: { body: "Looks good" },
    requires: "write",
  },
  {
    name: "delete task",
    method: "DELETE",
    url: (f) => `/api/v1/tasks/${f.taskId}`,
    requires: "write",
  },
];

/**
 * Workspace A (owner, editor, viewer, plus a second viewer who is the target of member
 * changes) with a board, a task and a pending invite; an outsider owns workspace B.
 */
async function fixture(context: TestContext) {
  const owner = await createUser(context, "owner");
  const editor = await createUser(context, "editor");
  const viewer = await createUser(context, "viewer");
  const target = await createUser(context, "target");
  const outsider = await createUser(context, "outsider");
  const workspaceId = await createWorkspace(context, [
    [owner, "owner"],
    [editor, "editor"],
    [viewer, "viewer"],
    [target, "viewer"],
  ]);
  await createWorkspace(context, [[outsider, "owner"]], "Outsider's workspace");
  const api = as(context, owner);
  const board = (
    await api.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Board" })
  ).json<{ id: string }>();
  const task = (
    await api.post(`/api/v1/boards/${board.id}/tasks`, { title: "Task", dueDate: "2024-05-15" })
  ).json<Task>();
  const invite = (
    await api.post(`/api/v1/workspaces/${workspaceId}/invites`, { role: "editor" })
  ).json<CreatedInvite>();
  return {
    users: { owner, editor, viewer, outsider },
    ids: {
      workspaceId,
      boardId: board.id,
      taskId: task.id,
      targetUserId: target,
      inviteId: invite.id,
    },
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

const ALLOWED = {
  read: ["viewer", "editor", "owner"],
  write: ["editor", "owner"],
  manage: ["owner"],
};

describe.each(ENDPOINTS)("$method $name (requires $requires)", (endpoint) => {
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

  it.each(["viewer", "editor", "owner"] as const)("as %s", async (role) => {
    const { users, ids } = await fixture(ctx);
    const res = await send(users[role], endpoint, ids);
    if (ALLOWED[endpoint.requires].includes(role)) {
      expect([200, 201, 204]).toContain(res.statusCode);
    } else {
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("FORBIDDEN");
    }
  });
});

describe("cross-tenant writes leave data untouched", () => {
  it("an outsider's PATCH and DELETE change nothing", async () => {
    const { users, ids } = await fixture(ctx);
    const outsider = as(ctx, users.outsider);
    await outsider.patch(`/api/v1/tasks/${ids.taskId}`, { version: 1, title: "Hacked" });
    await outsider.post(`/api/v1/tasks/${ids.taskId}/move`, {
      version: 1,
      status: "done",
      afterId: null,
    });
    await outsider.delete(`/api/v1/tasks/${ids.taskId}`);
    await outsider.patch(`/api/v1/boards/${ids.boardId}`, { name: "Hacked" });
    await outsider.delete(`/api/v1/boards/${ids.boardId}/tasks`);
    await outsider.patch(`/api/v1/workspaces/${ids.workspaceId}`, { name: "Hacked" });
    await outsider.patch(`/api/v1/workspaces/${ids.workspaceId}/members/${users.outsider}`, {
      role: "owner",
    });

    const owner = as(ctx, users.owner);
    expect((await owner.get(`/api/v1/tasks/${ids.taskId}`)).json<Task>().title).toBe("Task");
    expect((await owner.get(`/api/v1/boards/${ids.boardId}`)).json<{ name: string }>().name).toBe(
      "Board",
    );
    const me = (await owner.get("/api/v1/me")).json<MeResponse>();
    expect(me.workspaces[0]?.name).toBe("Workspace");
    const members = (await owner.get(`/api/v1/workspaces/${ids.workspaceId}/members`)).json<{
      items: Array<{ userId: string }>;
    }>().items;
    expect(members.map((m) => m.userId)).not.toContain(users.outsider);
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
