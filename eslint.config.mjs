// One lint setup for the whole workspace. Formatting is Prettier's job (`pnpm format`), not ESLint's.
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/.turbo/**", "test-results/**", "playwright-report/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      // File readers match control characters and odd spaces on purpose.
      "no-control-regex": "off",
      "no-irregular-whitespace": ["error", { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true }],
    },
  },
  {
    // Migrations run against a database whose tables they are still creating: Kysely<any> is the documented type.
    files: ["packages/db/src/migrations/**"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    files: ["apps/web/**", "apps/inventory/**", "apps/preview/**", "packages/ui/**"],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Missing on plain http (a kitchen's own network): newId() from @foodcost/ui works everywhere.
      "no-restricted-properties": ["error", { object: "crypto", property: "randomUUID", message: "Use newId() from @foodcost/ui." }],
    },
  },
  {
    // The server's entry point and scripts print to the console on purpose.
    files: ["apps/server/src/main.ts", "**/scripts/**", "e2e/**", "**/*.config.*"],
    rules: { "no-console": "off" },
  },
);
