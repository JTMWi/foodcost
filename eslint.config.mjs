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
    files: [
      "apps/web/**",
      "apps/admin/**",
      "apps/screen/**",
      "apps/inventory/**",
      "apps/rentout/**",
      "apps/shifts/**",
      "apps/preview/**",
      "packages/ui/**",
    ],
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
    // Words on a screen come from the catalogues (locales/<language>/*.json) through t(), so they can be translated.
    files: [
      "apps/web/src/**",
      "apps/admin/src/**",
      "apps/screen/src/**",
      "apps/inventory/src/**",
      "apps/shifts/src/**",
      "packages/ui/src/**",
    ],
    ignores: ["packages/ui/src/tokens.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "JSXText[value=/\\p{L}{2}/u]", message: 'Text on a screen goes into the catalogue: {t("screen.key")}.' },
        {
          selector:
            "JSXAttribute[name.name=/^(label|title|placeholder|hint|sub|kicker|alt|aria-label|caption|allLabel)$/] > Literal[value=/\\p{L}{2}/u]",
          message: 'Text on a screen goes into the catalogue: label={t("screen.key")}.',
        },
        {
          // Asked for while the file loads, the text would stay English whatever language is chosen afterwards.
          selector:
            "Program > :not(FunctionDeclaration, ExportNamedDeclaration, ExportDefaultDeclaration) CallExpression[callee.name='t']:not(:function CallExpression)",
          message: "Ask for text when the screen is drawn: make this a function that calls t().",
        },
        {
          selector:
            "Program > :matches(ExportNamedDeclaration, ExportDefaultDeclaration) > VariableDeclaration CallExpression[callee.name='t']:not(:function CallExpression)",
          message: "Ask for text when the screen is drawn: make this a function that calls t().",
        },
      ],
    },
  },
  {
    // The server's entry point and scripts print to the console on purpose.
    files: ["apps/server/src/main.ts", "**/scripts/**", "e2e/**", "**/*.config.*"],
    rules: { "no-console": "off" },
  },
);
