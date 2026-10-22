import { errorResponseSchema } from "@taskplanner/shared";
import { sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../../db/client";

const okSchema = z.object({ status: z.literal("ok") });

/**
 * Probes for the platform (Fly/Render/Kubernetes):
 * - /healthz (liveness): the process is up and serving. Never touches dependencies, so a database
 *   outage doesn't get every instance restarted for nothing.
 * - /readyz (readiness): the instance can do useful work right now (database reachable). A 503
 *   takes it out of the load balancer until it recovers.
 */
export const healthRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get("/healthz", { schema: { tags: ["Health"], response: { 200: okSchema } } }, () => ({
    status: "ok" as const,
  }));

  app.get(
    "/readyz",
    {
      schema: { tags: ["Health"], response: { 200: okSchema, 503: errorResponseSchema } },
    },
    async (request, reply) => {
      try {
        await db.execute(sql`select 1`);
        return { status: "ok" as const };
      } catch (err) {
        request.log.warn({ err }, "readiness check failed: database unreachable");
        return reply
          .code(503)
          .send({ error: { code: "SERVICE_UNAVAILABLE", message: "Database unavailable" } });
      }
    },
  );
};
