import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The same `@/` alias tsconfig.json declares.
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Threads start faster than processes: 81 s against about 100 on a laptop.
    pool: "threads",
    // The first test of a file imports the model SDKs and starts a Postgres of
    // its own. Beside lint, typecheck and a build that once took over 30 s.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
