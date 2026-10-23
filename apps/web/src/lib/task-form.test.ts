import { afterEach, describe, expect, it, vi } from "vitest";
import {
  draftToFormValues,
  EMPTY_TASK,
  taskToFormValues,
  toCreateBody,
  toTaskPatch,
} from "./task-form";

// Node re-reads TZ when it changes, so each case really runs in that timezone.
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("task form ↔ API conversion", () => {
  it.each(["UTC", "America/Los_Angeles", "Pacific/Kiritimati"])(
    "sends the picked calendar day as YYYY-MM-DD in %s",
    (zone) => {
      vi.stubEnv("TZ", zone);
      const picked = new Date(2024, 4, 15); // the date picker yields local midnight
      const body = toCreateBody({
        title: "T",
        description: "",
        status: "todo",
        priority: "low",
        dueDate: picked,
        assigneeId: null,
      });
      expect(body.dueDate).toBe("2024-05-15");
    },
  );

  it("round-trips a task's due date through the form unchanged", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const values = taskToFormValues({
      id: "t",
      boardId: "b",
      title: "T",
      description: "",
      status: "todo",
      priority: "low",
      dueDate: "2024-12-31",
      position: "a0",
      version: 1,
      assigneeId: null,
      createdBy: null,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });
    expect(toTaskPatch({ dueDate: values.dueDate })).toEqual({ dueDate: "2024-12-31" });
  });

  it("builds a patch from only the changed fields", () => {
    expect(toTaskPatch({ status: "done" })).toEqual({ status: "done" });
    expect(toTaskPatch({ dueDate: null })).toEqual({ dueDate: null });
    expect(toTaskPatch({})).toEqual({});
  });
});

describe("assignee in the form", () => {
  const ADA = "00000000-0000-4000-8000-00000000000a";

  it("starts unassigned and carries the assignee both ways", () => {
    expect(toCreateBody({ ...EMPTY_TASK, title: "T" }).assigneeId).toBeNull();
    expect(toCreateBody({ ...EMPTY_TASK, title: "T", assigneeId: ADA }).assigneeId).toBe(ADA);
  });

  it("sends assigning and unassigning as a change, and nothing when untouched", () => {
    expect(toTaskPatch({ assigneeId: ADA })).toEqual({ assigneeId: ADA });
    expect(toTaskPatch({ assigneeId: null })).toEqual({ assigneeId: null });
    expect(toTaskPatch({ title: "x" })).toEqual({ title: "x" });
  });
});

describe("AI draft → form", () => {
  it("fills every field, with the due date as a local calendar day", () => {
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    const values = draftToFormValues({
      title: "Submit the report",
      description: "",
      status: "todo",
      priority: "high",
      dueDate: "2026-10-30",
    });
    expect(values).toMatchObject({
      title: "Submit the report",
      priority: "high",
      assigneeId: null,
    });
    // Round-trips to the same day it was given, in any timezone.
    expect(toCreateBody(values).dueDate).toBe("2026-10-30");
  });
});
