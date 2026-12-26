import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hook = registerHooks({ resolve(name, context, next) {
  return next(context.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name)
    ? name + ".ts" : name, context);
} });
const { innerPanelCover, catalogModelNote } = await import("../arc-segmented-control/src/inner-panel-preview.ts");
const { drawingPreview } = await import("../arc-segmented-control/src/roof-drawing-mesh.ts");
hook.deregister();

const code = "AE04.600.800.02";
const item = { kind: "accessory", code, modelCode: code, version: 1, imageUrl: "/thumbnail", meshUrl: "/mesh",
  modelNote: "图纸预览 · 冷轧板 · 原四处面板窗口，接地螺柱另配。" };

test("AE inner panel uses the uncut cover even for cover-only roles, without changing other versions", () => {
  const cover = innerPanelCover(item);
  assert.match(cover, /^data:image\/svg\+xml/);
  assert.equal(innerPanelCover({ ...item, meshUrl: null, modelStatus: "restricted" }), cover);
  assert.equal(innerPanelCover({ ...item, meshUrl: null, imageUrl: null }), undefined);
  assert.equal(catalogModelNote(item), "图纸预览 · 冷轧板 · 默认完整无孔，接地螺柱另配。");
  for (const patch of [{ kind: "auxiliary" }, { code: "JN-ATT-023" }, { modelCode: "other" },
    { version: 2 }, { customModel: true }]) {
    assert.equal(innerPanelCover({ ...item, ...patch }), undefined);
    assert.equal(catalogModelNote({ ...item, ...patch }), item.modelNote);
  }
});

test("AE inner panel preview has a continuous face and its four original returns, leaving source meshes intact", () => {
  const key = "c73083b864efe74c1700695536e7e35d20bc1a79d4ee2ce48a7c0d98e2f344c6";
  const source = { key, parts: Array.from({ length: 5 }, (_, i) => ({ id: "inner-" + (i + 1), volume: i + 1 })) };
  const original = structuredClone(source);
  const preview = drawingPreview(source);
  const face = preview.parts[0];
  assert.deepEqual(source, original);
  assert.deepEqual(preview.parts.slice(1), source.parts.slice(1));
  assert.equal(face.volume, 540 * 740 * 1.5);
  assert.equal(face.triangles.length, 12);
  for (const [axis, span] of [540, 740, 1.5].entries()) {
    assert.deepEqual(new Set(face.vertices.map(v => v[axis])), new Set([0, span]));
  }
  for (const other of [{ ...source, key: "other" }, { ...source, parts: source.parts.slice(0, 4) }]) {
    assert.equal(drawingPreview(other), other);
  }
});
