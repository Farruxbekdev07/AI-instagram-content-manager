import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // tsconfig keeps JSX for Next.js; component tests need it compiled.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      // Next.js uses this marker to prevent server modules entering client
      // bundles. In Vitest's Node environment it should be a harmless stub.
      "server-only": path.resolve(root, "tests/mocks/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}", "src/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // Integration files share one database and some assert installation-wide totals
    // (the spending limit), so files run one at a time.
    fileParallelism: false,
  },
});
