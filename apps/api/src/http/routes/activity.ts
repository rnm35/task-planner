import {
  activityPageQuerySchema,
  activityPageSchema,
  boardParamsSchema,
} from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors, errors } from "./schemas";

export const activityRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/boards/:boardId/activity",
    {
      schema: {
        tags: ["Activity"],
        summary: "A board's activity log, newest first",
        description:
          "Returns the newest `limit` entries (default 30, max 100). To load older ones, pass " +
          "the page's `olderCursor` as `before`; it is null once the first entry is reached. " +
          "Entries are kept for 90 days.",
        params: boardParamsSchema,
        querystring: activityPageQuerySchema,
        response: { 200: activityPageSchema, ...commonErrors, ...errors(404) },
      },
    },
    (request) => services.activity.list(actorOf(request), request.params.boardId, request.query),
  );
};
