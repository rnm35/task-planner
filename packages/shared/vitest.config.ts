import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      // V8's built-in coverage: no instrumentation step, so tests run the same code as without it.
      provider: "v8",
      // Every source file counts, including ones no test imports (they show as 0%).
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text-summary", "html", "json-summary"],
      // Floors just under the measured figures, so a change that drops coverage fails the run.
      thresholds: { lines: 98, statements: 98, functions: 98, branches: 95 },
    },
  },
});
