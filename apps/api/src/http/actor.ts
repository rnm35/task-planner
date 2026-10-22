import type { FastifyRequest } from "fastify";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { users } from "../db/schema";

/** The authenticated caller. Services receive this and scope every query by it. */
export interface Actor {
  userId: string;
}

/** Works out who is calling, or returns null for an unauthenticated request (→ 401). */
export type ActorResolver = (request: FastifyRequest) => Promise<Actor | null>;

/**
 * Stand-in for authentication: every request acts as one seeded user.
 *
 * The rest of the stack is already multi-tenant: routes require an actor, and services check the
 * actor's workspace membership on every call. Adding authentication means swapping this resolver for one that reads a
 * session cookie; nothing below the HTTP layer changes. Tests inject their own resolver to act as
 * different users (see test/helpers.ts).
 */
export function singleUserResolver(db: Db, email: string): ActorResolver {
  return async () => {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
      .limit(1);
    return user ? { userId: user.id } : null;
  };
}
