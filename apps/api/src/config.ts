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
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(env);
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
