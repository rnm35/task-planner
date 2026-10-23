import type {
  CreatedInvite,
  InvitePreview,
  Member,
  MeResponse,
  WorkspaceMembership,
} from "@taskplanner/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { invites, memberships } from "../src/db/schema";
import { as, createUser, createWorkspace, setupIntegration } from "./helpers";

const ctx = setupIntegration();

async function ownerWithWorkspace() {
  const owner = await createUser(ctx, "owner");
  const workspaceId = await createWorkspace(ctx, [[owner, "owner"]], "Team");
  return { owner, workspaceId, api: as(ctx, owner) };
}

async function members(userId: string, workspaceId: string) {
  const res = await as(ctx, userId).get(`/api/v1/workspaces/${workspaceId}/members`);
  return res.json<{ items: Member[] }>().items;
}

/** The token from an invite URL (`.../invite#<token>`). */
function tokenOf(invite: CreatedInvite): string {
  return new URL(invite.url).hash.slice(1);
}

describe("workspaces", () => {
  it("anyone signed in can create one and becomes its owner", async () => {
    const user = await createUser(ctx);
    const res = await as(ctx, user).post("/api/v1/workspaces", { name: "  Side project " });
    expect(res.statusCode).toBe(201);
    const created = res.json<WorkspaceMembership>();
    expect(created).toMatchObject({ name: "Side project", role: "owner" });
    const me = (await as(ctx, user).get("/api/v1/me")).json<MeResponse>();
    expect(me.workspaces.map((w) => w.id)).toContain(created.id);
  });

  it("owners can rename and delete; deleting removes boards and memberships", async () => {
    const { workspaceId, api, owner } = await ownerWithWorkspace();
    const board = (await api.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "B" })).json<{
      id: string;
    }>();
    expect(
      (await api.patch(`/api/v1/workspaces/${workspaceId}`, { name: "Renamed" })).json(),
    ).toMatchObject({
      name: "Renamed",
      role: "owner",
    });
    expect((await api.delete(`/api/v1/workspaces/${workspaceId}`)).statusCode).toBe(204);
    expect((await api.get(`/api/v1/boards/${board.id}`)).statusCode).toBe(404);
    const me = (await as(ctx, owner).get("/api/v1/me")).json<MeResponse>();
    expect(me.workspaces).toEqual([]);
  });

  it("validates names", async () => {
    const user = await createUser(ctx);
    expect((await as(ctx, user).post("/api/v1/workspaces", { name: "  " })).statusCode).toBe(400);
    expect(
      (await as(ctx, user).post("/api/v1/workspaces", { name: "x".repeat(101) })).statusCode,
    ).toBe(400);
  });
});

