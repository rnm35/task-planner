import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/*
 * Browser end-to-end tests (`pnpm test:e2e` from the repo root). Playwright starts its own
 * stack on separate ports, so a running dev setup is left alone:
 * - the real API on a throwaway embedded Postgres (apps/api/scripts/e2e-server.ts), writing
 *   emails to a file the tests read confirmation links from;
 * - the Vite dev server, proxying /api (and WebSocket upgrades) to that API.
 * Every test signs up its own users, so tests don't share state and can run in parallel.
 */
const API_PORT = 3100;
const WEB_PORT = 5174;
const origin = `http://localhost:${WEB_PORT}`;
/** Where the tests load the app from; also the Origin header API calls from tests must send. */
export const ORIGIN = origin;
// A fixed path (not random): the config is loaded by every worker, and all must agree.
export const OUTBOX = path.resolve(import.meta.dirname, ".e2e", "outbox.jsonl");
process.env.E2E_OUTBOX = OUTBOX;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 2,
  // Retries would hide flakiness; a failure should be looked at.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: origin,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @taskplanner/api exec tsx scripts/e2e-server.ts",
      url: `http://127.0.0.1:${API_PORT}/healthz`,
      env: {
        E2E_OUTBOX: OUTBOX,
        E2E_API_PORT: String(API_PORT),
        E2E_APP_ORIGIN: origin,
      },
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "pipe",
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
      url: origin,
      env: { API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
