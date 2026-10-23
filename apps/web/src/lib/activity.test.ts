import type { Activity, ActivityChange } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { activityText, prependActivity, type ActivityPages } from "./activity";

function entry(id: string, change: ActivityChange): Activity {
  return {
    id,
    boardId: "b",
    actorId: "u",
    taskId: null,
    createdAt: "2026-10-23T12:00:00.000Z",
    ...change,
  };
}

const names: Record<string, string> = { ada: "Ada" };
const nameOf = (id: string) => names[id] ?? "Former member";
const text = (change: ActivityChange) => activityText(entry("e", change), nameOf);

describe("activityText", () => {
  it("describes task changes in words", () => {
    expect(text({ kind: "task.created", data: { title: "Write tests", status: "todo" } })).toBe(
      "added “Write tests” to Todo",
    );
    expect(
      text({ kind: "task.moved", data: { title: "Write tests", from: "todo", to: "inprogress" } }),
    ).toBe("moved “Write tests” from Todo to In progress");
    expect(text({ kind: "task.deleted", data: { title: "Old" } })).toBe("deleted “Old”");
    expect(text({ kind: "comment.added", data: { title: "T" } })).toBe("commented on “T”");
  });

  it("lists changed fields, and names a new assignee", () => {
    expect(
      text({
        kind: "task.updated",
        data: { title: "T", fields: ["title", "priority", "dueDate"] },
      }),
    ).toBe("changed the title, the priority and the due date of “T”");
    expect(
      text({
        kind: "task.updated",
        data: { title: "T", fields: ["assigneeId"], assigneeId: "ada" },
      }),
    ).toBe("assigned “T” to Ada");
    expect(
      text({
        kind: "task.updated",
        data: { title: "T", fields: ["assigneeId"], assigneeId: null },
      }),
    ).toBe("unassigned “T”");
  });

  it("describes board changes", () => {
    expect(text({ kind: "board.renamed", data: { from: "A", to: "B" } })).toBe(
      "renamed the board from “A” to “B”",
    );
    expect(text({ kind: "board.cleared", data: { count: 1 } })).toBe("cleared the board (1 task)");
    expect(text({ kind: "board.cleared", data: { count: 3 } })).toBe("cleared the board (3 tasks)");
  });
});

describe("prependActivity", () => {
  const created = (id: string) => entry(id, { kind: "comment.added", data: { title: id } });
  const cache: ActivityPages = Object.freeze({
    pageParams: [undefined, "c"],
    pages: [
      { items: [created("e3"), created("e2")], olderCursor: "c" },
      { items: [created("e1")], olderCursor: null },
    ],
  });
  const ids = (data: ActivityPages) => data.pages.flatMap((p) => p.items.map((i) => i.id));

  it("puts a new entry first, once", () => {
    const next = prependActivity(cache, created("e4"));
    expect(ids(next)).toEqual(["e4", "e3", "e2", "e1"]);
    expect(ids(prependActivity(next, created("e4")))).toEqual(["e4", "e3", "e2", "e1"]);
    expect(ids(cache)).toEqual(["e3", "e2", "e1"]);
  });
});
