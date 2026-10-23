import {
  boardParamsSchema,
  draftTaskBodySchema,
  draftTaskResponseSchema,
  featuresSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors } from "./schemas";

export const aiRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/features",
    {
      schema: {
        tags: ["AI"],
        summary: "Optional features available on this server",
        response: { 200: featuresSchema, ...commonErrors },
      },
    },
    () => ({ ai: services.ai.enabled }),
  );

  app.post(
    "/boards/:boardId/tasks/draft",
    {
      schema: {
        tags: ["AI"],
        summary: "Suggest a task from a free-text note (nothing is saved)",
        description:
          'Reads a note such as "submit the report next Friday, high priority" and returns a ' +
          "draft task for the user to check and save with POST /boards/{boardId}/tasks. Needs " +
          "write access. `today` is the caller's local date, used for relative dates. Limited " +
          "per user per day (429); 503 when AI is not enabled or the provider is unavailable.",
        params: boardParamsSchema,
        body: draftTaskBodySchema,
        response: { 200: draftTaskResponseSchema, ...commonErrors, ...errors(403, 404, 429, 503) },
      },
    },
    async (request) => ({
      draft: await services.ai.draftTask(actorOf(request), request.params.boardId, request.body),
    }),
  );
};
