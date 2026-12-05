import {
  LIVE_CLOSE_CODES,
  type Board,
  type BoardEvent,
  type Comment,
  type Task,
  type WorkspaceRole,
} from "@taskplanner/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { buildApp, type App } from "../src/app";
import { createAuth } from "../src/auth";
import { captureEmailSender } from "../src/email";
import { notifyChange } from "../src/realtime/changes";
import { BoardService } from "../src/services/boards";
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

/**
 * The port an app is listening on. The tests use real TCP connections, not `injectWS`: its
 * in-memory streams never deliver the server-side "close" event, which presence depends on.
 */
const ports = new WeakMap<App, number>();
async function portOf(app: App): Promise<number> {
  let port = ports.get(app);
  if (port === undefined) {
    await app.listen({ host: "127.0.0.1", port: 0 });
    port = (app.server.address() as AddressInfo).port;
    ports.set(app, port);
  }
  return port;
}

async function connect(
  userId: string | null,
  boardId: string,
  options: { app?: App; headers?: Record<string, string> } = {},
): Promise<Live> {
  const port = await portOf(options.app ?? ctx.app);
  const events: BoardEvent[] = [];
  let code: number | undefined;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/boards/${boardId}/live`, {
    headers: {
      origin: TEST_APP_ORIGIN,
      ...(userId && { [TEST_USER_HEADER]: userId }),
      ...options.headers,
    },
  });
  socket.on("message", (data: Buffer) => {
    events.push(JSON.parse(data.toString("utf8")) as BoardEvent);
  });
  socket.on("close", (closeCode) => {
    code = closeCode;
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    // A refused handshake is an ordinary HTTP response (401, 403, 404, 400).
    socket.once("unexpected-response", (_request, response) => {
      reject(new Error(`Unexpected server response: ${response.statusCode}`));
    });
    socket.once("error", reject);
  });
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

  it("pushes new activity log entries", async () => {
    const { users, boardId, editor } = await fixture();
    const live = await connect(users.viewer, boardId);
    const task = (
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "Logged" })
    ).json<Task>();
    expect(await nextEvent(live, (e) => e.type === "activity.added")).toMatchObject({
      type: "activity.added",
      boardId,
      activity: {
        kind: "task.created",
        actorId: users.editor,
        taskId: task.id,
        data: { title: "Logged", status: "todo" },
      },
    });
  });

  it("pushes added, edited and deleted comments", async () => {
    const { users, boardId, editor } = await fixture();
    const task = (
      await editor.post(`/api/v1/boards/${boardId}/tasks`, { title: "T" })
    ).json<Task>();
    const live = await connect(users.viewer, boardId);

    const comment = (
      await editor.post(`/api/v1/tasks/${task.id}/comments`, { body: "On it" })
    ).json<Comment>();
    expect(await nextEvent(live, (e) => e.type === "comment.upserted")).toEqual({
      type: "comment.upserted",
      boardId,
      comment,
    });
    await editor.patch(`/api/v1/comments/${comment.id}`, { body: "Done" });
    expect(
      await nextEvent(live, (e) => e.type === "comment.upserted" && e.comment.body === "Done"),
    ).toMatchObject({ comment: { id: comment.id, editedAt: expect.any(String) } });
    await editor.delete(`/api/v1/comments/${comment.id}`);
    expect(await nextEvent(live, (e) => e.type === "comment.deleted")).toEqual({
      type: "comment.deleted",
      boardId,
      commentId: comment.id,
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
    presenceHeartbeatMs?: number;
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
    realtime: {
      revalidateIntervalMs: options.revalidateIntervalMs ?? 30_000,
      presenceHeartbeatMs: options.presenceHeartbeatMs ?? 20_000,
    },
  });
  await app.ready();
  return app;
}

describe("presence (who has the board open)", () => {
  /** Display names in the latest presence event this connection received. */
  const viewing = (live: Live) => {
    const latest = live.events.findLast((e) => e.type === "presence");
    return latest?.type === "presence" ? latest.viewers.map((v) => v.displayName) : undefined;
  };
  const expectViewing = (live: Live, names: string[]) =>
    vi.waitFor(() => expect(viewing(live)).toEqual(names), { timeout: 5_000, interval: 10 });

  it("tells everyone on the board who is there, in the order they arrived", async () => {
    const { users, boardId } = await fixture();
    const viewer = await connect(users.viewer, boardId);
    await expectViewing(viewer, ["viewer"]);
    const editor = await connect(users.editor, boardId);
    await expectViewing(editor, ["viewer", "editor"]);
    await expectViewing(viewer, ["viewer", "editor"]);
  });

  it("removes someone when they close the board", async () => {
    const { users, boardId } = await fixture();
    const viewer = await connect(users.viewer, boardId);
    const editor = await connect(users.editor, boardId);
    await expectViewing(viewer, ["viewer", "editor"]);
    editor.socket.close();
    await expectViewing(viewer, ["viewer"]);
  });

  // Regression: the handler looks the board up after the upgrade, and only then listened for
  // "close". A socket closed during that lookup (common: React's dev double-mount, or leaving a
  // board straight away) left a presence row that this instance's heartbeat kept fresh, so the
  // person showed as viewing until the API restarted, plus a leaked hub entry and ping timer.
  it("doesn't list someone whose connection closed while it was being set up", async () => {
    const { users, boardId } = await fixture();
    const viewer = await connect(users.viewer, boardId);
    await expectViewing(viewer, ["viewer"]);
    const clientsBefore = ctx.app.realtime.hub.size;

    // Hold the handler's board lookup (the editor's second call: the first is the pre-upgrade
    // check) until the editor's socket has closed.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- always called with .apply(this)
    const original = BoardService.prototype.get;
    let editorCalls = 0;
    let reachedHandler!: () => void;
    const handlerWaiting = new Promise<void>((resolve) => (reachedHandler = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let lookup: Promise<unknown> = Promise.resolve();
    const spy = vi.spyOn(BoardService.prototype, "get").mockImplementation(function (
      this: BoardService,
      ...args: Parameters<BoardService["get"]>
    ) {
      if (args[0].userId === users.editor && ++editorCalls === 2) {
        reachedHandler();
        lookup = released.then(() => original.apply(this, args));
        return lookup as ReturnType<BoardService["get"]>;
      }
      return original.apply(this, args);
    });
    try {
      const editor = await connect(users.editor, boardId);
      await handlerWaiting;
      editor.socket.close();
      await vi.waitFor(() => expect(editor.closeCode()).toBeDefined(), { timeout: 5_000 });
      release();
      await lookup;
    } finally {
      spy.mockRestore();
    }
    // Let anything the handler started (a presence write and its event) finish.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(viewing(viewer)).toEqual(["viewer"]);
    const { rows } = await ctx.database.pool.query(
      "select count(*)::int as n from board_presence where board_id = $1",
      [boardId],
    );
    expect(rows[0].n).toBe(1);
    expect(ctx.app.realtime.hub.size).toBe(clientsBefore);
  });

  it("lists a person once however many tabs they have, until their last tab closes", async () => {
    const { users, boardId } = await fixture();
    const viewer = await connect(users.viewer, boardId);
    const firstTab = await connect(users.editor, boardId);
    const secondTab = await connect(users.editor, boardId);
    await expectViewing(viewer, ["viewer", "editor"]);

    firstTab.socket.close();
    // Wait for the close to be processed (a presence event follows it), then check.
    await vi.waitFor(async () => {
      const { rows } = await ctx.database.pool.query(
        "select count(*)::int as n from board_presence",
      );
      expect(rows[0].n).toBe(2);
    });
    await expectViewing(viewer, ["viewer", "editor"]);
    secondTab.socket.close();
    await expectViewing(viewer, ["viewer"]);
  });

  it("drops a removed member from the list", async () => {
    const { users, workspaceId, boardId, owner } = await fixture();
    const editor = await connect(users.editor, boardId);
    await connect(users.viewer, boardId);
    await expectViewing(editor, ["editor", "viewer"]);
    await owner.delete(`/api/v1/workspaces/${workspaceId}/members/${users.viewer}`);
    await expectViewing(editor, ["editor"]);
  });

  it("includes people connected to another API instance", async () => {
    const { users, boardId } = await fixture();
    const second = await secondApp();
    try {
      const here = await connect(users.viewer, boardId);
      await connect(users.editor, boardId, { app: second });
      await expectViewing(here, ["viewer", "editor"]);

      // A clean shutdown of that instance removes its viewers and says so.
      await second.close();
      await expectViewing(here, ["viewer"]);
    } finally {
      await second.close();
    }
  });

  it("forgets viewers held by an instance that stopped without cleaning up", async () => {
    const { users, boardId } = await fixture();
    const here = await connect(users.viewer, boardId);
    await expectViewing(here, ["viewer"]);

    // A row from an instance that has since crashed: present, but nobody refreshes it.
    const crashed = "00000000-0000-4000-8000-00000000dead";
    await ctx.database.pool.query(
      `insert into board_presence (connection_id, board_id, user_id, instance_id)
       values (gen_random_uuid(), $1, $2, $3)`,
      [boardId, users.editor, crashed],
    );
    await notifyChange(ctx.database.db, { kind: "presence", boardId });
    await expectViewing(here, ["viewer", "editor"]);

    // Once it is older than three heartbeats, it no longer counts, and the next heartbeat (of
    // any instance) deletes it and re-announces the board.
    await ctx.database.pool.query(
      "update board_presence set last_seen_at = now() - interval '10 minutes' where instance_id = $1",
      [crashed],
    );
    expect((await ctx.app.realtime.presence.viewers(boardId)).map((v) => v.displayName)).toEqual([
      "viewer",
    ]);
    await ctx.app.realtime.presence.heartbeat();
    await expectViewing(here, ["viewer"]);
    const { rows } = await ctx.database.pool.query(
      "select count(*)::int as n from board_presence where instance_id = $1",
      [crashed],
    );
    expect(rows[0].n).toBe(0);
  });

  it("keeps its own connections fresh: the heartbeat doesn't delete live viewers", async () => {
    const { users, boardId } = await fixture();
    const second = await secondApp({ presenceHeartbeatMs: 50 });
    try {
      const live = await connect(users.viewer, boardId, { app: second });
      await expectViewing(live, ["viewer"]);
      // Many heartbeats later (stale after 150 ms), the viewer is still listed.
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect((await second.realtime.presence.viewers(boardId)).map((v) => v.userId)).toEqual([
        users.viewer,
      ]);
    } finally {
      await second.close();
    }
  });
});
