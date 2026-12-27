import { defineConfig } from "vite";

// Keep Excel and the PDF writer out of the 3D workbench's initial download.
export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    emptyOutDir: false,
    lib: {
      entry: "src/production-output.ts",
      formats: ["es"],
      fileName: () => "production-forms.js",
    },
    license: { fileName: "PRODUCTION-FORMS-LICENSES.md" },
  },
});
