import type { FastifyPluginAsync } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import type { Auth } from "../../auth";
import { ForbiddenError } from "../../errors";
import { comesFromTrustedOrigin } from "../csrf";

/**
 * Mounts Better Auth's endpoints (/api/auth/sign-up/email, /sign-in/email, /sign-out,
 * /revoke-sessions, /get-session, ...). Better Auth speaks the web-standard Request/Response
 * API, so this adapter converts Fastify's request into a Request and copies the Response back,
 * keeping every Set-Cookie header separate (a joined Set-Cookie header would be corrupted).
 */
export const authRoutes: FastifyPluginAsync<{
  auth: Auth;
  trustedOrigins: readonly string[];
}> = async (app, { auth, trustedOrigins }) => {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    // Better Auth documents its own endpoints; keep them out of our OpenAPI document.
    schema: { hide: true },
    handler: async (request, reply) => {
      // Every auth POST must come from our own pages, cookies or not. Better Auth checks Origin
      // only when cookies are sent, which leaves login CSRF open: another site could sign a
      // visitor in to an account the attacker controls (sign-in) or to a demo (/demo/start).
      if (request.method === "POST" && !comesFromTrustedOrigin(request.headers, trustedOrigins)) {
        throw new ForbiddenError("Cross-site request blocked");
      }
      const url = new URL(request.url, `${request.protocol}://${request.host}`);
      // Better Auth takes the client IP (for rate limits and the sessions list) from
      // X-Forwarded-For, which any client can set. Replace it with the address Fastify resolved:
      // the TCP peer, or the proxy-reported client only for proxies TRUST_PROXY allows.
      const headers = fromNodeHeaders(request.headers);
      headers.set("x-forwarded-for", request.ip);
      const response = await auth.handler(
        new Request(url, {
          method: request.method,
          headers,
          body: request.body === undefined ? undefined : JSON.stringify(request.body),
        }),
      );

      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      const body = await response.text();
      return reply.send(body.length > 0 ? body : null);
    },
  });
};
