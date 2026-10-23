import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import swagger from "@fastify/swagger";
import scalar from "@scalar/fastify-api-reference";
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { trustedOrigins, type Auth, type AuthConfig } from "./auth";
import type { Config } from "./config";
import type { Pool } from "pg";
import type { Db } from "./db/client";
import { AppError } from "./errors";
import { sessionResolver, type ActorResolver } from "./http/actor";
import { rejectCrossSiteRequests } from "./http/csrf";
import { registerErrorHandling } from "./http/error-handler";
import { requireActor } from "./http/request-context";
import { authRoutes } from "./http/routes/auth";
import { AnthropicProvider } from "./ai/anthropic";
import type { AiProvider } from "./ai/provider";
import { activityRoutes } from "./http/routes/activity";
import { aiRoutes } from "./http/routes/ai";
import { boardRoutes } from "./http/routes/boards";
import { commentRoutes } from "./http/routes/comments";
import { healthRoutes } from "./http/routes/health";
import { meRoutes } from "./http/routes/me";
import { taskRoutes } from "./http/routes/tasks";
import { liveRoutes } from "./http/routes/live";
import { mcpRoutes } from "./http/routes/mcp";
import { tokenRoutes } from "./http/routes/tokens";
import { workspaceRoutes } from "./http/routes/workspaces";
import { BoardHub } from "./realtime/hub";
import { ChangeListener } from "./realtime/listener";
import { PresenceTracker } from "./realtime/presence";
import { createServices } from "./services";

export interface AppOptions {
  config: Pick<
    Config,
    | "LOG_LEVEL"
    | "TRUST_PROXY"
    | "API_RATE_LIMIT_PER_MINUTE"
    | "ANTHROPIC_API_KEY"
    | "AI_MODEL"
    | "AI_DAILY_TOKENS_PER_USER"
    | "AI_DAILY_REQUESTS_PER_USER"
    | "AI_DAILY_TOKENS_TOTAL"
  > &
    AuthConfig;
  db: Db;
  /** The pool `db` uses; the realtime listener holds one connection from it for LISTEN. */
  pool: Pool;
  auth: Auth;
  /** Defaults to the session cookie. Tests may substitute their own way of naming the caller. */
  resolveActor?: ActorResolver;
  /**
   * The AI provider. Defaults to Anthropic when ANTHROPIC_API_KEY is set, else none (AI off).
   * Tests pass a fake.
   */
  ai?: AiProvider | null;
  realtime?: {
    /** How often open board connections are pinged and re-checked. Default 30 s. */
    revalidateIntervalMs?: number;
    /** How often this instance refreshes its presence rows. Default 20 s (stale after 60 s). */
    presenceHeartbeatMs?: number;
  };
}

