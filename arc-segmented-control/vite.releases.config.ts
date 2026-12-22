import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), {
    name: "normalize-scrollbar-css",
    enforce: "post",
    generateBundle(_, bundle) {
      // Minification expands escaped newlines in the scrollbar CSS template.
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk") chunk.code = chunk.code.replace(/^[ \t]+$/gm, "");
      }
    }
  }],
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    target: "es2022",
    emptyOutDir: false,
    lib: {
      entry: "src/release-center.tsx", name: "NodoReleases", formats: ["iife"],
      fileName: () => "release-center.js", cssFileName: "release-center",
    },
    license: { fileName: "RELEASE-LICENSES.md" }
  }
});
