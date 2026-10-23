import { roleCan, type WorkspaceAction, type WorkspaceRole } from "@taskplanner/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";

/*
 * Authorisation policy. Every service method loads the resource *together with the caller's
 * membership role* in its workspace (one query, see repositories) and then calls `authorize`.
 *
 * - No membership → 404, not 403. Answering 403 would confirm that the ID exists, which leaks
 *   information to someone probing IDs from another tenant (IDOR).
 * - Member without the required role → 403. They can already see the resource, so nothing leaks.
 *
 * Kept as pure functions so the rules are unit-tested without a database.
 */

// The role → permission table lives in packages/shared (permissions.ts), so the web app shows
// exactly what the API allows.
export type Action = WorkspaceAction;

export function can(role: WorkspaceRole, action: Action): boolean {
  return roleCan(role, action);
}

/**
 * Narrows "resource + caller's role, or null" to the resource, or throws.
 * `resourceName` is used in the 404 message ("Board not found").
 */
export function authorize<T extends { role: WorkspaceRole }>(
  found: T | null | undefined,
  action: Action,
  resourceName: string,
): T {
  if (!found) throw new NotFoundError(resourceName);
  if (!can(found.role, action)) throw new ForbiddenError();
  return found;
}

/**
 * A workspace must always have at least one owner, or nobody could manage it again. Called
 * before changing or removing a membership, with the number of owners counted while the
 * workspace row is locked (so two owners demoting each other at once can't both succeed).
 *
 * `newRole` is null when the member is being removed.
 */
export function ensureAnOwnerRemains(
  ownerCount: number,
  currentRole: WorkspaceRole,
  newRole: WorkspaceRole | null,
): void {
  const losesOwner = currentRole === "owner" && newRole !== "owner";
  if (losesOwner && ownerCount <= 1) {
    throw new ConflictError(
      "A workspace needs at least one owner. Make someone else an owner first, or delete the workspace.",
    );
  }
}
