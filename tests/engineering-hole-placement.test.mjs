import assert from "node:assert/strict";
import { test } from "node:test";
import { edgeClearance, placeHoleGroup } from "../arc-segmented-control/src/engineering-hole-placement.ts";

const face = { id: "door", width: 595, height: 794, margin: 2 };
const circle = { id: 0, x: 40, y: 35, layer: "CUT", type: "circle", diameter: 12 };
const slot = { id: 1, x: 100, y: 35, layer: "CUT", type: "slot", width: 18, height: 8 };
const subject = { candidates: [circle, slot], sourceId: "8".repeat(32), face, existing: [],
  from: { x: 30, y: 25 }, to: { x: 150, y: 120 }, scale: 1, turn: 90, flip: false, check: () => "" };

test("整组转向后保留圆孔中心和长圆孔宽高，按板面基准计算净距", () => {
  const [first, second] = placeHoleGroup(subject);
  assert.deepEqual([first.hole.u, first.hole.v, first.hole.diameter], [140, 130, 12]);
  assert.deepEqual([second.hole.u, second.hole.v, second.hole.width, second.hole.height], [140, 190, 8, 18]);
  assert.deepEqual(edgeClearance(first.hole, face), [134, 449, 124, 658]);
  const mirrored = placeHoleGroup({ ...subject, flip: true });
  assert.deepEqual(mirrored.map(item => [item.hole.u, item.hole.v]), [[140, 110], [140, 50]]);
});

test("图片按已知实距缩放，重复孔沿用原项，重叠和越界有独立提示", () => {
  const placement = { ...subject, candidates: [circle], scale: .1, turn: 0 };
  const [original] = placeHoleGroup({ ...placement, candidates: [{ ...circle, diameter: 120 }] });
  assert.deepEqual([original.hole.u, original.hole.v, original.hole.diameter], [151, 121, 12]);
  const seed = { ...subject, candidates: [circle, { ...circle, id: 2, x: 42 }, { ...circle, id: 3, y: 400 }] };
  const [archived] = placeHoleGroup({ ...subject, candidates: [circle] });
  const rows = placeHoleGroup({ ...seed, existing: [{ ...archived.hole, id: "H1" }] });
  assert.deepEqual(rows.map(item => item.state), ["existing", "conflict", "conflict"]);
  assert.match(rows[1].note, /重叠/);
  assert.match(rows[2].note, /超出板面/);
});
