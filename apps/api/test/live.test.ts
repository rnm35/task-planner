import {
  LIVE_CLOSE_CODES,
  type Board,
  type BoardEvent,
  type Task,
  type WorkspaceRole,
} from "@taskplanner/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { buildApp, type App } from "../src/app";
import { createAuth } from "../src/auth";
import { captureEmailSender } from "../src/email";
import { notifyChange } from "../src/realtime/changes";
import {
  as,
  createUser,
  createWorkspace,
  setupIntegration,
  TEST_APP_ORIGIN,
  TEST_USER_HEADER,
  testConfig,
} from "./helpers";

/* Real-time board updates over WebSocket (src/http/routes/live.ts, src/realtime/). */
const ctx = setupIntegration();

interface Live {
  socket: WebSocket;
  events: BoardEvent[];
  closeCode: () => number | undefined;
}

const open: WebSocket[] = [];
afterEach(() => {
  for (const socket of open.splice(0)) socket.terminate();
});

async function connect(
  userId: string | null,
  boardId: string,
  options: { app?: App; headers?: Record<string, string> } = {},
): Promise<Live> {
  const events: BoardEvent[] = [];
  let code: number | undefined;
  const socket = await (options.app ?? ctx.app).injectWS(
    `/api/v1/boards/${boardId}/live`,
    {
      headers: {
        origin: TEST_APP_ORIGIN,
        ...(userId && { [TEST_USER_HEADER]: userId }),
        ...options.headers,
      },
    },
    {
      onInit(ws) {
        ws.on("message", (data) => {
          const text = Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? Buffer.from(data)
              : data;
          events.push(JSON.parse(text.toString("utf8")) as BoardEvent);
        });
        ws.on("close", (closeCode) => {
          code = closeCode;
        });
      },
    },
  );
  open.push(socket);
  return { socket, events, closeCode: () => code };
}

/** Waits until an event matching `match` has arrived, and returns it. */
async function nextEvent(live: Live, match: (event: BoardEvent) => boolean): Promise<BoardEvent> {
  return vi.waitFor(
    () => {
      const event = live.events.find(match);
      if (!event) throw new Error("not yet");
      return event;
    },
    { timeout: 5_000, interval: 10 },
  );
}

/** A workspace with an owner, an editor and a viewer, and one board. */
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
    await editor.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Live" })
  ).json<Board>();
  return { users, workspaceId, boardId: board.id, editor, owner: as(ctx, users.owner) };
}

describe("opening a live connection", () => {
  it("needs a session (401)", async () => {
    const { boardId } = await fixture();
    await expect(connect(null, boardId)).rejects.toThrow("401");
  });

  it("needs our Origin: another site can't open one with the visitor's session (403)", async () => {
    const { users, boardId } = await fixture();
    await expect(
      connect(users.viewer, boardId, { headers: { origin: "https://evil.example" } }),
    ).rejects.toThrow("403");
  });

  it("is refused for someone outside the workspace (404), and for a malformed id (400)", async () => {
    const { users, boardId } = await fixture();
    await expect(connect(users.outsider, boardId)).rejects.toThrow("404");
    await expect(connect(users.viewer, "not-a-uuid")).rejects.toThrow("400");
  });

  it("is open to every member, viewers included, and starts with a resync", async () => {
    const { users, boardId } = await fixture();
    for (const role of ["viewer", "editor", "owner"] as const) {
      const live = await connect(users[role], boardId);
      expect(await nextEvent(live, (e) => e.type === "resync")).toEqual({
        type: "resync",
        boardId,
      });
    }
  });
});

