import type { FastifyInstance } from "fastify";
import { ForbiddenError } from "../errors";

/*
 * CSRF protection for cookie-authenticated API routes.
 *
 * The attack: a page on evil.example makes the victim's browser send a request to our API, and
 * the browser attaches the victim's session cookie. Defences, in layers:
 *
 * 1. SameSite=Lax session cookie: modern browsers don't attach it to cross-site POST/PATCH/
 *    DELETE or fetch() requests at all.
 * 2. This check (OWASP "verify origin with standard headers"): a state-changing request that
 *    carries cookies must say, via the Origin header (or Referer as a fallback), that it comes
 *    from one of our own origins. Browsers set Origin themselves; a page can't forge it.
 * 3. Request bodies must be application/json (Fastify returns 415 otherwise). An HTML form can't
 *    send JSON, and a cross-site fetch() with JSON triggers a CORS preflight, which our CORS
 *    allowlist refuses.
 *
 * The /api/auth routes apply the origin rule to every POST (http/routes/auth.ts). Safe methods (GET,
 * HEAD, OPTIONS) must not change state, so they are not checked.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isCrossSiteRequest(
  method: string,
  headers: {
    cookie?: string | undefined;
    origin?: string | undefined;
    referer?: string | undefined;
  },
  trustedOrigins: readonly string[],
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  // Without cookies there are no ambient credentials to abuse (and the request will get a 401).
  if (!headers.cookie) return false;
  return !comesFromTrustedOrigin(headers, trustedOrigins);
}

/**
 * Whether the browser says the request comes from one of our origins (Origin, or Referer as a
 * fallback). The auth routes require it on every POST, with or without cookies, because those
 * requests can *create* a session: a cross-site page must not sign a visitor in to an account of
 * its choosing (login CSRF).
 */
export function comesFromTrustedOrigin(
  headers: { origin?: string | null | undefined; referer?: string | null | undefined },
  trustedOrigins: readonly string[],
): boolean {
  const origin = headers.origin ?? originOf(headers.referer ?? undefined);
  return !!origin && origin !== "null" && trustedOrigins.includes(origin);
}

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** Rejects cross-site state-changing requests in the plugin scope it is registered in. */
export function rejectCrossSiteRequests(app: FastifyInstance, trustedOrigins: readonly string[]) {
  app.addHook("onRequest", async (request) => {
    if (isCrossSiteRequest(request.method, request.headers, trustedOrigins)) {
      throw new ForbiddenError("Cross-site request blocked");
    }
  });
}
