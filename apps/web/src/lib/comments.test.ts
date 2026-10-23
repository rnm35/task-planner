import type { Comment } from "@taskplanner/shared";
import { describe, expect, it } from "vitest";
import { removeComment, threadOf, upsertComment, type CommentPages } from "./comments";

function comment(id: string, body = id): Comment {
  return {
    id,
    taskId: "t",
    authorId: "a",
    body,
    createdAt: "2026-10-23T12:00:00.000Z",
    editedAt: null,
  };
}

// Newest page first, each page oldest first: the thread is c1..c5.
const cache: CommentPages = Object.freeze({
  pageParams: [undefined, "cursor"],
  pages: [
    { items: [comment("c4"), comment("c5")], olderCursor: "cursor" },
    { items: [comment("c1"), comment("c2"), comment("c3")], olderCursor: null },
  ],
});
const ids = (data: CommentPages) => threadOf(data).map((c) => c.id);

describe("comment cache helpers", () => {
  it("reads the thread oldest first across pages", () => {
    expect(ids(cache)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(threadOf(undefined)).toEqual([]);
  });

  it("adds a new comment at the end, and replaces an edited one in place", () => {
    expect(ids(upsertComment(cache, comment("c6")))).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"]);
    const edited = upsertComment(cache, { ...comment("c2"), body: "changed" });
    expect(ids(edited)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(threadOf(edited)[1]?.body).toBe("changed");
  });

  it("applying the same comment twice (our own, echoed back live) doesn't duplicate it", () => {
    const once = upsertComment(cache, comment("c6"));
    expect(ids(upsertComment(once, comment("c6")))).toEqual(ids(once));
  });

  it("removes from whichever page holds it, without mutating the cache", () => {
    expect(ids(removeComment(cache, "c2"))).toEqual(["c1", "c3", "c4", "c5"]);
    expect(ids(cache)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
  });
});
