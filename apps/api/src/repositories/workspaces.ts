import type { WorkspaceRole } from "@taskplanner/shared";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { Db, DbOrTx, Tx } from "../db/client";
import { memberships, users, workspaces } from "../db/schema";

/*
 * Repositories contain SQL and nothing else: no authorisation decisions, no HTTP. Each function
 * takes a Db or a transaction handle so services can compose several calls atomically.
 */

export async function findUser(db: DbOrTx, userId: string) {
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      twoFactorEnabled: users.twoFactorEnabled,
      demoExpiresAt: users.demoExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  return user ?? null;
}

export function listWorkspacesForUser(db: DbOrTx, userId: string) {
  return db
    .select({ id: workspaces.id, name: workspaces.name, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id));
}

/** The caller's membership in a workspace, or null if they are not a member. */
export async function findMembership(db: DbOrTx, workspaceId: string, userId: string) {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  return membership ?? null;
}

/**
 * Whether `userId` is a member of the workspace, taking a shared lock on their membership row
 * until the transaction ends. Used when assigning a task: a concurrent removal of that member
 * has to wait for the assignment to commit (and then clears it), or the assignment sees the
 * membership already gone. Without the lock, an assignment could slip in just after the
 * removal cleared assignments and leave a task assigned to a non-member.
 */
export async function lockMembershipForAssignment(
  tx: Tx,
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .for("share");
  return rows.length > 0;
}

/** The workspace every new account starts with. */
export function createPersonalWorkspace(db: Db, userId: string, ownerName: string) {
  return createWorkspaceWithOwner(db, userId, `${ownerName.trim().slice(0, 85)}'s workspace`);
}

/** A new workspace with `userId` as its owner. Workspace and membership are created atomically. */
export async function createWorkspaceWithOwner(db: Db, userId: string, name: string) {
  return db.transaction(async (tx) => {
    const [workspace] = await tx.insert(workspaces).values({ name }).returning();
    if (!workspace) throw new Error("insert into workspaces returned no row");
    await tx.insert(memberships).values({ workspaceId: workspace.id, userId, role: "owner" });
    return workspace;
  });
}

export async function renameWorkspace(db: DbOrTx, workspaceId: string, name: string) {
  const [workspace] = await db
    .update(workspaces)
    .set({ name, updatedAt: sql`now()` })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  return workspace ?? null;
}

/** Deletes the workspace; boards, tasks, memberships and invites go with it (ON DELETE CASCADE). */
export async function deleteWorkspace(db: DbOrTx, workspaceId: string): Promise<void> {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
}

/**
 * Locks the workspace row until the transaction ends. Membership changes take this lock first,
 * so "count the owners, then change a role" can't interleave with another such change.
 */
export async function lockWorkspace(tx: Tx, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`select 1 from ${workspaces} where ${workspaces.id} = ${workspaceId} for update`,
  );
}

const memberColumns = {
  userId: memberships.userId,
  displayName: users.displayName,
  email: users.email,
  role: memberships.role,
  joinedAt: memberships.createdAt,
};

export function listMembers(db: DbOrTx, workspaceId: string) {
  return db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, workspaceId))
    .orderBy(asc(memberships.createdAt), asc(users.displayName));
}

export async function findMember(db: DbOrTx, workspaceId: string, userId: string) {
  const [member] = await db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  return member ?? null;
}

export async function countOwners(db: DbOrTx, workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, "owner")));
  return row?.count ?? 0;
}

export async function setMemberRole(
  db: DbOrTx,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  await db
    .update(memberships)
    .set({ role })
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
}

export async function deleteMember(db: DbOrTx, workspaceId: string, userId: string): Promise<void> {
  await db
    .delete(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
}

export async function insertMember(
  db: DbOrTx,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  await db.insert(memberships).values({ workspaceId, userId, role });
}
