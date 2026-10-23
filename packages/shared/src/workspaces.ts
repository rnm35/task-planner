import { z } from "zod";
import { idSchema, listOf, timestampSchema, workspaceRoleSchema } from "./common";

export const userSchema = z
  .object({
    id: idSchema,
    email: z.email(),
    displayName: z.string(),
    /** Whether sign-in requires a second factor (TOTP or a recovery code). */
    twoFactorEnabled: z.boolean(),
    /** For a "Try the demo" account, when it is deleted; null for a real account. */
    demoExpiresAt: timestampSchema.nullable(),
  })
  .meta({ id: "User" });
export type User = z.infer<typeof userSchema>;

/** A workspace as seen by a member: includes the caller's role in it. */
export const workspaceMembershipSchema = z
  .object({
    id: idSchema,
    name: z.string(),
    role: workspaceRoleSchema,
  })
  .meta({ id: "WorkspaceMembership" });
export type WorkspaceMembership = z.infer<typeof workspaceMembershipSchema>;

export const meResponseSchema = z
  .object({
    user: userSchema,
    workspaces: z.array(workspaceMembershipSchema),
  })
  .meta({ id: "Me" });
export type MeResponse = z.infer<typeof meResponseSchema>;

export const workspaceParamsSchema = z.object({ workspaceId: idSchema });

export const WORKSPACE_NAME_MAX = 100;
export const workspaceNameSchema = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(WORKSPACE_NAME_MAX);

export const createWorkspaceBodySchema = z.strictObject({ name: workspaceNameSchema });
export type CreateWorkspaceBody = z.infer<typeof createWorkspaceBodySchema>;
export const updateWorkspaceBodySchema = z.strictObject({ name: workspaceNameSchema });
export type UpdateWorkspaceBody = z.infer<typeof updateWorkspaceBodySchema>;

/** A member of a workspace, as shown to the other members. */
export const memberSchema = z
  .object({
    userId: idSchema,
    displayName: z.string(),
    email: z.email(),
    role: workspaceRoleSchema,
    joinedAt: timestampSchema,
  })
  .meta({ id: "Member" });
export type Member = z.infer<typeof memberSchema>;
export const memberListSchema = listOf(memberSchema).meta({ id: "MemberList" });
export type MemberList = z.infer<typeof memberListSchema>;

export const memberParamsSchema = z.object({ workspaceId: idSchema, userId: idSchema });
export const updateMemberBodySchema = z.strictObject({ role: workspaceRoleSchema });
export type UpdateMemberBody = z.infer<typeof updateMemberBodySchema>;

/**
 * Roles an invite can grant. Not "owner": ownership is handed over by promoting someone who is
 * already a member, so a leaked link can never make a stranger an owner.
 */
export const INVITE_ROLES = ["editor", "viewer"] as const;
export const inviteRoleSchema = z.enum(INVITE_ROLES);
export type InviteRole = z.infer<typeof inviteRoleSchema>;

/** How long an invite link stays valid. */
export const INVITE_TTL_DAYS = 7;

/** A pending invite, as listed to owners. The token is never shown again after creation. */
export const inviteSchema = z
  .object({
    id: idSchema,
    role: inviteRoleSchema,
    createdByName: z.string().nullable(),
    createdAt: timestampSchema,
    expiresAt: timestampSchema,
  })
  .meta({ id: "Invite" });
export type Invite = z.infer<typeof inviteSchema>;
export const inviteListSchema = listOf(inviteSchema).meta({ id: "InviteList" });

/** Returned once, when the invite is created: includes the link to share. */
export const createdInviteSchema = inviteSchema
  .extend({ url: z.url() })
  .meta({ id: "CreatedInvite" });
export type CreatedInvite = z.infer<typeof createdInviteSchema>;

export const createInviteBodySchema = z.strictObject({ role: inviteRoleSchema });
export type CreateInviteBody = z.infer<typeof createInviteBodySchema>;
export const inviteParamsSchema = z.object({ workspaceId: idSchema, inviteId: idSchema });

/** The secret part of an invite link (43 base64url characters for 32 random bytes). */
export const inviteTokenBodySchema = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid invite link"),
});
export type InviteTokenBody = z.infer<typeof inviteTokenBodySchema>;

/** What someone holding an invite link sees before accepting it. */
export const invitePreviewSchema = z
  .object({
    workspaceName: z.string(),
    role: inviteRoleSchema,
    invitedByName: z.string().nullable(),
    expiresAt: timestampSchema,
    /** The caller is already in this workspace (accepting would fail). */
    alreadyMember: z.boolean(),
  })
  .meta({ id: "InvitePreview" });
export type InvitePreview = z.infer<typeof invitePreviewSchema>;
