import {
  ACTIVE_TOKENS_MAX,
  type CreatedToken,
  type CreateTokenBody,
  type PersonalAccessToken,
  type TokenScope,
} from "@taskplanner/shared";
import { eq } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db/client";
import { users, type PersonalAccessTokenRow } from "../db/schema";
import { ConflictError, NotFoundError } from "../errors";
import type { Actor } from "../http/actor";
import * as tokensRepo from "../repositories/tokens";
import { findMembership, findUser } from "../repositories/workspaces";
import { authorize } from "./authz";

/*
 * Personal access tokens. Same construction as invite tokens (services/invite-tokens.ts): 32
 * random bytes, so a fast SHA-256 is enough to store them and look them up. The "tpat_" prefix
 * makes a leaked token recognisable (secret scanners can match on it) and lets the server reject
 * other strings without a database lookup.
 */
const TOKEN_PREFIX = "tpat_";
/** How much of a token is kept in clear to tell tokens apart: the prefix plus 6 characters. */
const VISIBLE_CHARS = TOKEN_PREFIX.length + 6;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function toTokenDto(row: PersonalAccessTokenRow): PersonalAccessToken {
  return {
    id: row.id,
    name: row.name,
    prefix: row.tokenPrefix,
    scope: row.scope,
    workspaceId: row.workspaceId,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/** Who a token speaks for, and how far it reaches. */
export interface TokenPrincipal {
  tokenId: string;
  userId: string;
  scope: TokenScope;
  /** Only this workspace, or null for every workspace the user belongs to. */
  workspaceId: string | null;
}

export class TokenService {
  constructor(private readonly db: Db) {}

  async list(actor: Actor): Promise<PersonalAccessToken[]> {
    return (await tokensRepo.listTokens(this.db, actor.userId)).map(toTokenDto);
  }

  async create(actor: Actor, body: CreateTokenBody): Promise<CreatedToken> {
    if (body.workspaceId) {
      // A token can be limited to a workspace you belong to, not one you don't (404 as usual).
      authorize(await findMembership(this.db, body.workspaceId, actor.userId), "read", "Workspace");
    }
    return this.db.transaction(async (tx) => {
      // Lock the user's row so two simultaneous requests can't both pass the count.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, actor.userId)).for("update");
      if ((await tokensRepo.countUsableTokens(tx, actor.userId)) >= ACTIVE_TOKENS_MAX) {
        throw new ConflictError(
          `You already have ${ACTIVE_TOKENS_MAX} active tokens. Revoke one before creating another.`,
        );
      }
      const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
      const row = await tokensRepo.insertToken(tx, {
        userId: actor.userId,
        name: body.name,
        tokenHash: hashToken(token),
        tokenPrefix: token.slice(0, VISIBLE_CHARS),
        scope: body.scope,
        workspaceId: body.workspaceId,
        expiresAt:
          body.expiresInDays === null
            ? null
            : new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000),
      });
      return { token, info: toTokenDto(row) };
    });
  }

  async revoke(actor: Actor, tokenId: string): Promise<void> {
    if (!(await tokensRepo.revokeToken(this.db, actor.userId, tokenId))) {
      throw new NotFoundError("Token");
    }
  }

  /**
   * The principal for a bearer token, or null if it isn't a usable token: unknown, revoked,
   * expired, or belonging to a demo account past its expiry.
   */
  async authenticate(token: string): Promise<TokenPrincipal | null> {
    if (!token.startsWith(TOKEN_PREFIX)) return null;
    const row = await tokensRepo.findUsableToken(this.db, hashToken(token));
    if (!row) return null;
    const user = await findUser(this.db, row.userId);
    if (!user || (user.demoExpiresAt && user.demoExpiresAt <= new Date())) return null;
    await tokensRepo.touchToken(this.db, row.id);
    return { tokenId: row.id, userId: row.userId, scope: row.scope, workspaceId: row.workspaceId };
  }
}
