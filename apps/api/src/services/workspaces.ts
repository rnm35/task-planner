import {
  INVITE_TTL_DAYS,
  type CreatedInvite,
  type CreateInviteBody,
  type CreateWorkspaceBody,
  type Invite,
  type InvitePreview,
  type MeResponse,
  type Member,
  type UpdateWorkspaceBody,
  type WorkspaceMembership,
  type WorkspaceRole,
} from "@taskplanner/shared";
import type { Db } from "../db/client";
import { ConflictError, NotFoundError, UnauthenticatedError } from "../errors";
import type { Actor } from "../http/actor";
import { notifyChange } from "../realtime/changes";
import { listBoardIds } from "../repositories/boards";
import * as invitesRepo from "../repositories/invites";
import { clearAssignments } from "../repositories/tasks";
import * as workspacesRepo from "../repositories/workspaces";
import { authorize, ensureAnOwnerRemains } from "./authz";
import { generateInviteToken, hashInviteToken, inviteUrl } from "./invite-tokens";

const DAY_MS = 24 * 60 * 60 * 1000;

function toMemberDto(row: { joinedAt: Date } & Omit<Member, "joinedAt">): Member {
  return { ...row, joinedAt: row.joinedAt.toISOString() };
}

/**
 * Workspaces, their members, and invites. Everything here is scoped to one workspace and starts
 * by authorising the caller's membership in it (see authz.ts): reading needs any role,
 * managing (rename, delete, roles, removals, invites) needs owner.
 */
export class WorkspaceService {
  constructor(
    private readonly db: Db,
    private readonly appOrigin: string,
  ) {}

  /** The caller and the workspaces they belong to (with their role in each). */
  async getMe(actor: Actor): Promise<MeResponse> {
    const user = await workspacesRepo.findUser(this.db, actor.userId);
    // The actor resolver found this user moments ago; it can only vanish if deleted concurrently.
    if (!user) throw new UnauthenticatedError();
    const workspaces = await workspacesRepo.listWorkspacesForUser(this.db, actor.userId);
    return {
      user: { ...user, demoExpiresAt: user.demoExpiresAt?.toISOString() ?? null },
      workspaces,
    };
  }

  async create(actor: Actor, body: CreateWorkspaceBody): Promise<WorkspaceMembership> {
    const workspace = await workspacesRepo.createWorkspaceWithOwner(
      this.db,
      actor.userId,
      body.name,
    );
    return { id: workspace.id, name: workspace.name, role: "owner" };
  }

  async rename(
    actor: Actor,
    workspaceId: string,
    body: UpdateWorkspaceBody,
  ): Promise<WorkspaceMembership> {
    const { role } = authorize(await this.membership(actor, workspaceId), "manage", "Workspace");
    const workspace = await workspacesRepo.renameWorkspace(this.db, workspaceId, body.name);
    if (!workspace) throw new NotFoundError("Workspace");
    return { id: workspace.id, name: workspace.name, role };
  }

  async delete(actor: Actor, workspaceId: string): Promise<void> {
    authorize(await this.membership(actor, workspaceId), "manage", "Workspace");
    await this.db.transaction(async (tx) => {
      // Boards go with the workspace (cascade); tell anyone watching one.
      for (const boardId of await listBoardIds(tx, workspaceId)) {
        await notifyChange(tx, { kind: "board-deleted", boardId });
      }
      await workspacesRepo.deleteWorkspace(tx, workspaceId);
    });
  }

  async listMembers(actor: Actor, workspaceId: string): Promise<Member[]> {
    authorize(await this.membership(actor, workspaceId), "read", "Workspace");
    const rows = await workspacesRepo.listMembers(this.db, workspaceId);
    return rows.map(toMemberDto);
  }

  /**
   * Owners only. A workspace can never be left without an owner.
   *
   * The workspace lock is taken *before* anything is read, so the caller's own role, the
   * target's role and the owner count are all read under it. Otherwise two owners demoting each
   * other at the same moment could both see "2 owners" and leave the workspace with none, or one
   * could act on a role it had already lost while waiting. (Locking before authorising is fine:
   * IDs are unguessable and the lock lasts milliseconds.)
   */
  async changeRole(
    actor: Actor,
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): Promise<Member> {
    return this.db.transaction(async (tx) => {
      await workspacesRepo.lockWorkspace(tx, workspaceId);
      authorize(
        await workspacesRepo.findMembership(tx, workspaceId, actor.userId),
        "manage",
        "Workspace",
      );
      const target = await workspacesRepo.findMember(tx, workspaceId, userId);
      if (!target) throw new NotFoundError("Member");
      ensureAnOwnerRemains(await workspacesRepo.countOwners(tx, workspaceId), target.role, role);
      await workspacesRepo.setMemberRole(tx, workspaceId, userId, role);
      // Their open board connections re-check access (realtime/hub.ts).
      await notifyChange(tx, { kind: "access", workspaceId, userId });
      return toMemberDto({ ...target, role });
    });
  }

