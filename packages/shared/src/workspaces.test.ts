import { describe, expect, it } from "vitest";
import { roleCan } from "./permissions";
import {
  createInviteBodySchema,
  createWorkspaceBodySchema,
  inviteTokenBodySchema,
  updateMemberBodySchema,
} from "./workspaces";

describe("roleCan", () => {
  it.each([
    ["viewer", "read", true],
    ["viewer", "write", false],
    ["viewer", "manage", false],
    ["editor", "read", true],
    ["editor", "write", true],
    ["editor", "manage", false],
    ["owner", "read", true],
    ["owner", "write", true],
    ["owner", "manage", true],
  ] as const)("%s may %s: %s", (role, action, expected) => {
    expect(roleCan(role, action)).toBe(expected);
  });
});

describe("workspace schemas", () => {
  it("trim and limit workspace names", () => {
    expect(createWorkspaceBodySchema.parse({ name: "  Team  " })).toEqual({ name: "Team" });
    expect(createWorkspaceBodySchema.safeParse({ name: " " }).success).toBe(false);
    expect(createWorkspaceBodySchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
  });

  it("invites can grant editor or viewer, never owner", () => {
    expect(createInviteBodySchema.safeParse({ role: "editor" }).success).toBe(true);
    expect(createInviteBodySchema.safeParse({ role: "viewer" }).success).toBe(true);
    expect(createInviteBodySchema.safeParse({ role: "owner" }).success).toBe(false);
    // Any existing member can still be promoted to owner.
    expect(updateMemberBodySchema.safeParse({ role: "owner" }).success).toBe(true);
  });

  it("invite tokens are exactly 43 base64url characters", () => {
    expect(inviteTokenBodySchema.safeParse({ token: "A".repeat(43) }).success).toBe(true);
    expect(inviteTokenBodySchema.safeParse({ token: "A".repeat(42) }).success).toBe(false);
    expect(inviteTokenBodySchema.safeParse({ token: `${"A".repeat(42)}=` }).success).toBe(false);
  });
});
