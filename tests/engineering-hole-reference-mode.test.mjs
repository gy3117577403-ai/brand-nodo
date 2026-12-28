import assert from "node:assert/strict";
import { test } from "node:test";
import { automaticPlateFrame, correspondingAnchor, datumCorners, guidePoints, manualFrameAt, middleOf,
  missesFace, nearestPitch, offsetDatum, placeHoleGroup, sourcePlateFrames }
  from "../arc-segmented-control/src/engineering-hole-placement.ts";

const source = { left: 100, right: 700, bottom: 250, top: 1250 };
const face = { id: "door", width: 995, height: 1794 };
const circle = { id: 1, x: 145, y: 1200, type: "circle", diameter: 22.5 };
const pair = [circle, { ...circle, id: 2, x: 225 }];
const group = {
  sourceId: "a".repeat(32), face, turn: 0, flip: false, scale: 1, candidates: pair, existing: [],
  from: { x: 100, y: 1250 }, to: { x: 0, y: 1794 }, checkMaterial: true,
};

test("异尺寸板框只在明确指定后采用，可吸附边线实际交点", () => {
  const drawing = {
    holes: [{ type: "rectangle", id: 0, width: 600, height: 1000, ...middleOf(source) }, ...pair],
    guides: { horizontal: [[1250, 0, 790]], vertical: [[100, 0, 1300], [101, 0, 1230]] },
  };
  const frames = sourcePlateFrames(drawing, face, 1, new Set([0]));
  assert.equal(automaticPlateFrame(frames, drawing, face, pair, 1, new Set([0])), null);
  assert.deepEqual(manualFrameAt(drawing, { x: 105, y: 910 }, new Set([1, 2])).frame, source);
  const points = [...guidePoints(drawing, { x: 101, y: 1250 }, 3)];
  assert.ok(points.some(point => point.x === 100 && point.y === 1250));
  assert.ok(!points.some(point => point.x === 101 && point.y === 1250));
});

test("异宽门板、四角、中心、旋转、镜像和右手板面均保持 Ø22.5、孔距 80", () => {
  for (const width of [995, 795]) {
    const target = { left: 0, right: width, bottom: 0, top: 1794 };
    for (const turn of [0, 90, 180, 270]) for (const flip of [false, true]) for (const reverseU of [false, true]) {
      for (const from of [...datumCorners(source).map(p => p.point), middleOf(source)]) {
        const anchor = correspondingAnchor(from, source, target, turn, flip);
        const to = offsetDatum({ ...anchor, x: reverseU ? width - anchor.x : anchor.x }, { x: 1.5, y: -3 }, reverseU);
        const rows = placeHoleGroup({ ...group, face: { ...face, width }, from, to, turn, flip, reverseU });
        assert.deepEqual(rows.map(r => r.hole.diameter), [22.5, 22.5]);
        assert.equal(nearestPitch(rows[0], rows).distance, 80);
      }
    }
  }
  assert.deepEqual(offsetDatum({ x: 795, y: 0 }, { x: 1.5, y: 2.5 }, true), { x: 793.5, y: 2.5 });
});

test("同板两组可分别沿左上、左下定位，原暂存孔不动，重复跳过", () => {
  const upper = placeHoleGroup(group).map(row => row.hole);
  const next = { ...group, existing: upper, from: { x: 100, y: 250 }, to: { x: 0, y: 0 },
    candidates: pair.map(p => ({ ...p, y: 300, id: p.id + 2 })) };
  const lower = placeHoleGroup(next);
  assert.deepEqual(upper.map(h => [h.u, h.v]), [[45, 1744], [125, 1744]]);
  assert.deepEqual(lower.map(r => [r.state, r.hole.v]), [["new", 50], ["new", 50]]);
  assert.deepEqual(placeHoleGroup({ ...next, existing: [...upper, ...lower.map(r => r.hole)] })
    .map(r => r.state), ["existing", "existing"]);
});

test("两点标定只换算一次，保留小数孔径、孔距", () => {
  const scale = 75 / Math.hypot(120, 160);
  const rows = placeHoleGroup({ ...group, scale, candidates: [
    { ...circle, diameter: 60 }, { ...circle, id: 2, diameter: 60, x: 265, y: 1040 },
  ] });
  assert.equal(nearestPitch(rows[0], rows).distance, 75);
  assert.equal(rows[0].hole.diameter, 22.5);
});

test("板外和配件冲突按孔拦截，合法缺口保留，组合开口提示复核", () => {
  const [a, b] = placeHoleGroup(group).map(row => row.hole);
  const linked = [a, { ...b, id: "MS821", u: b.u + 10 }];
  const [first, second] = placeHoleGroup({ ...group, linked });
  assert.equal(first.state, "existing");
  assert.equal(second.state, "conflict");
  assert.match(second.note, /MS821/);
  assert.equal(missesFace({ ...a, u: -5 }, face), false);
  assert.equal(missesFace({ ...a, u: -9, v: -9 }, face), true);
  const [out, notch] = placeHoleGroup({ ...group, to: { x: -130, y: 1794 } });
  assert.match(out.note, /整孔在板外/);
  assert.equal(notch.state, "new");
  const overlap = placeHoleGroup({ ...group, existing: [{ ...a, u: a.u + 6 }] })[0];
  assert.equal(overlap.state, "new");
  assert.equal(overlap.overlap, a.id);
});
