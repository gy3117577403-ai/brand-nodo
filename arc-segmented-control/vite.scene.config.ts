import {defineConfig} from "vite";

// A headless copy of the same layout functions used by the browser. No network,
// current catalog rules or browser camera state are used when rebuilding a revision.
export default defineConfig({
  define: {"process.env.NODE_ENV": JSON.stringify("production")},
  build: {
    copyPublicDir:false, target:"node20", emptyOutDir:false, outDir:"../server",
    lib:{entry:"ae-scene.mjs",formats:["cjs"],fileName:()=>"ae-scene.cjs"},
    rollupOptions:{external:["node:fs"]},
    license:{fileName:"AE-SCENE-LICENSES.md"}
  }
});
