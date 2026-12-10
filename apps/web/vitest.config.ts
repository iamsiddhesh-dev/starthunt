import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The same `@/` alias tsconfig.json declares.
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // The first test of a file may import the model SDKs, which took over the
    // 5 s default while lint, typecheck and build ran alongside.
    testTimeout: 30_000,
  },
});
