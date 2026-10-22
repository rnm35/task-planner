import { meResponseSchema } from "@taskplanner/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { Services } from "../../services";
import { actorOf } from "../request-context";
import { commonErrors } from "./schemas";

export const meRoutes: FastifyPluginAsyncZod<{ services: Services }> = async (
  app,
  { services },
) => {
  app.get(
    "/me",
    {
      schema: {
        tags: ["Me"],
        summary: "The current user and their workspaces",
        response: { 200: meResponseSchema, ...commonErrors },
      },
    },
    (request) => services.workspaces.getMe(actorOf(request)),
  );
};
