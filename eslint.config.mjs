import js from "@eslint/js";
import globals from "globals";
import hooks from "eslint-plugin-react-hooks";

export default [
  { ignores: ["dist/**", "release/**", "node_modules/**", "artifacts/**"] },
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      // An unused caught error or a leading underscore marks a deliberate omission.
      "no-unused-vars": [
        "error",
        {
          caughtErrors: "none",
          argsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      // Best-effort steps, such as writing to storage that may be unavailable.
      "no-empty": ["error", { allowEmptyCatch: true }],
      // Input validation deliberately matches control characters.
      "no-control-regex": "off",
    },
  },
  {
    files: ["server/**/*.js"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  },
  {
    // The desktop app's Electron main process and its server process.
    files: ["desktop/**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  },
  {
    // Shared by the browser bundle and the server.
    files: ["shared/**/*.mjs"],
    languageOptions: { globals: globals["shared-node-browser"] },
  },
  {
    files: ["scripts/**/*.mjs", "*.config.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    // Browser tests run in Node and pass functions to the page.
    files: [
      "tests/**/*.mjs",
      "scripts/capture-screenshots.mjs",
      "scripts/benchmark-*.mjs",
      "scripts/smoke-desktop-app.mjs",
    ],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["src/**/*.{js,jsx,mjs}"],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "react-hooks": hooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["src/offline/serviceWorker.js"],
    languageOptions: { globals: globals.serviceworker },
  },
];
