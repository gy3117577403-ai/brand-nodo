// Generate the three default previews for server-side model comparison.
// Input and output stay in the operator's private model store, outside Git.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";

const [catalog, workspace, out] = process.argv.slice(2);
if (!catalog || !workspace || !out) {
  throw new Error("node build-price-trials.mjs <catalog> <workspace.models> <new output folder>");
}
const imports = registerHooks({ resolve(name, ctx, next) {
  const local = ctx.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name);
  return next(local ? name + ".ts" : name, ctx);
}});
const { trialPartPreview } = await import("../arc-segmented-control/src/trial-part-preview.ts");
imports.deregister();

const inputs = [
  [catalog, "jn-att-002-v1", "plate", "JN-ATT-002", "19"],
  [workspace, "ae-dwg-post-03-v1", "post03", "AE04.600.800.03", "106355407"],
  [workspace, "ae-dwg-post-0301-v1", "post0301", "AE04.600.800.03.01", "264447082"],
];
const files = inputs.map(([folder, asset, previewKind, code, suffix]) => {
  const original = JSON.parse(readFileSync(join(folder, "meshes", asset + ".json"), "utf8"));
  const result = trialPartPreview(original, {
    kind:"accessory", id:"accessory-model-" + suffix, version:1, code, modelCode:code, previewKind
  });
  if (result === original || !result.parts.every(p => p.vertices?.length && p.triangles?.length)) {
    throw new Error("Wrong or incomplete drawing " + code);
  }
  // No vendor key: this is a derived comparison mesh, not a factory STEP.
  const parts = result.parts.map(({id, vertices, triangles}) => ({id, vertices, triangles}));
  return ["ae-price-trial-" + previewKind + "-v1.json", JSON.stringify({model:code, dimensions:result.dimensions, parts})];
});
mkdirSync(resolve(out));
for (const [name, bytes] of files) writeFileSync(join(out, name), bytes, {flag:"wx"});
