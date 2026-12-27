import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "dist-standalone/**",
      "dist-pages/**",
      "coverage/**",
      "work/**",
      "data/**",
      "gold-brooks-replay.html",
    ],
  },
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.ts", "tests-dom/**/*.{ts,tsx}", "scripts/*.mjs", "*.config.ts", "eslint.config.js"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    linterOptions: {
      reportUnusedDisableDirectives: "warn",
    },
    rules: {
      "no-undef": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["tests/**/*.ts", "tests-dom/**/*.ts", "tests-dom/**/*.tsx"],
    rules: {
      "no-loss-of-precision": "off",
    },
  },
);
