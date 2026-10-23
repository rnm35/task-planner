import {
  createdTokenSchema,
  createTokenBodySchema,
  personalAccessTokenListSchema,
  tokenParamsSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors, noContent } from "./schemas";

/**
 * Managing personal access tokens. These routes need the browser session (they are in the
 * /api/v1 scope); a token itself only works on the MCP endpoint, so it can't mint more tokens.
 */
export const tokenRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/tokens",
    {
      schema: {
        tags: ["Tokens"],
        summary: "Your personal access tokens (for the MCP server)",
        response: { 200: personalAccessTokenListSchema, ...commonErrors },
      },
    },
    async (request) => ({ items: await services.tokens.list(actorOf(request)) }),
  );

  app.post(
    "/tokens",
    {
      schema: {
        tags: ["Tokens"],
        summary: "Create a token (the full token is in this response only)",
        body: createTokenBodySchema,
        response: { 201: createdTokenSchema, ...commonErrors, ...errors(404, 409) },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await services.tokens.create(actorOf(request), request.body)),
  );

  app.delete(
    "/tokens/:tokenId",
    {
      schema: {
        tags: ["Tokens"],
        summary: "Revoke a token (it stops working at once)",
        params: tokenParamsSchema,
        response: { 204: noContent, ...commonErrors, ...errors(404) },
      },
    },
    async (request, reply) => {
      await services.tokens.revoke(actorOf(request), request.params.tokenId);
      return reply.code(204).send(null);
    },
  );
};
