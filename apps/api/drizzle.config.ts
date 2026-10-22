import { defineConfig } from "drizzle-kit";

// Only `drizzle-kit generate` is used (it diffs schema.ts against the migration history and
// needs no database). Migrations are applied by src/db/migrate.ts so the same code runs locally,
// in tests and on deploy.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
});