describe("members and roles", () => {
  it("lists members with their roles", async () => {
    const { owner, workspaceId } = await ownerWithWorkspace();
    const viewer = await createUser(ctx, "viewer");
    await createMembership(workspaceId, viewer, "viewer");
    const list = await members(viewer, workspaceId);
    expect(list.map((m) => [m.userId, m.role])).toEqual([
      [owner, "owner"],
      [viewer, "viewer"],
    ]);
    expect(list[0]?.email).toMatch(/@example\.test$/);
  });

  it("an owner can promote and demote; the change takes effect on the next request", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const member = await createUser(ctx, "member");
    await createMembership(workspaceId, member, "viewer");
    const asMember = as(ctx, member);

    expect(
      (await asMember.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "B" })).statusCode,
    ).toBe(403);
    const promoted = await api.patch(`/api/v1/workspaces/${workspaceId}/members/${member}`, {
      role: "editor",
    });
    expect(promoted.json<Member>().role).toBe("editor");
    expect(
      (await asMember.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "B" })).statusCode,
    ).toBe(201);

    await api.patch(`/api/v1/workspaces/${workspaceId}/members/${member}`, { role: "viewer" });
    expect(
      (await asMember.post(`/api/v1/workspaces/${workspaceId}/boards`, { name: "C" })).statusCode,
    ).toBe(403);
  });

  it("the only owner can't demote themselves or leave", async () => {
    const { owner, workspaceId, api } = await ownerWithWorkspace();
    const demote = await api.patch(`/api/v1/workspaces/${workspaceId}/members/${owner}`, {
      role: "editor",
    });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error.code).toBe("CONFLICT");
    expect(
      (await api.delete(`/api/v1/workspaces/${workspaceId}/members/${owner}`)).statusCode,
    ).toBe(409);
    expect((await members(owner, workspaceId))[0]?.role).toBe("owner");
  });

  it("with two owners, one can step down", async () => {
    const { owner, workspaceId, api } = await ownerWithWorkspace();
    const second = await createUser(ctx, "second");
    await createMembership(workspaceId, second, "owner");
    expect(
      (await api.patch(`/api/v1/workspaces/${workspaceId}/members/${owner}`, { role: "viewer" }))
        .statusCode,
    ).toBe(200);
  });

  it("two owners demoting each other at the same moment can't leave it ownerless", async () => {
    const { owner: a, workspaceId } = await ownerWithWorkspace();
    const b = await createUser(ctx, "b");
    await createMembership(workspaceId, b, "owner");

    // Force the worst-case interleaving instead of hoping for it: another connection holds row
    // locks on the membership rows, so both requests get as far as their UPDATE and wait there.
    // Without the workspace lock, both would already have counted two owners by then.
    const blocker = await ctx.database.pool.connect();
    await blocker.query("begin");
    await blocker.query("select 1 from memberships where workspace_id = $1 for update", [
      workspaceId,
    ]);
    const requests = Promise.all([
      as(ctx, a).patch(`/api/v1/workspaces/${workspaceId}/members/${b}`, { role: "editor" }),
      as(ctx, b).patch(`/api/v1/workspaces/${workspaceId}/members/${a}`, { role: "editor" }),
    ]);
    await waitForLockWaiters(2);
    await blocker.query("commit");
    blocker.release();
    const results = await requests;

    // The workspace lock serialises them: the first succeeds; the second then reads, under the
    // lock, that its caller is no longer an owner (403). Never both 200.
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    const owners = (await membershipRows(workspaceId)).filter((m) => m.role === "owner");
    expect(owners).toHaveLength(1);
  });

  it("any member can leave; owners can remove others; removal is immediate", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const leaver = await createUser(ctx, "leaver");
    const removed = await createUser(ctx, "removed");
    await createMembership(workspaceId, leaver, "editor");
    await createMembership(workspaceId, removed, "viewer");

    expect(
      (await as(ctx, leaver).delete(`/api/v1/workspaces/${workspaceId}/members/${leaver}`))
        .statusCode,
    ).toBe(204);
    expect((await as(ctx, leaver).get(`/api/v1/workspaces/${workspaceId}/boards`)).statusCode).toBe(
      404,
    );

    expect(
      (await api.delete(`/api/v1/workspaces/${workspaceId}/members/${removed}`)).statusCode,
    ).toBe(204);
    expect(
      (await as(ctx, removed).get(`/api/v1/workspaces/${workspaceId}/members`)).statusCode,
    ).toBe(404);
  });

  it("a non-owner can't remove someone else", async () => {
    const { owner, workspaceId } = await ownerWithWorkspace();
    const editor = await createUser(ctx, "editor");
    await createMembership(workspaceId, editor, "editor");
    expect(
      (await as(ctx, editor).delete(`/api/v1/workspaces/${workspaceId}/members/${owner}`))
        .statusCode,
    ).toBe(403);
  });

  it("changing a user who isn't a member is a 404", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const stranger = await createUser(ctx, "stranger");
    expect(
      (await api.patch(`/api/v1/workspaces/${workspaceId}/members/${stranger}`, { role: "editor" }))
        .statusCode,
    ).toBe(404);
  });
});

