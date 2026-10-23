import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { personalAccessTokens } from "../db/schema";

/** Tokens that still work: not revoked and not expired. */
const usable = and(
  isNull(personalAccessTokens.revokedAt),
  or(isNull(personalAccessTokens.expiresAt), gt(personalAccessTokens.expiresAt, sql`now()`)),
);

export function listTokens(db: DbOrTx, userId: string) {
  return db
    .select()
    .from(personalAccessTokens)
    .where(eq(personalAccessTokens.userId, userId))
    .orderBy(desc(personalAccessTokens.createdAt), desc(personalAccessTokens.id));
}

export async function countUsableTokens(db: DbOrTx, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(personalAccessTokens)
    .where(and(eq(personalAccessTokens.userId, userId), usable));
  return row?.n ?? 0;
}

export async function insertToken(db: DbOrTx, values: typeof personalAccessTokens.$inferInsert) {
  const [row] = await db.insert(personalAccessTokens).values(values).returning();
  if (!row) throw new Error("insert into personal_access_tokens returned no row");
  return row;
}

/** Revokes one of the user's own tokens; null if there is no such token of theirs. */
export async function revokeToken(db: DbOrTx, userId: string, tokenId: string) {
  const [row] = await db
    .update(personalAccessTokens)
    .set({ revokedAt: sql`coalesce(${personalAccessTokens.revokedAt}, now())` })
    .where(and(eq(personalAccessTokens.id, tokenId), eq(personalAccessTokens.userId, userId)))
    .returning();
  return row ?? null;
}

/** The usable token with this hash, or null (unknown, revoked or expired). */
export async function findUsableToken(db: DbOrTx, tokenHash: string) {
  const [row] = await db
    .select()
    .from(personalAccessTokens)
    .where(and(eq(personalAccessTokens.tokenHash, tokenHash), usable));
  return row ?? null;
}

/**
 * Records that a token was used, at most once a minute per token: a write on every MCP call
 * would cost more than the information is worth.
 */
export async function touchToken(db: DbOrTx, tokenId: string): Promise<void> {
  await db
    .update(personalAccessTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(personalAccessTokens.id, tokenId),
        or(
          isNull(personalAccessTokens.lastUsedAt),
          sql`${personalAccessTokens.lastUsedAt} < now() - interval '1 minute'`,
        ),
      ),
    );
}
