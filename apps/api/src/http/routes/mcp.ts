import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyPluginAsync } from "fastify";
import { ForbiddenError, UnauthenticatedError } from "../../errors";
import { buildMcpServer } from "../../mcp/server";
import type { Services } from "../../services";

/**
 * POST /api/mcp: the MCP server over Streamable HTTP, stateless. Each request carries its own
 * bearer token and gets a fresh MCP server, so nothing is held between requests and any API
 * instance can answer. (Stateless mode has no server-to-client stream, so GET and DELETE are
 * 405, as the MCP specification allows.)
 *
 * Authentication is only by personal access token in the Authorization header. Cookies are
 * ignored here, so a web page can't drive this endpoint with a visitor's session (no CSRF);
 * and a request from a browser page on another origin is refused outright, which also covers
 * DNS-rebinding tricks the MCP specification warns about.
 */
export const mcpRoutes: FastifyPluginAsync<{
  services: Services;
  trustedOrigins: readonly string[];
}> = async (app, { services, trustedOrigins }) => {
  app.post("/", { schema: { hide: true } }, async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && !trustedOrigins.includes(origin)) {
      throw new ForbiddenError("Cross-site request blocked");
    }

    const header = request.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
    const principal = token ? await services.tokens.authenticate(token) : null;
    if (!principal) {
      reply.header("www-authenticate", 'Bearer realm="task-planner"');
      throw new UnauthenticatedError("A valid personal access token is required");
    }

    const server = buildMcpServer(services, principal, request.log);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
      enableJsonResponse: true, // plain JSON responses; no SSE needed for these short calls
    });
    // From here the MCP transport writes the response itself.
    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  });

  for (const method of ["GET", "DELETE"] as const) {
    app.route({
      method,
      url: "/",
      schema: { hide: true },
      handler: (_request, reply) =>
        reply
          .code(405)
          .header("allow", "POST")
          .send({
            error: { code: "BAD_REQUEST", message: "This MCP server is stateless: use POST" },
          }),
    });
  }
};
