import { describe, expect, it } from "vitest";
import {
  createBoardBodySchema,
  createTaskBodySchema,
  dueDateRangeQuerySchema,
  isoDateSchema,
  timestampSchema,
  moveTaskBodySchema,
  updateTaskBodySchema,
} from "./index";

describe("isoDateSchema", () => {
  it.each(["2024-05-15", "2024-02-29", "2000-02-29"])("accepts %s", (value) => {
    expect(isoDateSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    "2024-02-30",
    "2023-02-29",
    "1900-02-29",
    "2024-13-01",
    "2024-5-15",
    "2024-05-15T00:00:00Z",
    "",
  ])("rejects %s", (value) => {
    expect(isoDateSchema.safeParse(value).success).toBe(false);
  });
});

describe("timestampSchema", () => {
  it("accepts UTC and rejects offsets", () => {
    expect(timestampSchema.safeParse("2024-05-01T05:49:48.000Z").success).toBe(true);
    expect(timestampSchema.safeParse("2024-05-01T05:49:48+01:00").success).toBe(false);
  });
});

describe("createBoardBodySchema", () => {
  it("trims the name and rejects blank or unknown fields", () => {
    expect(createBoardBodySchema.parse({ name: "  Sprint 1 " })).toEqual({ name: "Sprint 1" });
    expect(createBoardBodySchema.safeParse({ name: "   " }).success).toBe(false);
    expect(createBoardBodySchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
    expect(createBoardBodySchema.safeParse({ name: "ok", extra: 1 }).success).toBe(false);
  });
});

describe("createTaskBodySchema", () => {
  it("applies defaults", () => {
    expect(createTaskBodySchema.parse({ title: "Write tests" })).toEqual({
      title: "Write tests",
      description: "",
      status: "todo",
      priority: "medium",
      dueDate: null,
      assigneeId: null,
    });
  });

  it("takes an assignee id, or null, and rejects anything else", () => {
    const id = "00000000-0000-4000-8000-00000000000a";
    expect(createTaskBodySchema.parse({ title: "T", assigneeId: id }).assigneeId).toBe(id);
    expect(createTaskBodySchema.safeParse({ title: "T", assigneeId: "ada" }).success).toBe(false);
    expect(updateTaskBodySchema.parse({ version: 1, assigneeId: null })).toEqual({
      version: 1,
      assigneeId: null,
    });
  });

  it("rejects invalid enums and missing title", () => {
    expect(createTaskBodySchema.safeParse({ title: "x", status: "blocked" }).success).toBe(false);
    expect(createTaskBodySchema.safeParse({ title: "x", priority: "urgent" }).success).toBe(false);
    expect(createTaskBodySchema.safeParse({ description: "no title" }).success).toBe(false);
  });
});

describe("updateTaskBodySchema", () => {
  it("keeps only the keys that were sent", () => {
    expect(updateTaskBodySchema.parse({ version: 2, status: "done" })).toEqual({
      version: 2,
      status: "done",
    });
  });

  it("distinguishes clearing the due date from leaving it alone", () => {
    expect(updateTaskBodySchema.parse({ version: 1, dueDate: null })).toEqual({
      version: 1,
      dueDate: null,
    });
    expect("dueDate" in updateTaskBodySchema.parse({ version: 1, title: "t" })).toBe(false);
  });

  it("requires the version the client saw", () => {
    expect(updateTaskBodySchema.safeParse({ title: "t" }).success).toBe(false);
    expect(updateTaskBodySchema.safeParse({ version: 0, title: "t" }).success).toBe(false);
  });

  it("rejects a patch with nothing to change", () => {
    expect(updateTaskBodySchema.safeParse({}).success).toBe(false);
    expect(updateTaskBodySchema.safeParse({ version: 1 }).success).toBe(false);
  });
});

describe("moveTaskBodySchema", () => {
  it("takes a column, an anchor (or null for the top) and the version", () => {
    const anchor = "00000000-0000-4000-8000-000000000001";
    expect(moveTaskBodySchema.parse({ version: 1, status: "done", afterId: anchor })).toEqual({
      version: 1,
      status: "done",
      afterId: anchor,
    });
    expect(
      moveTaskBodySchema.safeParse({ version: 1, status: "done", afterId: null }).success,
    ).toBe(true);
  });

  it("rejects a missing anchor, a bad id and unknown keys", () => {
    expect(moveTaskBodySchema.safeParse({ version: 1, status: "done" }).success).toBe(false);
    expect(moveTaskBodySchema.safeParse({ version: 1, status: "done", afterId: "x" }).success).toBe(
      false,
    );
    expect(
      moveTaskBodySchema.safeParse({ version: 1, status: "done", afterId: null, position: "a0" })
        .success,
    ).toBe(false);
  });
});

describe("dueDateRangeQuerySchema", () => {
  it("accepts a month", () => {
    expect(
      dueDateRangeQuerySchema.safeParse({ dueFrom: "2024-05-01", dueTo: "2024-05-31" }).success,
    ).toBe(true);
  });

  it("rejects reversed, oversized or non-date ranges", () => {
    expect(
      dueDateRangeQuerySchema.safeParse({ dueFrom: "2024-06-01", dueTo: "2024-05-01" }).success,
    ).toBe(false);
    expect(
      dueDateRangeQuerySchema.safeParse({ dueFrom: "2020-01-01", dueTo: "2024-01-01" }).success,
    ).toBe(false);
    expect(dueDateRangeQuerySchema.safeParse({ dueFrom: "May", dueTo: "2024" }).success).toBe(
      false,
    );
  });
});
