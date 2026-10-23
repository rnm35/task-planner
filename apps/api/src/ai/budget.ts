import { sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client";
import { aiUsage } from "../db/schema";

/*
 * Spending limits for AI calls, per UTC day: tokens and requests per user, and tokens for the
 * whole server (so many accounts, demo visitors included, can't add up to a surprise bill).
 *
 * Reserve, then settle. Before calling the provider, a fixed allowance (enough for the largest
 * possible call) is reserved against both limits in one transaction. Each reservation is a
 * single INSERT ... ON CONFLICT DO UPDATE ... WHERE <still within the limit>: the row lock
 * serialises concurrent requests and each re-checks the limit against the latest total, so
 * twenty requests at once can't all slip past "one call left". If either limit would be
 * exceeded, nothing is reserved. After the call, the reservation is replaced by the tokens
 * actually used (or refunded if the call failed before using any).
 */
export interface AiLimits {
  tokensPerUser: number;
  requestsPerUser: number;
  tokensTotal: number;
}

export class AiBudgetExceededError extends Error {
  constructor(readonly scope: "user" | "all") {
    super(`AI budget exceeded (${scope})`);
    this.name = "AiBudgetExceededError";
  }
}

/** Today's UTC date: the day a reservation and its settlement both count against. */
export function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

async function reserveIn(
  db: DbOrTx,
  day: string,
  scope: string,
  tokens: number,
  limits: { tokens: number; requests: number | null },
): Promise<boolean> {
  const rows = await db
    .insert(aiUsage)
    .values({ scope, day, tokens, requests: 1 })
    .onConflictDoUpdate({
      target: [aiUsage.scope, aiUsage.day],
      set: {
        tokens: sql`${aiUsage.tokens} + excluded.tokens`,
        requests: sql`${aiUsage.requests} + 1`,
      },
      setWhere:
        limits.requests === null
          ? sql`${aiUsage.tokens} + excluded.tokens <= ${limits.tokens}`
          : sql`${aiUsage.tokens} + excluded.tokens <= ${limits.tokens} and ${aiUsage.requests} + 1 <= ${limits.requests}`,
    })
    .returning({ scope: aiUsage.scope });
  return rows.length > 0;
}

/**
 * Reserves `tokens` for one call by `userId` on `day`, or throws AiBudgetExceededError.
 * Settle against the same `day`, even if the call ends after midnight.
 */
export async function reserveAiBudget(
  db: Db,
  day: string,
  userId: string,
  tokens: number,
  limits: AiLimits,
): Promise<void> {
  await db.transaction(async (tx) => {
    const user = { tokens: limits.tokensPerUser, requests: limits.requestsPerUser };
    if (!(await reserveIn(tx, day, `user:${userId}`, tokens, user))) {
      throw new AiBudgetExceededError("user");
    }
    // Throwing here rolls back the user's reservation too.
    if (
      !(await reserveIn(tx, day, "all", tokens, {
        tokens: limits.tokensTotal,
        requests: null,
      }))
    ) {
      throw new AiBudgetExceededError("all");
    }
  });
}

/** Replaces a reservation with what the call actually used (0 if it used nothing). */
export async function settleAiBudget(
  db: Db,
  day: string,
  userId: string,
  reserved: number,
  used: number,
): Promise<void> {
  const delta = used - reserved;
  await db.execute(sql`
    update ${aiUsage} set tokens = greatest(${aiUsage.tokens} + ${delta}, 0)
    where ${aiUsage.day} = ${day} and ${aiUsage.scope} in (${`user:${userId}`}, 'all')`);
}
