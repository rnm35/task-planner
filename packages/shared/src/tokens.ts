import { z } from "zod";
import { idSchema, timestampSchema } from "./common";

/*
 * Personal access tokens for the MCP server: they let an AI assistant (Claude Code, Claude
 * Desktop, any MCP client) work on your boards as you. A token can only narrow what you may do:
 * "read" or "write" (write includes read), optionally limited to one workspace.
 */
export const TOKEN_SCOPES = ["read", "write"] as const;
export const tokenScopeSchema = z.enum(TOKEN_SCOPES);
export type TokenScope = z.infer<typeof tokenScopeSchema>;

export const TOKEN_NAME_MAX = 100;
export const TOKEN_EXPIRY_MAX_DAYS = 365;
/** At most this many tokens that still work, per user. */
export const ACTIVE_TOKENS_MAX = 20;

/** A token as listed (the secret itself is never shown again after creation). */
export const personalAccessTokenSchema = z
  .object({
    id: idSchema,
    name: z.string(),
    /** The start of the token, to tell tokens apart; not enough to use it. */
    prefix: z.string(),
    scope: tokenScopeSchema,
    /** Limited to this workspace, or null for all of yours. */
    workspaceId: idSchema.nullable(),
    createdAt: timestampSchema,
    expiresAt: timestampSchema.nullable(),
    lastUsedAt: timestampSchema.nullable(),
    revokedAt: timestampSchema.nullable(),
  })
  .meta({ id: "PersonalAccessToken" });
export type PersonalAccessToken = z.infer<typeof personalAccessTokenSchema>;

export const personalAccessTokenListSchema = z
  .object({ items: z.array(personalAccessTokenSchema) })
  .meta({ id: "PersonalAccessTokenList" });

export const createTokenBodySchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required").max(TOKEN_NAME_MAX),
  scope: tokenScopeSchema,
  workspaceId: idSchema.nullable().default(null),
  /** Days until it stops working; null for no expiry. */
  expiresInDays: z.number().int().min(1).max(TOKEN_EXPIRY_MAX_DAYS).nullable().default(90),
});
export type CreateTokenInput = z.input<typeof createTokenBodySchema>;
export type CreateTokenBody = z.output<typeof createTokenBodySchema>;

/** Returned once, at creation: the only time the full token is ever shown. */
export const createdTokenSchema = z
  .object({ token: z.string(), info: personalAccessTokenSchema })
  .meta({ id: "CreatedToken" });
export type CreatedToken = z.infer<typeof createdTokenSchema>;

export const tokenParamsSchema = z.object({ tokenId: idSchema });
