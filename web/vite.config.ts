import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The page is built into dist/web and served by the agents server (ADR 0041).
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL("../dist/web", import.meta.url)),
    emptyOutDir: true,
    // No inline modulepreload polyfill: the CSP allows only same-origin scripts.
    modulePreload: { polyfill: false },
  },
});
