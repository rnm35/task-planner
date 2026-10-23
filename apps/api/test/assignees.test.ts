import type { Board, Task, WorkspaceRole } from "@taskplanner/shared";
import { eq } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { tasks, users as usersTable } from "../src/db/schema";
import { as, createUser, createWorkspace, setupIntegration, waitForLockWaiters } from "./helpers";

/* Task assignees: one per task, always a member of the task's workspace. */
const ctx = setupIntegration();

async function fixture() {
  const users = {
    owner: await createUser(ctx, "owner"),
    editor: await createUser(ctx, "editor"),
    viewer: await createUser(ctx, "viewer"),
    outsider: await createUser(ctx, "outsider"),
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
  const task = (await editor.post(`/api/v1/boards/${board.id}/tasks`, { title: "T" })).json<Task>();
  return { users, workspaceId, boardId: board.id, task, editor, owner: as(ctx, users.owner) };
}

describe("assigning", () => {
  it("assigns on create, and unassigned is the default", async () => {
    const { users, boardId, editor } = await fixture();
    const assigned = await editor.post(`/api/v1/boards/${boardId}/tasks`, {
      title: "Mine",
      assigneeId: users.editor,
    });
    expect(assigned.statusCode).toBe(201);
    expect(assigned.json<Task>().assigneeId).toBe(users.editor);
    const plain = await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Nobody's" });
    expect(plain.json<Task>().assigneeId).toBeNull();
  });

  it("assigns and unassigns with PATCH, bumping the version", async () => {
    const { users, task, editor } = await fixture();
    // Any member can be responsible for a task, viewers included.
    const assigned = await editor.patch(`/api/v1/tasks/${task.id}`, {
      version: 1,
      assigneeId: users.viewer,
    });
    expect(assigned.json<Task>()).toMatchObject({ assigneeId: users.viewer, version: 2 });

    const cleared = await editor.patch(`/api/v1/tasks/${task.id}`, {
      version: 2,
      assigneeId: null,
    });
    expect(cleared.json<Task>()).toMatchObject({ assigneeId: null, version: 3 });
    // Leaving the field out leaves the assignee alone.
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 3, assigneeId: users.owner });
    const renamed = await editor.patch(`/api/v1/tasks/${task.id}`, { version: 4, title: "New" });
    expect(renamed.json<Task>().assigneeId).toBe(users.owner);
  });

  it("refuses someone outside the workspace, or an unknown user (400)", async () => {
    const { users, boardId, task, editor } = await fixture();
    for (const assigneeId of [users.outsider, "00000000-0000-4000-8000-000000000000"]) {
      const response = await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, assigneeId });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.details).toEqual([
        { path: "body.assigneeId", message: "Not a member of this workspace" },
      ]);
      const created = await editor.post(`/api/v1/boards/${boardId}/tasks`, {
        title: "T",
        assigneeId,
      });
      expect(created.statusCode).toBe(400);
    }
    expect((await editor.get(`/api/v1/tasks/${task.id}`)).json<Task>().version).toBe(1);
  });

  it("validates the id's shape", async () => {
    const { task, editor } = await fixture();
    const response = await editor.patch(`/api/v1/tasks/${task.id}`, {
      version: 1,
      assigneeId: "not-a-uuid",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.details[0].path).toBe("body.assigneeId");
  });

  it("needs write access: a viewer can't assign (403)", async () => {
    const { users, task } = await fixture();
    const response = await as(ctx, users.viewer).patch(`/api/v1/tasks/${task.id}`, {
      version: 1,
      assigneeId: users.viewer,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe("when the assignee leaves the workspace", () => {
  it("removing a member unassigns them from that workspace's tasks only, and announces it", async () => {
    const { users, workspaceId, task, editor, owner } = await fixture();
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, assigneeId: users.viewer });

    // The same person is also a member, and assignee, elsewhere.
    const otherWorkspace = await createWorkspace(ctx, [
      [users.owner, "owner"],
      [users.viewer, "editor"],
    ]);
    const otherBoard = (
      await owner.post(`/api/v1/workspaces/${otherWorkspace}/boards`, { name: "Other" })
    ).json<Board>();
    const elsewhere = (
      await owner.post(`/api/v1/boards/${otherBoard.id}/tasks`, {
        title: "Elsewhere",
        assigneeId: users.viewer,
      })
    ).json<Task>();

    const listener = new pg.Client({
      connectionString: ctx.database.pool.options.connectionString,
    });
    await listener.connect();
    const notified: string[] = [];
    listener.on("notification", (message) => notified.push(message.payload ?? ""));
    await listener.query("LISTEN board_changes");
    try {
      const removed = await owner.delete(
        `/api/v1/workspaces/${workspaceId}/members/${users.viewer}`,
      );
      expect(removed.statusCode).toBe(204);

      expect((await editor.get(`/api/v1/tasks/${task.id}`)).json<Task>()).toMatchObject({
        assigneeId: null,
        version: 3,
      });
      expect((await owner.get(`/api/v1/tasks/${elsewhere.id}`)).json<Task>().assigneeId).toBe(
        users.viewer,
      );
      // Live clients are told the task changed.
      await expect
        .poll(() => notified.map((payload) => JSON.parse(payload) as { taskId?: string }))
        .toContainEqual(expect.objectContaining({ kind: "task", taskId: task.id }));
    } finally {
      await listener.end();
    }
  });

  it("leaving also unassigns", async () => {
    const { users, workspaceId, task, editor } = await fixture();
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, assigneeId: users.editor });
    await editor.delete(`/api/v1/workspaces/${workspaceId}/members/${users.editor}`);
    const [row] = await ctx.database.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.assigneeId).toBeNull();
  });

  it("a deleted account is unassigned by the database (ON DELETE SET NULL)", async () => {
    const { users, task, editor } = await fixture();
    await editor.patch(`/api/v1/tasks/${task.id}`, { version: 1, assigneeId: users.viewer });
    await ctx.database.db.delete(usersTable).where(eq(usersTable.id, users.viewer));
    const [row] = await ctx.database.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.assigneeId).toBeNull();
  });

  it("an assignment racing the assignee's removal can't leave the task assigned to a non-member", async () => {
    const { users, workspaceId, task, editor } = await fixture();

    // Another connection is in the middle of removing the viewer: it has deleted the membership
    // row but not committed. The assignment must wait for that outcome, not read the old row.
    const remover = await ctx.database.pool.connect();
    await remover.query("begin");
    await remover.query("delete from memberships where workspace_id = $1 and user_id = $2", [
      workspaceId,
      users.viewer,
    ]);
    const assignment = editor.patch(`/api/v1/tasks/${task.id}`, {
      version: 1,
      assigneeId: users.viewer,
    });
    await waitForLockWaiters(ctx, 1);
    await remover.query("commit");
    remover.release();

    const response = await assignment;
    expect(response.statusCode).toBe(400);
    const [row] = await ctx.database.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row?.assigneeId).toBeNull();
  });
});
