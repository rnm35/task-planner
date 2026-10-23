// Production build: bundles each entry point into dist/ with esbuild.
// npm dependencies stay external (installed in the image); the workspace package
// @taskplanner/shared is TypeScript source, so it is bundled in.
import { cp, readFile, rm } from "node:fs/promises";
import { build } from "esbuild";

const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
const external = Object.keys(pkg.dependencies ?? {});

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: {
    server: "src/server.ts",
    migrate: "src/db/migrate.ts",
    seed: "src/db/seed.ts",
    cleanup: "src/db/cleanup.ts",
  },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external,
  logLevel: "info",
});
// migrate.js looks for ./migrations next to itself.
await cp("src/db/migrations", "dist/migrations", { recursive: true });
