import type { Task } from "@taskplanner/shared";
import { LIVE_CLOSE_CODES } from "@taskplanner/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyEventToTasks,
  HIDDEN_DISCONNECT_MS,
  mentionsUnknownPeople,
  startLiveConnection,
  type LiveSocket,
  type LiveStatus,
} from "./live";
import { applyMove, groupByStatus } from "./tasks";

const BOARD = "00000000-0000-4000-8000-0000000000b0";

function task(id: string, position: string, version = 1, status: Task["status"] = "todo"): Task {
  return {
    id,
    boardId: BOARD,
    title: id,
    description: "",
    status,
    priority: "medium",
    dueDate: null,
    position,
    version,
    assigneeId: null,
    createdBy: null,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  };
}

const ids = (tasks: Task[]) => tasks.map((t) => t.id);

describe("applyEventToTasks", () => {
  const board = Object.freeze([task("a", "a0"), task("b", "a1"), task("c", "a2")]);

  it("inserts a new task in board order", () => {
    const next = applyEventToTasks(board, {
      type: "task.upserted",
      boardId: BOARD,
      task: task("n", "a0V"),
    });
    expect(ids(next)).toEqual(["a", "n", "b", "c"]);
  });

  it("replaces a task with a newer version and re-sorts it", () => {
    const moved = task("c", "Zz", 2);
    expect(
      ids(applyEventToTasks(board, { type: "task.upserted", boardId: BOARD, task: moved })),
    ).toEqual(["c", "a", "b"]);
  });

  it("ignores an event older than (or the same as) what it already has", () => {
    const current = [task("a", "a0", 3)];
    const stale = task("a", "zz", 2);
    expect(
      applyEventToTasks(current, { type: "task.upserted", boardId: BOARD, task: stale }),
    ).toEqual(current);
  });

  it("removes deleted tasks and empties a cleared board", () => {
    expect(
      ids(applyEventToTasks(board, { type: "task.deleted", boardId: BOARD, taskId: "b" })),
    ).toEqual(["a", "c"]);
    expect(applyEventToTasks(board, { type: "board.cleared", boardId: BOARD })).toEqual([]);
  });

  it("never mutates the cached array", () => {
    applyEventToTasks(board, { type: "task.deleted", boardId: BOARD, taskId: "a" });
    expect(ids([...board])).toEqual(["a", "b", "c"]);
  });
});

describe("optimistic moves survive a live update", () => {
  it("gives the moved task a key between its new neighbours, so re-sorting keeps it there", () => {
    const board = [task("a", "a0"), task("b", "a1"), task("c", "a2")];
    const moved = applyMove(board, "c", "todo", "a"); // a, c, b
    expect(ids(groupByStatus(moved).todo)).toEqual(["a", "c", "b"]);

    // Someone else edits b meanwhile; the event re-sorts the whole list by key.
    const after = applyEventToTasks(moved, {
      type: "task.upserted",
      boardId: BOARD,
      task: { ...task("b", "a1", 2), title: "edited" },
    });
    expect(ids(groupByStatus(after).todo)).toEqual(["a", "c", "b"]);
  });
});

describe("mentionsUnknownPeople", () => {
  const member = (userId: string) => ({
    userId,
    displayName: userId,
    email: `${userId}@example.test`,
    role: "editor" as const,
    joinedAt: "2026-10-23T12:00:00.000Z",
  });
  const lists = [{ items: [member("ada"), member("grace")] }, undefined];

  it("is false when everyone is in a cached member list, or nobody is named", () => {
    expect(mentionsUnknownPeople(lists, ["ada", "grace"])).toBe(false);
    expect(mentionsUnknownPeople(lists, [null])).toBe(false);
  });

  it("is true when someone isn't in any cached list (e.g. they just joined)", () => {
    expect(mentionsUnknownPeople(lists, ["linus"])).toBe(true);
    expect(mentionsUnknownPeople([], ["ada"])).toBe(true);
  });
});

