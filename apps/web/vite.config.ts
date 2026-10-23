import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// In development the browser talks only to Vite; /api is proxied to the API server, so the app
// is same-origin and needs no CORS. In production nginx does the same (see Dockerfile), or
// VITE_API_URL points at a separate API origin that lists this site in CORS_ORIGINS.
const apiTarget = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000";

export default defineConfig({
  plugins: [react()],
  // One .env at the repo root; only VITE_* variables are exposed to browser code.
  envDir: "../..",
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  server: {
    port: 5173,
    // ws: true also proxies WebSocket upgrades (live board updates).
    proxy: { "/api": { target: apiTarget, ws: true } },
  },
  test: {
    environment: "node",
    // Unit tests only; the browser tests in e2e/ run under Playwright.
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
