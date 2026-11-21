import { defineConfig } from "vitest/config";

// Runs the same suite with `express` resolved to Express 5 (installed as the `express5` alias).
export default defineConfig({
  resolve: { alias: { express: "express5" } },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 15_000,
    server: { deps: { inline: [/src\//] } },
  },
});
