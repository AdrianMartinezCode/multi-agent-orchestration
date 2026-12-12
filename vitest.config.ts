import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["test/**/*.test.ts", "web/test/**/*.test.{ts,tsx}"],
    setupFiles: ["web/test/setup.ts", "test/setup-features.ts"],
    // Role queries over the whole page are slow on a busy machine.
    testTimeout: 15_000,
  },
});
