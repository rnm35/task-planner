// @ts-check
import js from "@eslint/js";
import pluginQuery from "@tanstack/eslint-plugin-query";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/coverage/**",
      "**/node_modules/**",
      "apps/api/src/db/migrations/**",
      // Playwright's output (reports, traces) and the end-to-end tests' email outbox.
      "**/test-results/**",
      "**/playwright-report/**",
      "**/.e2e/**",
      "**/.lighthouse/**",
    ],
  },
  js.configs.recommended,
  // Type-aware rules catch async mistakes (floating promises, misused promises) that matter in
  // request handlers and React event handlers.
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Config files that aren't part of any package's main tsconfig.
          allowDefaultProject: ["*.js", "apps/*/*.js", "apps/*/*.mjs"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // Fastify plugins and actor resolvers are async by interface even when they don't await.
      "@typescript-eslint/require-await": "off",
      // Logging goes through pino (API); the original logged every request body with console.log.
      "no-console": ["error", { allow: ["info", "warn", "error"] }],
    },
  },
  {
    files: ["apps/api/**/*.{ts,mjs}", "apps/web/scripts/**/*.mjs", "packages/**/*.ts", "*.js"],
    languageOptions: { globals: globals.node },
  },
  {
    // The web app's build config and its Playwright tests run in Node, type-checked by their
    // own tsconfig (Node types, plus DOM for code the tests run inside the page).
    files: [
      "apps/web/vite.config.ts",
      "apps/web/tailwind.config.ts",
      "apps/web/playwright.config.ts",
      "apps/web/e2e/**/*.ts",
    ],
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: false, project: "apps/web/tsconfig.node.json" },
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "no-console": "error",
    },
  },
  ...pluginQuery.configs["flat/recommended"],
  {
    // Tests poke at loosely typed JSON responses; requiring full typing there adds noise only.
    files: ["**/*.test.ts", "apps/api/test/**/*.ts", "apps/web/e2e/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "no-console": "off",
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // k6 scripts run in k6's own JavaScript runtime (not Node or a browser), which provides
    // __ENV and __VU and timers.
    files: ["load/**/*.js"],
    languageOptions: {
      globals: { __ENV: "readonly", __VU: "readonly", setTimeout: "readonly" },
    },
  },
  prettier,
);
