import { describe, expect, it } from "vitest";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { authorize, can, ensureAnOwnerRemains } from "./authz";

describe("can", () => {
  it.each([
    ["viewer", "read", true],
    ["viewer", "write", false],
    ["editor", "read", true],
    ["editor", "write", true],
    ["owner", "read", true],
    ["owner", "write", true],
    ["viewer", "manage", false],
    ["editor", "manage", false],
    ["owner", "manage", true],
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

describe("ensureAnOwnerRemains", () => {
  it("blocks demoting or removing the only owner", () => {
    expect(() => ensureAnOwnerRemains(1, "owner", "editor")).toThrow(ConflictError);
    expect(() => ensureAnOwnerRemains(1, "owner", null)).toThrow(ConflictError);
  });

  it("allows it when another owner remains", () => {
    expect(() => ensureAnOwnerRemains(2, "owner", "viewer")).not.toThrow();
    expect(() => ensureAnOwnerRemains(2, "owner", null)).not.toThrow();
  });

  it("never blocks changes to non-owners, or an owner staying owner", () => {
    expect(() => ensureAnOwnerRemains(1, "editor", null)).not.toThrow();
    expect(() => ensureAnOwnerRemains(1, "viewer", "owner")).not.toThrow();
    expect(() => ensureAnOwnerRemains(1, "owner", "owner")).not.toThrow();
  });
});
