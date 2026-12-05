import path from "node:path";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// In development the browser talks only to Vite; /api is proxied to the API server, so the app
// is same-origin and needs no CORS. In production nginx does the same (see Dockerfile), or
// VITE_API_URL points at a separate API origin that lists this site in CORS_ORIGINS.
const apiTarget = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000";

/**
 * Fails `vite build` unless it is a production build. Vite turns NODE_ENV=development (from the
 * shell or a .env file, and the API shares the root .env) into a development build without a
 * warning: React's development code, about three times the size and slower, would then ship.
 */
const requireProductionBuild: Plugin = {
  name: "require-production-build",
  apply: "build",
  configResolved(config) {
    if (!config.isProduction) {
      throw new Error(
        `vite build would make a development build (NODE_ENV=${process.env.NODE_ENV}). ` +
          "Remove NODE_ENV from the root .env and the shell, or set it to production.",
      );
    }
  },
};

export default defineConfig({
  plugins: [react(), requireProductionBuild],
  // One .env at the repo root; only VITE_* variables are exposed to browser code.
  envDir: "../..",
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  // The manifest lists each chunk and what it imports; scripts/check-bundle-size.mjs reads it.
  build: { manifest: true },
  server: {
    port: 5173,
    // ws: true also proxies WebSocket upgrades (live board updates).
    proxy: { "/api": { target: apiTarget, ws: true } },
  },
  test: {
    environment: "node",
    // Unit tests only; the browser tests in e2e/ run under Playwright.
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      // Components and pages count too, although only the Playwright tests exercise them (and
      // Vitest can't see that): the figure is for unit tests alone and says so.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/vite-env.d.ts"],
      reporter: ["text-summary", "html", "json-summary"],
      // Floors just under the measured figures, so a change that drops coverage fails the run.
      thresholds: { lines: 10, statements: 12, functions: 11, branches: 11 },
    },
  },
});