describe("startLiveConnection", () => {
  class FakeSocket implements LiveSocket {
    onopen: LiveSocket["onopen"] = null;
    onmessage: LiveSocket["onmessage"] = null;
    onclose: LiveSocket["onclose"] = null;
    closedWith: number | undefined;
    close(code?: number) {
      this.closedWith = code;
    }
    // What the server or network does to this socket.
    open() {
      this.onopen?.({});
    }
    receive(data: string) {
      this.onmessage?.({ data });
    }
    drop(code = 1006) {
      this.onclose?.({ code });
    }
  }

  function setup({ hidden = false } = {}) {
    const sockets: FakeSocket[] = [];
    const statuses: LiveStatus[] = [];
    const messages: string[] = [];
    const listeners = new Set<() => void>();
    const page = { hidden };
    const onAccessLost = vi.fn();
    const stop = startLiveConnection({
      url: "wss://app.example/api/v1/boards/b/live",
      createSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      visibility: {
        isHidden: () => page.hidden,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      onStatus: (status) => statuses.push(status),
      onMessage: (data) => messages.push(data),
      onAccessLost,
    });
    const setHidden = (value: boolean) => {
      page.hidden = value;
      listeners.forEach((listener) => listener());
    };
    const socket = (index: number) => {
      const found = sockets[index];
      if (!found) throw new Error(`socket ${index} was never opened`);
      return found;
    };
    return { sockets, socket, statuses, messages, setHidden, stop, onAccessLost, listeners };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects, reports live, and passes messages on", () => {
    const { sockets, socket, statuses, messages } = setup();
    expect(sockets).toHaveLength(1);
    socket(0).open();
    socket(0).receive('{"type":"resync"}');
    expect(statuses).toEqual(["live"]);
    expect(messages).toEqual(['{"type":"resync"}']);
  });

  it("reconnects with backoff after the connection drops", () => {
    const { sockets, socket, statuses } = setup();
    socket(0).open();
    socket(0).drop();
    expect(statuses.at(-1)).toBe("reconnecting");
    vi.advanceTimersByTime(1000); // first retry waits 0.5-1 s
    expect(sockets).toHaveLength(2);
  });

  it("disconnects a tab that stays hidden, so it doesn't keep the server awake", () => {
    const { sockets, socket, statuses, setHidden } = setup();
    socket(0).open();
    setHidden(true);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS - 1);
    expect(socket(0).closedWith).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(socket(0).closedWith).toBe(1000);
    expect(statuses.at(-1)).toBe("paused");
    // The close event arriving afterwards doesn't count as a drop: no reconnecting.
    socket(0).drop(1000);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toBe("paused");
  });

  it("keeps the connection through a quick look at another tab", () => {
    const { sockets, socket, setHidden } = setup();
    socket(0).open();
    setHidden(true);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS / 2);
    setHidden(false);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS);
    expect(socket(0).closedWith).toBeUndefined();
    expect(sockets).toHaveLength(1);
  });

  it("reconnects as soon as a paused tab is shown again (the server resyncs on connect)", () => {
    const { sockets, socket, statuses, setHidden } = setup();
    socket(0).open();
    setHidden(true);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS);
    setHidden(false);
    expect(sockets).toHaveLength(2);
    expect(statuses.at(-1)).toBe("connecting");
    socket(1).open();
    expect(statuses.at(-1)).toBe("live");
  });

  it("ignores a late close from the paused socket once a new one is open", () => {
    const { sockets, socket, statuses, setHidden } = setup();
    socket(0).open();
    setHidden(true);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS);
    setHidden(false);
    socket(1).open();
    socket(0).drop(1000); // the old socket's close event, delivered late
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
    expect(statuses.at(-1)).toBe("live");
  });

  it("pauses a board opened in a background tab after the same delay", () => {
    const { socket, statuses } = setup({ hidden: true });
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS);
    expect(socket(0).closedWith).toBe(1000);
    expect(statuses.at(-1)).toBe("paused");
  });

  it("stops for good when access is lost, and asks for a refetch", () => {
    const { sockets, socket, statuses, onAccessLost } = setup();
    socket(0).open();
    socket(0).drop(LIVE_CLOSE_CODES.NO_ACCESS);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toBe("offline");
    expect(onAccessLost).toHaveBeenCalledOnce();
  });

  it("closes and cleans up when stopped (leaving the board)", () => {
    const { sockets, socket, stop, listeners, setHidden } = setup();
    socket(0).open();
    setHidden(true);
    stop();
    expect(socket(0).closedWith).toBe(1000);
    expect(listeners.size).toBe(0);
    vi.advanceTimersByTime(HIDDEN_DISCONNECT_MS * 2);
    expect(sockets).toHaveLength(1);
  });
});
