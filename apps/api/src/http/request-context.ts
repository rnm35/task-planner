import type { FastifyInstance, FastifyRequest } from "fastify";
import { UnauthenticatedError } from "../errors";
import type { Actor, ActorResolver } from "./actor";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by `requireActor` for every /api/v1 route. */
    actor: Actor | null;
  }
}

/**
 * Resolves the caller for every route in the plugin scope it is registered in, before body
 * validation, so an unauthenticated request gets 401 regardless of what it sent.
 */
export function requireActor(app: FastifyInstance, resolveActor: ActorResolver): void {
  app.decorateRequest("actor", null);
  app.addHook("onRequest", async (request, reply) => {
    request.actor = await resolveActor(request, reply);
    if (!request.actor) throw new UnauthenticatedError();
  });
}

/** The caller of a route protected by `requireActor`. */
export function actorOf(request: FastifyRequest): Actor {
  if (!request.actor) throw new UnauthenticatedError();
  return request.actor;
}
