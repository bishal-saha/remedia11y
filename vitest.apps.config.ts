import { defineConfig } from "vitest/config";

/** Tests against the fixture apps' real dev servers (Next 16, Vite 8). Needs fixtures installed. */
export default defineConfig({
  test: {
    include: ["test/apps/**/*.test.ts"],
    testTimeout: 240_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
