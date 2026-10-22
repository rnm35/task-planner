import { describe, expect, it } from "vitest";
import { isColumnChange, planTaskUpdate, positionAfter } from "./task-rules";

describe("positionAfter", () => {
  it("starts a column and keeps appending in byte order", () => {
    const keys = [positionAfter(null)];
    for (let i = 0; i < 100; i++) keys.push(positionAfter(keys.at(-1) ?? null));
    // Byte-wise (code point) order, the same comparison as COLLATE "C" in Postgres.
    const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(sorted).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("planTaskUpdate (PATCH semantics)", () => {
  const current = { status: "todo" as const };

  it("changes only the fields that were sent", () => {
    expect(planTaskUpdate(current, { priority: "high" }, null)).toEqual({ priority: "high" });
  });

  it("can clear the due date", () => {
    expect(planTaskUpdate(current, { dueDate: null }, null)).toEqual({ dueDate: null });
  });

  it("moves a task to the end of its new column", () => {
    const changes = planTaskUpdate(current, { status: "done" }, "a3");
    expect(changes.status).toBe("done");
    expect(changes.position! > "a3").toBe(true);
  });

  it("does not reposition when the status is unchanged", () => {
    expect(planTaskUpdate(current, { status: "todo", title: "Renamed" }, "a3")).toEqual({
      title: "Renamed",
    });
    expect(isColumnChange(current, { status: "todo" })).toBe(false);
    expect(isColumnChange(current, { title: "x" })).toBe(false);
    expect(isColumnChange(current, { status: "inprogress" })).toBe(true);
  });
});
