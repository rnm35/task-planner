import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One report for both projects: most service and route code is only reached by the
    // integration tests, so a unit-only figure would understate what is tested.
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // Generated SQL migrations aren't TypeScript we wrote; tests aren't the code under test.
      exclude: ["src/**/*.test.ts", "src/db/migrations/**"],
      reporter: ["text-summary", "html", "json-summary"],
      // Floors just under the measured figures, so a change that drops coverage fails the run.
      thresholds: { lines: 90, statements: 88, functions: 90, branches: 82 },
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["test/**/*.test.ts"],
          globalSetup: ["test/global-setup.ts"],
          // Files share one database and truncate it between tests, so run them one at a time.
          fileParallelism: false,
          hookTimeout: 60_000,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
