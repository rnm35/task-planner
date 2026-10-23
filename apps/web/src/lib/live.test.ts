import type { Task } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { applyEventToTasks, mentionsUnknownPeople } from "./live";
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
