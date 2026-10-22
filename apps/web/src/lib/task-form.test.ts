import { afterEach, describe, expect, it, vi } from "vitest";
import { taskToFormValues, toCreateBody, toTaskPatch } from "./task-form";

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
