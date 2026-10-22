import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "../errors";
import { authorize, can } from "./authz";

describe("can", () => {
  it.each([
    ["viewer", "read", true],
    ["viewer", "write", false],
    ["editor", "read", true],
    ["editor", "write", true],
    ["owner", "read", true],
    ["owner", "write", true],
  ] as const)("%s may %s: %s", (role, action, expected) => {
    expect(can(role, action)).toBe(expected);
  });
});

describe("authorize", () => {
  it("treats a missing membership as not found, so foreign IDs are not confirmed to exist", () => {
    expect(() => authorize(null, "read", "Board")).toThrow(NotFoundError);
    expect(() => authorize(undefined, "write", "Task")).toThrow("Task not found");
  });

  it("forbids members whose role is too low", () => {
    expect(() => authorize({ role: "viewer" as const }, "write", "Board")).toThrow(ForbiddenError);
  });

  it("returns the resource when allowed", () => {
    const board = { id: "b1", role: "editor" as const };
    expect(authorize(board, "write", "Board")).toBe(board);
  });
});
