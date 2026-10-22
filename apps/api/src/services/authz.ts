import type { WorkspaceRole } from "@taskplanner/shared";
import { ForbiddenError, NotFoundError } from "../errors";

/**
 * Authorisation policy. Every service method loads the resource *together with the caller's
 * membership role* in its workspace (one query, see repositories) and then calls `authorize`.
 *
 * - No membership → 404, not 403. Answering 403 would confirm that the ID exists, which leaks
 *   information to someone probing IDs from another tenant (IDOR).
 * - Member without the required role → 403. They can already see the resource, so nothing leaks.
 *
 * Kept as pure functions so the rules are unit-tested without a database.
 */
export type Action = "read" | "write";

const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, owner: 2 };
const REQUIRED_ROLE: Record<Action, WorkspaceRole> = { read: "viewer", write: "editor" };

export function can(role: WorkspaceRole, action: Action): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[REQUIRED_ROLE[action]];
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
