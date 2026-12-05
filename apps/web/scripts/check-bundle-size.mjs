// Checks the production build against a size budget: for each page, the JavaScript and CSS a
// first visit to it downloads (the entry, the page's own chunk, and every chunk those import
// statically), gzipped. Run after `vite build`: `pnpm --filter @taskplanner/web size`.
//
// Why per page rather than per file: splitting can make every file small while a page still
// pulls in a lot; what a visitor waits for is the sum.
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const dist = path.resolve(import.meta.dirname, "..", "dist");
const manifest = JSON.parse(readFileSync(path.join(dist, ".vite", "manifest.json"), "utf8"));

/**
 * Budgets in kB, gzipped, set a little above the measured sizes so growth is a decision. The board
 * and home pages carry drag and drop, the task form and the date picker; other pages don't.
 */
const BUDGET_KB = { js: 220, css: 8 };
const PAGE_JS_BUDGET_KB = { Home: 260, Board: 280 };

const sizes = new Map();
function gzipKb(file) {
  if (!sizes.has(file)) {
    sizes.set(file, gzipSync(readFileSync(path.join(dist, file)), { level: 9 }).length / 1024);
  }
  return sizes.get(file);
}

/** Every chunk `key` loads before it can run: itself and its static imports, recursively. */
function closure(key, seen = new Set()) {
  if (seen.has(key)) return seen;
  seen.add(key);
  for (const imported of manifest[key].imports ?? []) closure(imported, seen);
  return seen;
}

const [entryKey] = Object.entries(manifest).find(([, chunk]) => chunk.isEntry);
const layoutKey = "src/layouts/DashboardLayout.tsx";
const pages = Object.keys(manifest).filter((key) => key.startsWith("src/pages/"));

const rows = pages.map((page) => {
  // Pages under "/" render inside the dashboard layout, so its chunks load with them.
  const signedIn = ["Home", "Board", "SecuritySettings", "AccessTokens", "WorkspaceSettings"].some(
    (name) => page.endsWith(`/${name}.tsx`),
  );
  const chunks = new Set([
    ...closure(entryKey),
    ...(signedIn ? closure(layoutKey) : []),
    ...closure(page),
  ]);
  let js = 0;
  let css = 0;
  for (const key of chunks) {
    js += gzipKb(manifest[key].file);
    for (const file of manifest[key].css ?? []) css += gzipKb(file);
  }
  return { page: path.basename(page, ".tsx"), js, css };
});

rows.sort((a, b) => b.js - a.js);
let failed = false;
console.info("First-load size per page (gzip level 9):");
for (const { page, js, css } of rows) {
  const jsBudget = PAGE_JS_BUDGET_KB[page] ?? BUDGET_KB.js;
  const over = js > jsBudget || css > BUDGET_KB.css;
  failed ||= over;
  console.info(
    `${over ? "OVER" : "  ok"}  ${page.padEnd(20)} JS ${js.toFixed(1).padStart(6)} kB   CSS ${css.toFixed(1).padStart(5)} kB`,
  );
}
console.info(
  `Budget per page: JS ${BUDGET_KB.js} kB (${Object.entries(PAGE_JS_BUDGET_KB)
    .map(([name, kb]) => `${name} ${kb} kB`)
    .join(", ")}), CSS ${BUDGET_KB.css} kB.`,
);
if (failed) {
  console.error("Over budget. Split the new code out, or raise the budget deliberately.");
  process.exit(1);
}
