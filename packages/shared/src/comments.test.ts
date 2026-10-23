import { describe, expect, it } from "vitest";
import { canDeleteComment, canEditComment, commentBodySchema } from "./comments";

const ME = "me";
const mine = { authorId: ME };
const theirs = { authorId: "someone else" };
const orphaned = { authorId: null };

describe("comment permissions", () => {
  it("only the author edits, and only while they can write", () => {
    expect(canEditComment("editor", ME, mine)).toBe(true);
    expect(canEditComment("owner", ME, mine)).toBe(true);
    expect(canEditComment("viewer", ME, mine)).toBe(false);
    expect(canEditComment("owner", ME, theirs)).toBe(false);
    expect(canEditComment("owner", ME, orphaned)).toBe(false);
  });

  it("the author or an owner deletes", () => {
    expect(canDeleteComment("editor", ME, mine)).toBe(true);
    expect(canDeleteComment("editor", ME, theirs)).toBe(false);
    expect(canDeleteComment("owner", ME, theirs)).toBe(true);
    expect(canDeleteComment("owner", ME, orphaned)).toBe(true);
    expect(canDeleteComment("viewer", ME, mine)).toBe(false);
  });

  it("trims the body and limits it to 1-2000 characters", () => {
    expect(commentBodySchema.parse("  hi  ")).toBe("hi");
    expect(commentBodySchema.safeParse("   ").success).toBe(false);
    expect(commentBodySchema.safeParse("x".repeat(2000)).success).toBe(true);
    expect(commentBodySchema.safeParse("x".repeat(2001)).success).toBe(false);
  });
});
