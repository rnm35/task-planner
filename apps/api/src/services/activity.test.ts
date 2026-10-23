import { describe, expect, it } from "vitest";
import { changedTaskFields } from "./activity";

const before = {
  title: "Write tests",
  description: "",
  priority: "medium" as const,
  dueDate: "2026-10-30",
  assigneeId: null,
};

describe("changedTaskFields", () => {
  it("names only fields whose value actually changed", () => {
    expect(changedTaskFields(before, { title: "Write more tests", priority: "medium" })).toEqual([
      "title",
    ]);
    expect(changedTaskFields(before, { title: "Write tests", dueDate: "2026-10-30" })).toEqual([]);
  });

  it("treats clearing and setting nullable fields as changes", () => {
    expect(changedTaskFields(before, { dueDate: null, assigneeId: "u" })).toEqual([
      "dueDate",
      "assigneeId",
    ]);
  });

  it("ignores fields that weren't sent", () => {
    expect(changedTaskFields(before, {})).toEqual([]);
  });
});
