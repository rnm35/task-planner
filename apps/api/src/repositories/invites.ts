import type { InviteRole } from "@taskplanner/shared";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { invites, users, workspaces } from "../db/schema";

/** Pending = not accepted, not revoked, not expired. */
const pending = and(
  isNull(invites.acceptedAt),
  isNull(invites.revokedAt),
  gt(invites.expiresAt, sql`now()`),
);

export async function insertInvite(
  db: DbOrTx,
  values: {
    workspaceId: string;
    role: InviteRole;
    tokenHash: string;
    createdBy: string;
    expiresAt: Date;
  },
) {
  const [invite] = await db.insert(invites).values(values).returning();
  if (!invite) throw new Error("insert into invites returned no row");
  return invite;
}

export function listPendingInvites(db: DbOrTx, workspaceId: string) {
  return db
    .select({
      id: invites.id,
      role: invites.role,
      createdByName: users.displayName,
      createdAt: invites.createdAt,
      expiresAt: invites.expiresAt,
    })
    .from(invites)
    .leftJoin(users, eq(users.id, invites.createdBy))
    .where(and(eq(invites.workspaceId, workspaceId), pending))
    .orderBy(desc(invites.createdAt));
}

/** Revokes a pending invite of this workspace. Returns false if there was none to revoke. */
export async function revokeInvite(
  db: DbOrTx,
  workspaceId: string,
  inviteId: string,
): Promise<boolean> {
  const result = await db
    .update(invites)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(invites.id, inviteId), eq(invites.workspaceId, workspaceId), pending));
  return (result.rowCount ?? 0) > 0;
}

/** What the holder of a still-pending invite is told about it, or null. */
export async function findPendingInvite(db: DbOrTx, tokenHash: string) {
  const [invite] = await db
    .select({
      workspaceId: invites.workspaceId,
      workspaceName: workspaces.name,
      role: invites.role,
      invitedByName: users.displayName,
      expiresAt: invites.expiresAt,
    })
    .from(invites)
    .innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
    .leftJoin(users, eq(users.id, invites.createdBy))
    .where(and(eq(invites.tokenHash, tokenHash), pending));
  return invite ?? null;
}

/**
 * Marks a pending invite as accepted by `userId` and returns what it grants, or null if it is
 * not (or no longer) pending. Checking and claiming happen in one UPDATE, so two people using
 * the same link at the same moment can't both get in: Postgres row locking makes the second
 * UPDATE see accepted_at already set and match nothing.
 */
export async function claimInvite(db: DbOrTx, tokenHash: string, userId: string) {
  const [claimed] = await db
    .update(invites)
    .set({ acceptedBy: userId, acceptedAt: sql`now()` })
    .where(and(eq(invites.tokenHash, tokenHash), pending))
    .returning({ workspaceId: invites.workspaceId, role: invites.role });
  return claimed ?? null;
}