describe("invites", () => {
  async function invite(
    api: ReturnType<typeof as>,
    workspaceId: string,
    role: "editor" | "viewer" = "editor",
  ) {
    const res = await api.post(`/api/v1/workspaces/${workspaceId}/invites`, { role });
    expect(res.statusCode).toBe(201);
    return res.json<CreatedInvite>();
  }

  it("creates a link with the token in the fragment, stores only its hash, and lists it without the token", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const created = await invite(api, workspaceId);
    const url = new URL(created.url);
    expect(url.origin).toBe("http://app.test");
    expect(url.pathname).toBe("/invite");
    expect(tokenOf(created)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const expiresInDays = (Date.parse(created.expiresAt) - Date.now()) / 86_400_000;
    expect(expiresInDays).toBeGreaterThan(6.99);
    expect(expiresInDays).toBeLessThanOrEqual(7);

    const [row] = await ctx.database.db.select().from(invites);
    expect(row?.tokenHash).not.toContain(tokenOf(created));

    const listed = (await api.get(`/api/v1/workspaces/${workspaceId}/invites`)).json<{
      items: object[];
    }>().items;
    expect(listed).toEqual([
      {
        id: created.id,
        role: "editor",
        createdByName: "owner",
        createdAt: created.createdAt,
        expiresAt: created.expiresAt,
      },
    ]);
  });

  it("can't grant owner", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    expect(
      (await api.post(`/api/v1/workspaces/${workspaceId}/invites`, { role: "owner" })).statusCode,
    ).toBe(400);
  });

  it("preview shows what the link offers; accept joins with that role, once", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const created = await invite(api, workspaceId, "viewer");
    const joiner = await createUser(ctx, "joiner");
    const asJoiner = as(ctx, joiner);

    const preview = await asJoiner.post("/api/v1/invites/preview", { token: tokenOf(created) });
    expect(preview.json<InvitePreview>()).toMatchObject({
      workspaceName: "Team",
      role: "viewer",
      invitedByName: "owner",
      alreadyMember: false,
    });

    const accepted = await asJoiner.post("/api/v1/invites/accept", { token: tokenOf(created) });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json<WorkspaceMembership>()).toEqual({
      id: workspaceId,
      name: "Team",
      role: "viewer",
    });
    expect((await asJoiner.get(`/api/v1/workspaces/${workspaceId}/boards`)).statusCode).toBe(200);

    // Single use: someone else holding the same link gets nothing.
    const second = await createUser(ctx, "second");
    expect(
      (await as(ctx, second).post("/api/v1/invites/accept", { token: tokenOf(created) }))
        .statusCode,
    ).toBe(404);
    expect(
      (await as(ctx, second).post("/api/v1/invites/preview", { token: tokenOf(created) }))
        .statusCode,
    ).toBe(404);
    // And it no longer shows as pending.
    expect(
      (await api.get(`/api/v1/workspaces/${workspaceId}/invites`)).json<{ items: unknown[] }>()
        .items,
    ).toEqual([]);
  });

  it("three people using the same link at once: exactly one gets in", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const created = await invite(api, workspaceId);
    const users = await Promise.all([
      createUser(ctx, "a"),
      createUser(ctx, "b"),
      createUser(ctx, "c"),
    ]);

    // Hold the invite row's lock so all three claims are in flight together, then let them go.
    // Each claim is one conditional UPDATE; after the first commits, the others re-check
    // "still pending" and match nothing. (A read-then-update implementation would let all in.)
    const blocker = await ctx.database.pool.connect();
    await blocker.query("begin");
    await blocker.query("select 1 from invites where id = $1 for update", [created.id]);
    const requests = Promise.all(
      users.map((u) => as(ctx, u).post("/api/v1/invites/accept", { token: tokenOf(created) })),
    );
    await waitForLockWaiters(3);
    await blocker.query("commit");
    blocker.release();
    const results = await requests;

    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 404, 404]);
    expect(await membershipRows(workspaceId)).toHaveLength(2);
  });

  it("an existing member gets 409 and the invite stays usable for the person it was meant for", async () => {
    const { owner, workspaceId, api } = await ownerWithWorkspace();
    const created = await invite(api, workspaceId);
    const preview = await api.post("/api/v1/invites/preview", { token: tokenOf(created) });
    expect(preview.json<InvitePreview>().alreadyMember).toBe(true);
    const res = await as(ctx, owner).post("/api/v1/invites/accept", { token: tokenOf(created) });
    expect(res.statusCode).toBe(409);

    const intended = await createUser(ctx, "intended");
    expect(
      (await as(ctx, intended).post("/api/v1/invites/accept", { token: tokenOf(created) }))
        .statusCode,
    ).toBe(200);
  });

  it("revoked and expired links don't work", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const revoked = await invite(api, workspaceId);
    expect(
      (await api.delete(`/api/v1/workspaces/${workspaceId}/invites/${revoked.id}`)).statusCode,
    ).toBe(204);
    expect(
      (await api.delete(`/api/v1/workspaces/${workspaceId}/invites/${revoked.id}`)).statusCode,
    ).toBe(404);

    const expiring = await invite(api, workspaceId);
    const joiner = as(ctx, await createUser(ctx, "joiner"));
    expect(
      (await joiner.post("/api/v1/invites/accept", { token: tokenOf(revoked) })).statusCode,
    ).toBe(404);

    // Expiry is compared with the database clock (now()), so move the stored expiry instead.
    await ctx.database.db.update(invites).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(
      (await joiner.post("/api/v1/invites/accept", { token: tokenOf(expiring) })).statusCode,
    ).toBe(404);
  });

  it("rejects malformed tokens and requires a session", async () => {
    const user = as(ctx, await createUser(ctx));
    expect((await user.post("/api/v1/invites/accept", { token: "short" })).statusCode).toBe(400);
    expect(
      (await as(ctx, null).post("/api/v1/invites/preview", { token: "x".repeat(43) })).statusCode,
    ).toBe(401);
  });

  it("an invite for one workspace can't be revoked through another", async () => {
    const { workspaceId, api } = await ownerWithWorkspace();
    const created = await invite(api, workspaceId);
    const { workspaceId: secondWorkspace, api: secondOwner } = await ownerWithWorkspace();
    expect(
      (await secondOwner.delete(`/api/v1/workspaces/${secondWorkspace}/invites/${created.id}`))
        .statusCode,
    ).toBe(404);
  });
});

async function createMembership(
  workspaceId: string,
  userId: string,
  role: "owner" | "editor" | "viewer",
) {
  await ctx.database.db.insert(memberships).values({ workspaceId, userId, role });
}

/** Waits until `count` database sessions are blocked waiting for a lock (or fails after 10 s). */
async function waitForLockWaiters(count: number) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { rows } = await ctx.database.pool.query<{ waiting: number }>(
      "select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
    );
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${count} lock waiters`);
}

function membershipRows(workspaceId: string) {
  return ctx.database.db.select().from(memberships).where(eq(memberships.workspaceId, workspaceId));
}
