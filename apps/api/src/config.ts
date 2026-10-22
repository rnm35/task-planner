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
  /** Single-user mode: every request acts as this (seeded) user until authentication is added. */
  SINGLE_USER_EMAIL: z.email().default("demo@taskplanner.local"),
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
