import parser from "@typescript-eslint/parser";
import ts from "@typescript-eslint/eslint-plugin";

// TypeScript checks names and types. Keep these checks fast and focused on
// runtime errors, including the older Lit components and browser test code.
export default [
  {
    files: ["src/**/*.ts", "scripts/**/*.ts", "test/**/*.ts", "vendor/deepmerge/**/*.ts"],
    ignores: ["**/*.d.ts"],
    languageOptions: {
      parser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module", experimentalDecorators: true },
    },
    plugins: { "@typescript-eslint": ts },
    rules: {
      "no-async-promise-executor": "error",
      "no-cond-assign": "error",
      "no-constant-binary-expression": "error",
      "no-debugger": "error",
      "no-dupe-else-if": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-eval": "error",
      "no-fallthrough": "error",
      "no-invalid-regexp": "error",
      "no-new-func": "error",
      "no-self-assign": "error",
      "no-unreachable": "error",
      "no-unsafe-finally": "error",
      "no-unsafe-optional-chaining": "error",
      "no-unused-labels": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
      "@typescript-eslint/no-duplicate-enum-values": "error",
      "@typescript-eslint/no-misused-new": "error",
    },
  },
];
