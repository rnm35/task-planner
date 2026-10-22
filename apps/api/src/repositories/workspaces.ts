import { and, asc, eq } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { memberships, users, workspaces } from "../db/schema";

/*
 * Repositories contain SQL and nothing else: no authorisation decisions, no HTTP. Each function
 * takes a Db or a transaction handle so services can compose several calls atomically.
 */

export async function findUser(db: DbOrTx, userId: string) {
  const [user] = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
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
