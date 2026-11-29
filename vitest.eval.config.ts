import path from "node:path";
import { defineConfig } from "vitest/config";

/** `pnpm eval:invest`: model evals, run on demand only (never in `pnpm test`). */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "server-only": path.resolve(__dirname, "./src/test/server-only-shim.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["evals/**/*.eval.ts"],
    // The report is console output; the verbose reporter shows it even when every case passes.
    silent: false,
    reporters: ["verbose"],
    testTimeout: 300_000,
    hookTimeout: 60_000,
  },
});