  /**
   * Removes a member. Owners can remove anyone; any member can remove themselves (leave).
   * Either way the last owner can't go. Locks first, like changeRole.
   */
  async removeMember(actor: Actor, workspaceId: string, userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await workspacesRepo.lockWorkspace(tx, workspaceId);
      const leaving = userId === actor.userId;
      authorize(
        await workspacesRepo.findMembership(tx, workspaceId, actor.userId),
        leaving ? "read" : "manage",
        "Workspace",
      );
      const target = await workspacesRepo.findMember(tx, workspaceId, userId);
      if (!target) throw new NotFoundError("Member");
      ensureAnOwnerRemains(await workspacesRepo.countOwners(tx, workspaceId), target.role, null);
      await workspacesRepo.deleteMember(tx, workspaceId, userId);
      // Nobody outside the workspace can be responsible for its tasks.
      for (const task of await clearAssignments(tx, workspaceId, userId)) {
        await notifyChange(tx, { kind: "task", boardId: task.boardId, taskId: task.id });
      }
      // Closes their open board connections in this workspace.
      await notifyChange(tx, { kind: "access", workspaceId, userId });
    });
  }

  async listInvites(actor: Actor, workspaceId: string): Promise<Invite[]> {
    authorize(await this.membership(actor, workspaceId), "manage", "Workspace");
    const rows = await invitesRepo.listPendingInvites(this.db, workspaceId);
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    }));
  }

  /** Creates a single-use invite link. The token is returned here once and never stored. */
  async createInvite(
    actor: Actor,
    workspaceId: string,
    body: CreateInviteBody,
  ): Promise<CreatedInvite> {
    authorize(await this.membership(actor, workspaceId), "manage", "Workspace");
    const token = generateInviteToken();
    const invite = await invitesRepo.insertInvite(this.db, {
      workspaceId,
      role: body.role,
      tokenHash: hashInviteToken(token),
      createdBy: actor.userId,
      expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * DAY_MS),
    });
    const creator = await workspacesRepo.findUser(this.db, actor.userId);
    return {
      id: invite.id,
      role: invite.role,
      createdByName: creator?.displayName ?? null,
      createdAt: invite.createdAt.toISOString(),
      expiresAt: invite.expiresAt.toISOString(),
      url: inviteUrl(this.appOrigin, token),
    };
  }

  async revokeInvite(actor: Actor, workspaceId: string, inviteId: string): Promise<void> {
    authorize(await this.membership(actor, workspaceId), "manage", "Workspace");
    if (!(await invitesRepo.revokeInvite(this.db, workspaceId, inviteId))) {
      throw new NotFoundError("Invite");
    }
  }

  /**
   * What an invite link offers, for any signed-in user holding it. Unknown, used, revoked and
   * expired links all look the same (404): the holder learns nothing about why.
   */
  async previewInvite(actor: Actor, token: string): Promise<InvitePreview> {
    const invite = await invitesRepo.findPendingInvite(this.db, hashInviteToken(token));
    if (!invite) throw new NotFoundError("Invite");
    const existing = await workspacesRepo.findMembership(this.db, invite.workspaceId, actor.userId);
    return {
      workspaceName: invite.workspaceName,
      role: invite.role,
      invitedByName: invite.invitedByName,
      expiresAt: invite.expiresAt.toISOString(),
      alreadyMember: existing !== null,
    };
  }

  /**
   * Joins the workspace with the invite's role. Claiming the invite and adding the membership
   * happen in one transaction: if the caller is already a member, the transaction rolls back and
   * the invite stays usable by the person it was meant for.
   */
  async acceptInvite(actor: Actor, token: string): Promise<WorkspaceMembership> {
    return this.db.transaction(async (tx) => {
      const claimed = await invitesRepo.claimInvite(tx, hashInviteToken(token), actor.userId);
      if (!claimed) throw new NotFoundError("Invite");
      if (await workspacesRepo.findMembership(tx, claimed.workspaceId, actor.userId)) {
        throw new ConflictError("You're already a member of this workspace");
      }
      await workspacesRepo.insertMember(tx, claimed.workspaceId, actor.userId, claimed.role);
      const workspaces = await workspacesRepo.listWorkspacesForUser(tx, actor.userId);
      const joined = workspaces.find((w) => w.id === claimed.workspaceId);
      if (!joined) throw new Error("membership just created is missing");
      return joined;
    });
  }

  private membership(actor: Actor, workspaceId: string) {
    return workspacesRepo.findMembership(this.db, workspaceId, actor.userId);
  }
}
