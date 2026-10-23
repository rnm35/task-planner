import type { WorkspaceRole } from "./common";

/*
 * What each workspace role may do. The API enforces this (apps/api/src/services/authz.ts);
 * the web app uses the same table only to decide what to show, never as the security boundary.
 *
 * - read:   see the workspace, its boards, tasks and members (viewer and up)
 * - write:  create, change and delete boards and tasks (editor and up)
 * - manage: rename or delete the workspace, change roles, remove members, create and revoke
 *           invites (owner only)
 */
export type WorkspaceAction = "read" | "write" | "manage";

const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, owner: 2 };
const REQUIRED_ROLE: Record<WorkspaceAction, WorkspaceRole> = {
  read: "viewer",
  write: "editor",
  manage: "owner",
};

export function roleCan(role: WorkspaceRole, action: WorkspaceAction): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[REQUIRED_ROLE[action]];
}
