import type { Task } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { applyMove, groupByStatus, previousInColumn, sortByPriority } from "./tasks";

function task(id: string, priority: Task["priority"], status: Task["status"] = "todo"): Task {
  return {
    id,
    boardId: "b",
    title: id,
    description: "",
    status,
    priority,
    dueDate: null,
    position: id,
    version: 1,
    assigneeId: null,
    createdBy: null,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  };
}

describe("sortByPriority", () => {
  const tasks = Object.freeze([
    task("a", "low"),
    task("b", "high"),
    task("c", "medium"),
    task("d", "high"),
  ]);

  it("does not mutate the input array (the original sorted cached query data in place)", () => {
    const before = [...tasks];
    sortByPriority(tasks, "high_to_low");
    sortByPriority(tasks, "low_to_high");
    expect(tasks).toEqual(before); // also: frozen, so an in-place sort would have thrown
  });

  it("sorts high to low, keeping board order for ties", () => {
    expect(sortByPriority(tasks, "high_to_low").map((t) => t.id)).toEqual(["b", "d", "c", "a"]);
  });

  it("sorts low to high", () => {
    expect(sortByPriority(tasks, "low_to_high").map((t) => t.id)).toEqual(["a", "c", "b", "d"]);
  });

  it("returns a copy in board order", () => {
    const result = sortByPriority(tasks, "board");
    expect(result).toEqual(tasks);
    expect(result).not.toBe(tasks);
  });
});

describe("groupByStatus", () => {
  it("puts every task in its column and keeps order", () => {
    const columns = groupByStatus([
      task("1", "low", "done"),
      task("2", "low", "todo"),
      task("3", "low", "done"),
    ]);
    expect(columns.todo.map((t) => t.id)).toEqual(["2"]);
    expect(columns.inprogress).toEqual([]);
    expect(columns.done.map((t) => t.id)).toEqual(["1", "3"]);
  });
});

describe("applyMove (optimistic drag and drop)", () => {
  // Board order: todo a, b, c; done x, y.
  const board = Object.freeze([
    task("a", "low"),
    task("b", "low"),
    task("c", "low"),
    task("x", "low", "done"),
    task("y", "low", "done"),
  ]);
  const columns = (tasks: Task[]) => {
    const grouped = groupByStatus(tasks);
    return { todo: grouped.todo.map((t) => t.id), done: grouped.done.map((t) => t.id) };
  };

  it("moves a task to the top of its column", () => {
    expect(columns(applyMove(board, "c", "todo", null))).toEqual({
      todo: ["c", "a", "b"],
      done: ["x", "y"],
    });
  });

  it("moves a task after another, within and across columns", () => {
    expect(columns(applyMove(board, "a", "todo", "b")).todo).toEqual(["b", "a", "c"]);
    const across = applyMove(board, "b", "done", "x");
    expect(columns(across)).toEqual({ todo: ["a", "c"], done: ["x", "b", "y"] });
    expect(across.find((t) => t.id === "b")?.status).toBe("done");
  });

  it("puts a task into an empty column", () => {
    const moved = applyMove(board, "a", "inprogress", null);
    expect(groupByStatus(moved).inprogress.map((t) => t.id)).toEqual(["a"]);
  });

  it("appends when the anchor has gone, and never mutates the input", () => {
    expect(columns(applyMove(board, "a", "done", "gone")).done).toEqual(["x", "y", "a"]);
    expect(board.map((t) => t.id)).toEqual(["a", "b", "c", "x", "y"]);
  });
});

describe("previousInColumn", () => {
  it("names the task before, or null at the top", () => {
    expect(previousInColumn(["a", "b", "c"], "c")).toBe("b");
    expect(previousInColumn(["a", "b", "c"], "a")).toBeNull();
    expect(previousInColumn(["a"], "missing")).toBeNull();
  });
});