describe("events", () => {
  it("pushes created, updated, moved and deleted tasks with their current state", async () => {
    const { users, boardId, editor } = await fixture();
    const live = await connect(users.viewer, boardId);

    const created = (
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })
    ).json<Task>();
    expect(await nextEvent(live, (e) => e.type === "task.upserted")).toEqual({
      type: "task.upserted",
      boardId,
      task: created,
    });

    const updated = (
      await editor.patch(`/api/v1/tasks/${created.id}`, { version: 1, title: "Renamed" })
    ).json<Task>();
    expect(
      await nextEvent(live, (e) => e.type === "task.upserted" && e.task.version === 2),
    ).toMatchObject({ task: updated });

    await editor.post(`/api/v1/tasks/${created.id}/move`, {
      version: 2,
      status: "done",
      afterId: null,
    });
    expect(
      await nextEvent(live, (e) => e.type === "task.upserted" && e.task.version === 3),
    ).toMatchObject({ task: { status: "done" } });

    await editor.delete(`/api/v1/tasks/${created.id}`);
    expect(await nextEvent(live, (e) => e.type === "task.deleted")).toEqual({
      type: "task.deleted",
      boardId,
      taskId: created.id,
    });
  });

  it("only pushes changes to the board being watched", async () => {
    const { users, workspaceId, boardId, editor } = await fixture();
    const other = (
      await editor.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "Other" })
    ).json<Board>();
    const live = await connect(users.viewer, boardId);

    await editor.post(`/api/v1/boards/${other.id}/tasks`, { title: "Elsewhere" });
    await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Here" });
    // Notifications are handled in commit order, so once "Here" has arrived, "Elsewhere"
    // would have too.
    await nextEvent(live, (e) => e.type === "task.upserted" && e.task.title === "Here");
    expect(live.events.filter((e) => e.type === "task.upserted")).toHaveLength(1);
  });

  it("pushes board renames and clears", async () => {
    const { users, boardId, editor } = await fixture();
    const live = await connect(users.viewer, boardId);
    await editor.patch(`/api/v1/boards/${boardId}`, { name: "New name" });
    expect(await nextEvent(live, (e) => e.type === "board.updated")).toMatchObject({
      board: { id: boardId, name: "New name" },
    });
    await editor.delete(`/api/v1/boards/${boardId}/tasks`);
    expect(await nextEvent(live, (e) => e.type === "board.cleared")).toEqual({
      type: "board.cleared",
      boardId,
    });
  });

  it("announces a deleted board, then closes the connection (no access)", async () => {
    const { users, boardId, editor } = await fixture();
    const live = await connect(users.viewer, boardId);
    await editor.delete(`/api/v1/boards/${boardId}`);
    await nextEvent(live, (e) => e.type === "board.deleted");
    await vi.waitFor(() => expect(live.closeCode()).toBe(LIVE_CLOSE_CODES.NO_ACCESS));
  });

  it("sends nothing for a change whose transaction rolled back", async () => {
    const { users, boardId, editor } = await fixture();
    const [first, second] = [
      (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "First" })).json<Task>(),
      (await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Second" })).json<Task>(),
    ];
    const live = await connect(users.viewer, boardId);
    await nextEvent(live, (e) => e.type === "resync");

    await ctx.database.db
      .transaction(async (tx) => {
        await notifyChange(tx, { kind: "task", boardId, taskId: first.id });
        throw new Error("roll back");
      })
      .catch(() => undefined);
    await editor.patch(`/api/v1/tasks/${second.id}`, { version: 1, title: "Committed" });

    await nextEvent(live, (e) => e.type === "task.upserted" && e.task.id === second.id);
    expect(live.events.some((e) => e.type === "task.upserted" && e.task.id === first.id)).toBe(
      false,
    );
  });
});

describe("access changes on an open connection", () => {
  it("closes a removed member's connection straight away", async () => {
    const { users, workspaceId, boardId, owner } = await fixture();
    const live = await connect(users.viewer, boardId);
    await owner.delete(`/api/v1/workspaces/${workspaceId}/members/${users.viewer}`);
    await vi.waitFor(() => expect(live.closeCode()).toBe(LIVE_CLOSE_CODES.NO_ACCESS), {
      timeout: 5_000,
    });
  });

  it("keeps the connection when a member's role changes but they can still read", async () => {
    const { users, workspaceId, boardId, owner, editor } = await fixture();
    const live = await connect(users.viewer, boardId);
    await owner.patch(`/api/v1/workspaces/${workspaceId}/members/${users.viewer}`, {
      role: "editor",
    });
    await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Still listening" });
    await nextEvent(live, (e) => e.type === "task.upserted");
    expect(live.closeCode()).toBeUndefined();
  });
});

describe("more than one API instance", () => {
  it("a change made through one instance reaches clients of another (via Postgres NOTIFY)", async () => {
    const { users, boardId, editor } = await fixture();
    const second = await secondApp();
    try {
      const live = await connect(users.viewer, boardId, { app: second });
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Via instance one" });
      expect(await nextEvent(live, (e) => e.type === "task.upserted")).toMatchObject({
        task: { title: "Via instance one" },
      });
    } finally {
      await second.close();
    }
  });

  it("periodically re-checks the session and closes the connection when it has ended", async () => {
    const { users, boardId } = await fixture();
    const signedOut = new Set<string>();
    const second = await secondApp({
      resolveActor: async (request) => {
        const userId = request.headers[TEST_USER_HEADER];
        return typeof userId === "string" && !signedOut.has(userId) ? { userId } : null;
      },
      revalidateIntervalMs: 50,
    });
    try {
      const live = await connect(users.viewer, boardId, { app: second });
      signedOut.add(users.viewer);
      await vi.waitFor(() => expect(live.closeCode()).toBe(LIVE_CLOSE_CODES.UNAUTHENTICATED), {
        timeout: 5_000,
      });
    } finally {
      await second.close();
    }
  });
});

async function secondApp(
  options: {
    resolveActor?: NonNullable<Parameters<typeof buildApp>[0]["resolveActor"]>;
    revalidateIntervalMs?: number;
  } = {},
) {
  const config = testConfig();
  const app = await buildApp({
    config,
    db: ctx.database.db,
    pool: ctx.database.pool,
    auth: createAuth(ctx.database.db, config, captureEmailSender()),
    resolveActor:
      options.resolveActor ??
      (async (request) => {
        const userId = request.headers[TEST_USER_HEADER];
        return typeof userId === "string" ? { userId } : null;
      }),
    realtime: { revalidateIntervalMs: options.revalidateIntervalMs ?? 30_000 },
  });
  await app.ready();
  return app;
}
