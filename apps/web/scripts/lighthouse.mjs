// Lighthouse against the production build, signed out and signed in, with score floors.
//
//   pnpm --filter @taskplanner/web build && pnpm --filter @taskplanner/web lighthouse
//
// It starts the same throwaway API the end-to-end tests use (embedded PostgreSQL, port 3100) and
// serves dist/ with `vite preview` on port 5174 (the origin that API trusts), proxying /api to it.
// Lighthouse drives Playwright's Chromium over the DevTools protocol. Pages: the sign-in page
// signed out, then, after starting a demo through the page, the home page and a board.
//
// Settings are Lighthouse's defaults: a mid-range phone on a throttled 4G connection, simulated.
// Each page is measured RUNS times and the run with the median performance score is reported, as
// Lighthouse recommends (single runs vary). Reports are written to .lighthouse/ for inspection.
//
// Not measured here: nginx's production headers (CSP, caching, compression). `vite preview`
// serves files uncompressed, so transfer sizes are larger than behind nginx.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";

const API_PORT = 3100;
const WEB_PORT = 5174;
const DEBUG_PORT = 9333;
const ORIGIN = `http://localhost:${WEB_PORT}`;
const RUNS = 3;
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];

/** Lowest acceptable scores (0–100). A drop below fails the run. */
// Performance is set below the measured 97–100 because single runs on a busy machine vary.
const FLOORS = { performance: 90, accessibility: 100, "best-practices": 100, seo: 100 };

const webDir = path.resolve(import.meta.dirname, "..");
const reportDir = path.join(webDir, ".lighthouse");
const children = [];

function start(command, env) {
  const child = spawn(command, {
    cwd: webDir,
    shell: true,
    stdio: "ignore",
    env: { ...process.env, ...env },
    // Elsewhere than Windows: its own process group, so stopAll can signal the shell and
    // everything it started at once.
    detached: process.platform !== "win32",
  });
  children.push(child);
  return child;
}

function stopAll() {
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // The servers run under a shell; stop the whole tree, or embedded PostgreSQL and vite would
    // outlive it (and keep this script, or a CI job, from finishing).
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      // A negative pid signals the process group. SIGTERM lets the e2e API stop PostgreSQL.
      process.kill(-child.pid, "SIGTERM");
    }
  }
}

async function waitFor(url, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function audit(name, url, signedIn) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const result = await lighthouse(url, {
      port: DEBUG_PORT,
      output: "json",
      logLevel: "error",
      onlyCategories: CATEGORIES,
      // Lighthouse clears cookies before a run by default, which would sign the demo out.
      disableStorageReset: signedIn,
    });
    if (!result) throw new Error(`Lighthouse returned nothing for ${url}`);
    runs.push(result);
  }
  runs.sort((a, b) => a.lhr.categories.performance.score - b.lhr.categories.performance.score);
  const median = runs[Math.floor(runs.length / 2)];
  writeFileSync(path.join(reportDir, `${name}.json`), median.report);

  const { categories, audits } = median.lhr;
  const scores = Object.fromEntries(
    CATEGORIES.map((id) => [id, Math.round((categories[id].score ?? 0) * 100)]),
  );
  const ms = (id) => Math.round(audits[id].numericValue);
  return {
    name,
    scores,
    allPerformance: runs.map((run) => Math.round(run.lhr.categories.performance.score * 100)),
    fcp: ms("first-contentful-paint"),
    lcp: ms("largest-contentful-paint"),
    tbt: ms("total-blocking-time"),
    cls: audits["cumulative-layout-shift"].numericValue.toFixed(3),
    failing: Object.values(audits)
      .filter((a) => a.score !== null && a.score < 1 && a.scoreDisplayMode === "binary")
      .map((a) => a.id),
  };
}

let profile;
let context;
let failed = false;
try {
  mkdirSync(reportDir, { recursive: true });
  start("pnpm --filter @taskplanner/api exec tsx scripts/e2e-server.ts", {
    E2E_API_PORT: String(API_PORT),
    E2E_APP_ORIGIN: ORIGIN,
    E2E_OUTBOX: path.join(reportDir, "outbox.jsonl"),
  });
  start(`pnpm exec vite preview --port ${WEB_PORT} --strictPort`, {
    API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
  });
  await waitFor(`http://127.0.0.1:${API_PORT}/healthz`);
  await waitFor(ORIGIN);

  // A persistent context is the browser's default one, which the tabs Lighthouse opens share:
  // so the demo session started below is visible to its signed-in runs.
  profile = await mkdtemp(path.join(tmpdir(), "lighthouse-"));
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    args: [`--remote-debugging-port=${DEBUG_PORT}`],
  });

  const results = [await audit("sign-in", `${ORIGIN}/sign-in`, false)];

  const page = await context.newPage();
  await page.goto(`${ORIGIN}/sign-in`);
  await page.getByRole("button", { name: "Try the demo, no sign-up" }).click();
  const boardLink = page.getByRole("link", { name: "Web Development Board" });
  await boardLink.waitFor();
  const boardUrl = new URL((await boardLink.getAttribute("href")) ?? "", ORIGIN).href;
  await page.close();

  results.push(await audit("home", `${ORIGIN}/`, true));
  results.push(await audit("board", boardUrl, true));

  console.info(
    `Lighthouse ${RUNS} runs per page, median by performance (mobile, simulated throttling):`,
  );
  for (const r of results) {
    const parts = CATEGORIES.map((id) => {
      const low = r.scores[id] < FLOORS[id];
      failed ||= low;
      return `${id} ${r.scores[id]}${low ? ` (below ${FLOORS[id]})` : ""}`;
    });
    console.info(`  ${r.name.padEnd(8)} ${parts.join("  ")}`);
    console.info(
      `           performance runs ${r.allPerformance.join("/")}; FCP ${r.fcp} ms, LCP ${r.lcp} ms, TBT ${r.tbt} ms, CLS ${r.cls}`,
    );
    if (r.failing.length > 0) console.info(`           failing audits: ${r.failing.join(", ")}`);
  }
  console.info(`Floors: ${JSON.stringify(FLOORS)}. Reports: ${reportDir}`);
} finally {
  await context?.close();
  stopAll();
  if (profile) await rm(profile, { recursive: true, force: true });
}
if (failed) {
  console.error("A score is below its floor.");
  process.exit(1);
}
