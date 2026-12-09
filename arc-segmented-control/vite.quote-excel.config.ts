import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    emptyOutDir: false,
    lib: {
      entry: "src/quote-excel.ts",
      formats: ["es"],
      fileName: () => "quote-excel.js",
    },
    license: { fileName: "QUOTE-EXCEL-LICENSES.md" },
  },
});
