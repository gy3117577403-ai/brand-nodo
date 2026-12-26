import { defineConfig } from "vite";
import workbench from "./vite.config.ts";

export default defineConfig({
  ...workbench,
  plugins: [...(workbench.plugins ?? []), {
    name: "normalize-scrollbar-css",
    enforce: "post",
    generateBundle(_, bundle) {
      // As in the release center, strip whitespace-only lines in embedded scrollbar CSS.
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk") chunk.code = chunk.code.replace(/^[ \t]+$/gm, "");
      }
    },
  }],
  publicDir: false,
  build: {
    ...workbench.build,
    lib: {
      entry: "src/costing-scope.ts", name: "WorkbenchArcScope", formats: ["iife"],
      fileName: () => "costing-inbox.js", cssFileName: "costing-inbox",
    },
    license: { fileName: "COSTING-LICENSES.md" },
  },
});
