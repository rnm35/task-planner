import { describe, expect, it } from "vitest";
import {
  createBoardBodySchema,
  createTaskBodySchema,
  dueDateRangeQuerySchema,
  isoDateSchema,
  timestampSchema,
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
    expect(updateTaskBodySchema.parse({ status: "done" })).toEqual({ status: "done" });
  });

  it("distinguishes clearing the due date from leaving it alone", () => {
    expect(updateTaskBodySchema.parse({ dueDate: null })).toEqual({ dueDate: null });
    expect("dueDate" in updateTaskBodySchema.parse({ title: "t" })).toBe(false);
  });

  it("rejects an empty patch", () => {
    expect(updateTaskBodySchema.safeParse({}).success).toBe(false);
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
