import { existsSync } from "node:fs";
import { z } from "zod";

/**
 * All configuration comes from environment variables (12-factor), validated once at startup so a
 * missing or malformed value fails fast with a clear message instead of at first use.
 * See .env.example at the repo root for documentation of each variable.
 */
const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Comma-separated list of browser origins allowed to call the API cross-origin. */
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /**
   * Key for signing session cookies (HMAC) and encrypting auth state. Rotating it signs everyone
   * out. Generate with `openssl rand -base64 32`.
   */
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  /**
   * The origin users load the web app from, e.g. https://tasks.example.com. The API is served
   * under the same origin (/api is proxied), so this is also the auth base URL, and the origin
   * that state-changing requests must come from (CSRF check).
   */
  APP_ORIGIN: z.url().default("http://localhost:5173"),
  /** How emails (verification, password reset) are sent: printed locally, or via Resend. */
  EMAIL_TRANSPORT: z.enum(["console", "resend"]).default("console"),
  /**
   * Lets a deployed app print emails instead of sending them. Only for a demo deployment that has
   * no email domain yet: sign-up can't be confirmed (the link is only in the logs), so visitors
   * come in through the demo account. Off by default so a real deployment can't drift into it.
   */
  ALLOW_CONSOLE_EMAIL: z.stringbool().default(false),
  /** Sender address, e.g. "Task Planner <no-reply@tasks.example.com>" (a domain verified in Resend). */
  EMAIL_FROM: z.string().min(3).default("Task Planner <no-reply@localhost>"),
  /**
   * Request limits (sign-in, sign-up, resets, MFA codes, the API). On by default; tests turn
   * them off except in the tests that check them.
   */
  RATE_LIMIT_ENABLED: z.stringbool().default(true),
  /** Requests per minute per client IP for the /api/v1 routes. */
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /**
   * Which proxies may tell us the client's IP (X-Forwarded-For). "false" (default): none, use
   * the connection's address. "true": trust any (only behind a proxy that overwrites the header).
   * A number: trust that many hops. Otherwise a comma-separated list of IPs/CIDRs.
   */
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((value): boolean | number | string[] => {
      if (value === "false" || value === "") return false;
      if (value === "true") return true;
      if (/^\d+$/.test(value)) return Number(value);
      return value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
    }),
  // An empty value (e.g. `RESEND_API_KEY=` in a compose file) counts as unset.
  RESEND_API_KEY: z
    .string()
    .optional()
    .transform((value) => value || undefined),
  /** Turns on the AI features (Anthropic). Without it they are off and hidden in the web app. */
  ANTHROPIC_API_KEY: z
    .string()
    .optional()
    .transform((value) => value || undefined),
  /** The Claude model used for AI features. */
  AI_MODEL: z.string().min(1).default("claude-opus-5-5"),
  /** Daily AI limits (UTC days): tokens and requests per user, and tokens for the whole server. */
  AI_DAILY_TOKENS_PER_USER: z.coerce.number().int().positive().default(100_000),
  AI_DAILY_REQUESTS_PER_USER: z.coerce.number().int().positive().default(100),
  AI_DAILY_TOKENS_TOTAL: z.coerce.number().int().positive().default(2_000_000),
});

/** Cross-field rules that a per-field schema can't express. */
const configSchemaWithRules = configSchema.superRefine((config, ctx) => {
  // A real deployment must actually deliver email (sign-up can't complete otherwise). Running the
  // production build locally (docker compose, APP_ORIGIN on localhost) may still print them.
  const local = ["localhost", "127.0.0.1"].includes(new URL(config.APP_ORIGIN).hostname);
  const consoleRefused =
    config.NODE_ENV === "production" &&
    config.EMAIL_TRANSPORT === "console" &&
    !local &&
    !config.ALLOW_CONSOLE_EMAIL;
  if (consoleRefused) {
    ctx.addIssue({
      code: "custom",
      path: ["EMAIL_TRANSPORT"],
      message:
        "the console transport only prints emails; use resend for a deployed app (or set ALLOW_CONSOLE_EMAIL=true for a demo)",
    });
  }
  if (config.EMAIL_TRANSPORT === "resend" && !config.RESEND_API_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["RESEND_API_KEY"],
      message: "required when EMAIL_TRANSPORT=resend",
    });
  }
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchemaWithRules.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/**
 * Loads the repo-root .env for local development. Scripts run from apps/api, so look there and
 * two levels up. Variables already set in the real environment win. No-op in containers.
 */
export function loadDotEnv(): void {
  for (const path of [".env", "../../.env"]) {
    if (existsSync(path)) {
      process.loadEnvFile(path);
      return;
    }
  }
}
