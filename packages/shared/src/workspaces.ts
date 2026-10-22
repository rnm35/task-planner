import { z } from "zod";
import { idSchema, workspaceRoleSchema } from "./common";

export const userSchema = z
  .object({
    id: idSchema,
    email: z.email(),
    displayName: z.string(),
    /** Whether sign-in requires a second factor (TOTP or a recovery code). */
    twoFactorEnabled: z.boolean(),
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
