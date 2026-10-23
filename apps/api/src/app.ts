import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import scalar from "@scalar/fastify-api-reference";
import Fastify, { LogController, type FastifyServerOptions } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { trustedOrigins, type Auth, type AuthConfig } from "./auth";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { sessionResolver, type ActorResolver } from "./http/actor";
import { rejectCrossSiteRequests } from "./http/csrf";
import { registerErrorHandling } from "./http/error-handler";
import { requireActor } from "./http/request-context";
import { authRoutes } from "./http/routes/auth";
import { boardRoutes } from "./http/routes/boards";
import { healthRoutes } from "./http/routes/health";
import { meRoutes } from "./http/routes/me";
import { taskRoutes } from "./http/routes/tasks";
import { workspaceRoutes } from "./http/routes/workspaces";
import { createServices } from "./services";

export interface AppOptions {
  config: Pick<Config, "LOG_LEVEL"> & AuthConfig;
  db: Db;
  auth: Auth;
  /** Defaults to the session cookie. Tests may substitute their own way of naming the caller. */
  resolveActor?: ActorResolver;
}

const HEALTH_PATHS = new Set(["/healthz", "/readyz"]);

/** Accept a caller-supplied request ID (e.g. from a proxy) only if it looks sane; else make one. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
function genReqId(req: IncomingMessage): string {
  const incoming = req.headers["x-request-id"];
  return typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
    ? incoming
    : randomUUID();
}

/**
 * Zod has no "no body" type, so 204 routes declare z.null(), which the generator would document
 * as a JSON null body. @fastify/swagger documents `{ type: "null" }` as no content instead.
 */
const documentNoContent: typeof jsonSchemaTransform = (input) => {
  const output = jsonSchemaTransform(input);
  const response = output.schema.response as Record<string, unknown> | undefined;
  if (response?.["204"]) response["204"] = { type: "null", description: "No content" };
  return output;
};

function loggerOptions(config: AppOptions["config"]): FastifyServerOptions["logger"] {
  return {
    level: config.LOG_LEVEL,
    // Defence in depth: Fastify's default serializers don't log headers, but never let
    // credentials reach the logs if that changes.
    redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
    // Human-readable logs locally; one JSON object per line everywhere else (for log shippers).
    ...(config.NODE_ENV === "development" && {
      transport: {
        target: "pino-pretty",
        options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
      },
    }),
  };
}

/**
 * Builds the Fastify app without starting it. Dependencies (database, auth) are passed in, so
 * tests build the same app against a test database.
 */
export async function buildApp({ config, db, auth, resolveActor }: AppOptions) {
  const app = Fastify({
    logger: loggerOptions(config),
    genReqId,
    logController: new LogController({
      requestIdLogLabel: "requestId",
      // Probes are hit every few seconds by the platform; logging each one drowns real traffic.
      disableRequestLogging: (request) => HEALTH_PATHS.has(request.url),
    }),
    // Largest legitimate body is a task with a 5,000-character description.
    bodyLimit: 64 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  // Request validation and response serialisation both use the Zod schemas from packages/shared.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);

  // Echo the request ID so a user-reported error can be matched to its log lines.
  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  // Same-origin by default (the web app proxies /api); cross-origin only for listed origins.
  await app.register(cors, {
    origin: config.CORS_ORIGINS.length > 0 ? config.CORS_ORIGINS : false,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    // Allow the session cookie on cross-origin requests from the listed origins.
    credentials: true,
  });

  // OpenAPI document generated from the same Zod schemas the routes validate with.
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Task Planner API",
        version: "1.0.0",
        description:
          "Kanban task planner. All errors are `{ error: { code, message, details? } }`. " +
          "Due dates are `YYYY-MM-DD`; timestamps are ISO-8601 UTC.",
      },
      tags: [
        { name: "Me" },
        { name: "Workspaces" },
        { name: "Members" },
        { name: "Invites" },
        { name: "Boards" },
        { name: "Tasks" },
        { name: "Health" },
      ],
    },
    transform: documentNoContent,
    transformObject: jsonSchemaTransformObject,
  });
  await app.register(scalar, { routePrefix: "/api/docs" });

  await app.register(healthRoutes, { db });
  await app.register(authRoutes, { auth });

  const services = createServices(db, { appOrigin: config.APP_ORIGIN });
  await app.register(
    async (api) => {
      // Order matters: reject cross-site writes before doing any session lookup.
      rejectCrossSiteRequests(api, trustedOrigins(config));
      requireActor(api, resolveActor ?? sessionResolver(auth));
      await api.register(meRoutes, { services });
      await api.register(workspaceRoutes, { services });
      await api.register(boardRoutes, { services });
      await api.register(taskRoutes, { services });
    },
    { prefix: "/api/v1" },
  );

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
