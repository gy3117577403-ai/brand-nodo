import react from "@vitejs/plugin-react";
import { translateDropzone } from "./arc-dropzone-zh.ts";
import { defineConfig } from "vite";
import { translateSelection } from "./arc-selection-zh.ts";

export default defineConfig({
  plugins: [translateDropzone(), translateSelection(), react(), {
    name: "three-glsl-whitespace",
    transform(code, id) {
      // Vite emits embedded GLSL as multiline templates in the checked-in workbench bundles.
      if (id.endsWith("/three/build/three.module.js")) {
        return code.replace(/(?:[ \t]|\\t)+(?=\\n)/g, "").replace(/\\n +(?=\\t)/g, "\\n");
      }
    }
  }],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production")
  },
  build: {
    target: "es2022",
    emptyOutDir: false,
    lib: {
      entry: "src/project-scope.tsx",
      name: "WorkbenchArcScope",
      formats: ["iife"],
      fileName: () => "project-scope.js",
      cssFileName: "project-scope"
    },
    license: { fileName: "BUNDLED-LICENSES.md" }
  }
});
