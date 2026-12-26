import { defineConfig } from "vite";
import workspace from "./vite.config.ts";

// The sales shell has its own quote picker. Its library uses the technical
// catalogue entry directly, before any sales-only sources are overlaid.
export default defineConfig({
  ...workspace,
  publicDir: false,
  build: {
    ...workspace.build,
    lib: {
      entry: "src/price-workspace.ts",
      name: "NodoKnowledge",
      formats: ["iife"],
      fileName: () => "knowledge.js",
      cssFileName: "knowledge",
    },
    license: { fileName: "KNOWLEDGE-LICENSES.md" },
  },
});
