import { fromNodeHeaders } from "better-auth/node";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Auth } from "../auth";

/** The authenticated caller. Services receive this and scope every query by it. */
export interface Actor {
  userId: string;
}

/** Works out who is calling, or returns null for an unauthenticated request (→ 401). */
export type ActorResolver = (
  request: FastifyRequest,
  /** Absent when re-checking an open WebSocket, which can't set cookies any more. */
  reply?: FastifyReply,
) => Promise<Actor | null>;

/**
 * Identifies the caller from the session cookie: Better Auth checks the cookie's signature, then
 * looks the token up in `sessions` (unexpired, not revoked) and returns its user.
 *
 * When a session is due for its sliding-expiry refresh, Better Auth also returns a fresh
 * Set-Cookie; we pass it through so the cookie's lifetime keeps up with the database row.
 */
export function sessionResolver(auth: Auth): ActorResolver {
  return async (request, reply) => {
    const { headers, response } = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    const cookies = headers.getSetCookie();
    if (cookies.length > 0) reply?.header("set-cookie", cookies);
    if (!response) return null;
    // A demo account stops working at its expiry, even if cleanup hasn't deleted it yet.
    if (isExpiredDemo(response.user.demoExpiresAt)) return null;
    return { userId: response.user.id };
  };
}

function isExpiredDemo(demoExpiresAt: Date | string | null | undefined): boolean {
  return demoExpiresAt != null && new Date(demoExpiresAt).getTime() <= Date.now();
}
