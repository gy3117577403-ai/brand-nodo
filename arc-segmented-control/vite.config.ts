import react from "@vitejs/plugin-react";
import { translateDropzone } from "./arc-dropzone-zh.ts";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [translateDropzone(), react()],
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