declare module "fastify" {
  interface FastifyInstance {
    /** This instance's live board connections and the change listener feeding them. */
    realtime: { hub: BoardHub; listener: ChangeListener; presence: PresenceTracker };
  }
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
export async function buildApp({ config, db, pool, auth, resolveActor, realtime, ai }: AppOptions) {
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
    // Which X-Forwarded-For hops to believe when working out request.ip (see config.ts).
    trustProxy: trustProxyOption(config.TRUST_PROXY),
  }).withTypeProvider<ZodTypeProvider>();

  // Request validation and response serialisation both use the Zod schemas from packages/shared.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);

  // Echo the request ID so a user-reported error can be matched to its log lines.
  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  /*
   * Standard security headers (nosniff, frame-ancestors via X-Frame-Options, HSTS, no referrer
   * leakage, ...). The API serves JSON, so a Content-Security-Policy would only matter for the
   * docs page, whose bundled script it would block; the web app's CSP is set by nginx.
   */
  await app.register(helmet, { contentSecurityPolicy: false });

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
        { name: "Comments" },
        { name: "Activity" },
        { name: "AI" },
        { name: "Tokens" },
        { name: "Health" },
      ],
    },
    transform: documentNoContent,
    transformObject: jsonSchemaTransformObject,
  });
  await app.register(scalar, { routePrefix: "/api/docs" });

  // Real-time board updates (see realtime/ and http/routes/live.ts). Clients never send
  // anything large, so incoming messages are capped at 4 KiB.
  await app.register(websocket, { options: { maxPayload: 4096 } });
  const hub = new BoardHub();
  const presence = new PresenceTracker(db, app.log, realtime?.presenceHeartbeatMs ?? 20_000);
  const listener = new ChangeListener(pool, db, hub, presence, app.log);
  app.decorate("realtime", { hub, listener, presence });
  app.addHook("onReady", async () => {
    await listener.start();
    presence.start();
  });
  // Sockets are closed first (preClose); then this instance's presence rows go, and the
  // listener stops once their NOTIFYs have been handled.
  app.addHook("onClose", async () => {
    await presence.stop();
    await listener.stop();
  });

  await app.register(healthRoutes, { db });
  await app.register(authRoutes, { auth, trustedOrigins: trustedOrigins(config) });

  const services = createServices(db, {
    appOrigin: config.APP_ORIGIN,
    ai:
      ai !== undefined
        ? ai
        : config.ANTHROPIC_API_KEY
          ? new AnthropicProvider(config.ANTHROPIC_API_KEY, { model: config.AI_MODEL })
          : null,
    aiLimits: {
      tokensPerUser: config.AI_DAILY_TOKENS_PER_USER,
      requestsPerUser: config.AI_DAILY_REQUESTS_PER_USER,
      tokensTotal: config.AI_DAILY_TOKENS_TOTAL,
    },
  });
  await app.register(
    async (api) => {
      // Order matters: shed floods first, then reject cross-site writes, and only then do the
      // session lookup (a database query) for what is left.
      if (config.RATE_LIMIT_ENABLED)
        await registerApiRateLimit(api, config.API_RATE_LIMIT_PER_MINUTE);
      rejectCrossSiteRequests(api, trustedOrigins(config));
      requireActor(api, resolveActor ?? sessionResolver(auth));
      await api.register(meRoutes, { services });
      await api.register(workspaceRoutes, { services });
      await api.register(boardRoutes, { services });
      await api.register(taskRoutes, { services });
      await api.register(commentRoutes, { services });
      await api.register(activityRoutes, { services });
      await api.register(aiRoutes, { services });
      await api.register(tokenRoutes, { services });
      await api.register(liveRoutes, {
        services,
        hub,
        presence,
        resolveActor: resolveActor ?? sessionResolver(auth),
        trustedOrigins: trustedOrigins(config),
        revalidateIntervalMs: realtime?.revalidateIntervalMs ?? 30_000,
      });
    },
    { prefix: "/api/v1" },
  );

  // The MCP server (personal access tokens, no cookies): its own scope, with the same per-IP
  // request limit as the API.
  await app.register(
    async (mcp) => {
      if (config.RATE_LIMIT_ENABLED) {
        await registerApiRateLimit(mcp, config.API_RATE_LIMIT_PER_MINUTE);
      }
      await mcp.register(mcpRoutes, { services, trustedOrigins: trustedOrigins(config) });
    },
    { prefix: "/api/mcp" },
  );

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;

/** A hop count means "trust the nearest n proxies", which Fastify's types only take as a function. */
function trustProxyOption(value: Config["TRUST_PROXY"]) {
  return typeof value === "number" ? (_address: string, hop: number) => hop < value : value;
}

/*
 * A per-IP ceiling on the JSON API: a guard against floods and runaway clients, not against
 * password guessing (the auth endpoints have their own, stricter limits). Counts are kept in
 * memory, so each API instance counts separately; with N instances behind a load balancer the
 * effective limit is up to N times this. Fine for a flood guard; a shared store (Redis) would be
 * the next step if it needed to be exact.
 */
async function registerApiRateLimit(api: FastifyInstance, perMinute: number) {
  await api.register(rateLimit, {
    global: false, // installed below as the scope's first hook, so it runs before auth
    max: perMinute,
    timeWindow: 60_000,
    // Keyed by request.ip, which respects TRUST_PROXY.
    errorResponseBuilder: (_request, context) =>
      new AppError(429, "RATE_LIMITED", `Too many requests. Try again in ${context.after}.`),
  });
  api.addHook("onRequest", api.rateLimit());
}
