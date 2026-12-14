import assert from "node:assert/strict";
import { test } from "node:test";
import { contourCenter, contourContains, linkedCabinetHoles, projectPlate } from "../arc-segmented-control/src/engineering-board-geometry.ts";

const face = { id: "door", part: "door", origin: [0, 0, 0], uAxis: [1, 0, 0], vAxis: [0, 0, 1], normal: [0, -1, 0] };

function plateMesh(omit) {
  const xs = [0, 2, 6, 10], ys = [0, 2, 6, 8];
  const vertices = [0, 1].flatMap(depth => ys.flatMap(v => xs.map(u => [u, depth, v])));
  const triangles = [];
  for (const depth of [0, 16]) {
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        if (omit(x, y)) continue;
        const vertex = depth + y * 4 + x;
        triangles.push([vertex, vertex + 1, vertex + 4], [vertex + 1, vertex + 5, vertex + 4]);
      }
    }
  }
  return { parts: [{ id: "door", vertices, triangles }] };
}

test("从 CAD 单个加工面读取板边和内孔，镜向时按各自 U/V 基准读数", () => {
  const mesh = plateMesh((x, y) => x === 1 && y === 1);
  const surface = projectPlate(mesh, face);
  assert.equal(surface.triangles.length, 16);
  assert.equal(surface.boundary.length, 16);
  assert.equal(surface.openings.length, 1);
  assert.deepEqual(contourCenter(surface.openings[0]), { x: 4, y: 4 });
  assert.equal(contourContains(surface.openings[0], { x: 8, y: 4 }), false);
  const mirrored = projectPlate(mesh, { ...face, origin: [10, 0, 0], uAxis: [-1, 0, 0] });
  assert.deepEqual(contourCenter(mirrored.openings[0]), { x: 6, y: 4 });
});

test("角上的缺口沿板边保留，装配关联同时识别原孔和自制件自己的孔", () => {
  const mesh = plateMesh((x, y) => x === 0 && y === 2);
  assert.equal(projectPlate(mesh, face).openings.length, 0);
  assert(projectPlate(mesh, face).boundary.some(edge => edge.some(point => point.x === 2 && point.y === 6)));
  mesh.parameters = { holes: [{ id: "H1" }, { id: "H2", accessoryUsers: ["a1"] }] };
  mesh.parts[0].holes = [{ id: "assembly-hole", ownerAccessory: "a2" }];
  assert.deepEqual([...linkedCabinetHoles(mesh)], ["H2", "assembly-hole"]);
});
