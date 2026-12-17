import assert from "node:assert/strict";
import { test } from "node:test";
import { isPunch, automaticPlateFrame, compareHoleDatum, datumCorners, drawingHoleReference, edgeClearance, outlineDistance, placeHoleGroup, profilePath, projectOpening,
  sourcePlateFrames, suggestPlateFrame } from "../arc-segmented-control/src/engineering-hole-placement.ts";

const face = { id: "door", width: 595, height: 794, margin: 2 };
const circle = { id: 0, x: 40, y: 35, layer: "CUT", type: "circle", diameter: 12 };
const slot = { id: 1, x: 100, y: 35, layer: "CUT", type: "slot", width: 18, height: 8 };
const subject = { candidates: [circle, slot], sourceId: "8".repeat(32), face, existing: [],
  from: { x: 30, y: 25 }, to: { x: 150, y: 120 }, scale: 1, turn: 90, flip: false };

test("样冲点只认换算后的 Ø1.5 圆，忽略来源层名并合并重复孔",()=>{
  for(const scale of [1,10,1000,25.4]){
    const sample={...circle,diameter:1.5/scale,layer:"任意"};
    assert.ok(isPunch(sample,scale));
    const result=placeHoleGroup({...subject,scale,candidates:[sample,{...sample,id:9,layer:"CUT"}]});
    assert.deepEqual(result.map(p=>[p.hole.diameter,p.state]),[[1.5,"new"],[1.5,"existing"]]);
  }
  for(const size of [1.4,1.499,1.501,1.6,3])assert.ok(!isPunch({...circle,diameter:size,layer:"样冲点"}));
  for(const type of ["rectangle","profile","slot","point"])assert.ok(!isPunch({type,diameter:1.5}));
});

test("新孔按原图轮廓编号读取中心，编号零也可用", () => {
  const overlap = { ...circle, id: 9, x: 400 };
  const drawing = { unit: "mm", holes: [overlap, circle], layers: [] };
  const sourceDatum = { from: subject.from, to: subject.to, scale: subject.scale, turn: subject.turn, flip: false,
    reverseU: false, sourceCorner: null, targetCorner: null };
  const hole = { ...projectOpening(circle, subject, face.id, subject.sourceId), sourceContourId: 0, sourceDatum };
  const match = drawingHoleReference(drawing, hole, [hole]);
  assert.deepEqual(match, { center: { x: 40, y: 35 }, datum: sourceDatum });
  assert.equal(drawingHoleReference(drawing, { ...hole, sourceContourId: 99 }, [hole]), undefined);
});

test("相对基点对照重用旋转翻转和板面方向，原始偏差独立计算", () => {
  const source = { ...circle, x: 100, y: 120 };
  const datum = { from: { x: 75, y: 95 }, to: { x: 250, y: 300 }, scale: 2, turn: 90, flip: true,
    reverseU: true, sourceCorner: null, targetCorner: null };
  const hole = projectOpening(source, datum, face.id, subject.sourceId);
  const compared = compareHoleDatum({ ...hole, u: hole.u + .125, v: hole.v - 1.25 }, source, datum);
  assert.deepEqual(compared, {
    expected: { x: 50, y: -50 }, actual: { x: 50.125, y: -51.25 }, difference: { x: .125, y: -1.25 },
  });
});

test("历史孔组用整组形状和相对位置核对旋转翻转前的坐标", () => {
  const profile = { ...slot, type: "profile", width: 50, height: 10,
    contour: [[-25, -5, -.414213562373], [-15, 5, 0], [15, 5, -.414213562373], [25, -5, 0]] };
  const decoy = { ...profile, id: 7, x: 420 };
  const other = { ...slot, id: 2, x: 107, y: 68 };
  const alignment = { ...subject, scale: 25.4, flip: true, reverseU: true };
  const board = [profile, circle, other].map(candidate => projectOpening(candidate, alignment, face.id, subject.sourceId));
  const drawing = { unit: "inch", holes: [decoy, circle, other, profile], layers: [] };
  const match = drawingHoleReference(drawing, board[0], board);
  assert.deepEqual(match.center, { x: 100, y: 35 });
  assert.equal(match.recovered, true);
  assert.deepEqual(match.datum.to, { x: 0, y: 0 });
  const compared = compareHoleDatum(board[0], match.center, match.datum);
  assert.ok(Math.hypot(compared.difference.x, compared.difference.y) < 1e-9);
  assert.equal(drawingHoleReference(drawing, board[0], [board[0]]), undefined);
});

test("历史截图保留像素坐标，相同图案重复时不给出猜测的孔位", () => {
  const alignment = { ...subject, scale: .137, turn: 0, flip: false };
  const originals = [circle, slot, { ...circle, id: 2, x: 90, y: 70, diameter: 9 }];
  const board = originals.map(candidate => projectOpening(candidate, alignment, face.id, subject.sourceId));
  const drawing = { unit: "", image: { width: 900, height: 400 }, holes: originals, layers: [] };
  assert.deepEqual(drawingHoleReference(drawing, board[1], board).center, { x: 100, y: 35 });
  const duplicate = originals.map(candidate => ({ ...candidate, id: candidate.id + 20, x: candidate.x + 300 }));
  assert.equal(drawingHoleReference({ ...drawing, holes: [...originals, ...duplicate] }, board[1], board), undefined);
});

test("原图轮廓已知且历史配对基点无法复原时只返回原图孔心", () => {
  const hole = { ...projectOpening(circle, subject, face.id, subject.sourceId), sourceContourId: 0 };
  const drawing = { unit: "mm", holes: [circle], layers: [] };
  assert.deepEqual(drawingHoleReference(drawing, hole, [hole]), { center: { x: 40, y: 35 } });
});

test("整组转向后保留圆孔中心和长圆孔宽高，按板面基准计算净距", () => {
  const [first, second] = placeHoleGroup(subject);
  assert.deepEqual([first.hole.u, first.hole.v, first.hole.diameter], [140, 130, 12]);
  assert.deepEqual([second.hole.u, second.hole.v, second.hole.width, second.hole.height], [140, 190, 8, 18]);
  assert.deepEqual(edgeClearance(first.hole, face), [134, 449, 124, 658]);
  const mirrored = placeHoleGroup({ ...subject, flip: true });
  assert.deepEqual(mirrored.map(item => [item.hole.u, item.hole.v]), [[140, 110], [140, 50]]);
});

test("图片按已知实距缩放，允许相交、跨边和超出板面的轮廓", () => {
  const placement = { ...subject, candidates: [circle], scale: .1, turn: 0 };
  const [original] = placeHoleGroup({ ...placement, candidates: [{ ...circle, diameter: 120 }] });
  assert.deepEqual([original.hole.u, original.hole.v, original.hole.diameter], [151, 121, 12]);
  const seed = { ...subject, candidates: [circle, { ...circle, id: 2, x: 42 }, { ...circle, id: 3, y: 400 }] };
  const [archived] = placeHoleGroup({ ...subject, candidates: [circle] });
  const rows = placeHoleGroup({ ...seed, existing: [{ ...archived.hole, id: "H1" }] });
  assert.deepEqual(rows.map(item => item.state), ["existing", "new", "new"]);
  assert.ok(rows[2].hole.u < 0);
});

test("小圆孔和大开口沿用真实毫米值，只有无效尺寸需要处理", () => {
  const [small, large, invalid] = placeHoleGroup({ ...subject, turn: 0, candidates: [
    { ...circle, diameter: 1.5 },
    { ...slot, type: "rectangle", width: 300, height: 40 },
    { ...circle, id: 2, diameter: 0 },
  ] });
  assert.deepEqual([small.state, small.hole.diameter], ["new", 1.5]);
  assert.deepEqual([large.state, large.hole.width, large.hole.height], ["new", 300, 40]);
  assert.equal(invalid.state, "conflict");
});

test("框选孔组只从包含全部选孔的唯一同尺寸板框取左下基准", () => {
  const panel = { id: 7, type: "rectangle", x: 397.5, y: 597, width: 595, height: 794 };
  const aperture = { ...circle, x: 191, y: 330 };
  const other = { ...panel, id: 8, x: 1200 };
  const drawing = { unit: "mm", layers: [], holes: [panel, other] };
  const frames = sourcePlateFrames(drawing, face, 1);
  const matched = automaticPlateFrame(frames, drawing, face, [aperture], 1);
  assert.deepEqual(datumCorners(matched)[0].point, { x: 100, y: 200 });
  assert.equal(automaticPlateFrame(frames, drawing, face, [aperture, { ...aperture, x: 1200 }], 1), null);
  const ambiguous = sourcePlateFrames({ ...drawing, holes: [panel, { ...other, x: 398.5 }] }, face, 1);
  assert.equal(automaticPlateFrame(ambiguous, drawing, face, [aperture], 1), null);
  assert.equal(automaticPlateFrame(frames, drawing, face, [{ ...aperture, x: 102 }], 1)?.left, 100);
  assert.deepEqual(sourcePlateFrames({ ...drawing, image: { width: 1350, height: 900 } }, face, 1), []);
});

test("顶板有倒角和尺寸差时可定位边线交点，同名画面角点用于毫米对齐", () => {
  const top = { id: "top", width: 597, height: 225.9, margin: 2 };
  const board = { unit: "mm", layers: [], holes: [], guides: {
    horizontal: [[20, 102, 698], [250, 102, 698], [255, 102, 698]],
    vertical: [[100, 22, 248], [700, 22, 248]],
  } };
  const frame = suggestPlateFrame(board, top, 1, { left: 110, right: 690, bottom: 30, top: 240 });
  assert.deepEqual(frame, { left: 100, right: 700, bottom: 20, top: 250, fromGuides: true });
  const throughEdge = { ...circle, x: 690, y: 30, diameter: 40 };
  const selected = automaticPlateFrame([], board, top, [throughEdge], 1);
  assert.deepEqual(selected, frame);
  assert.deepEqual(datumCorners(frame).find(corner => corner.label === "右下").point, { x: 700, y: 20 });
  assert.deepEqual(sourcePlateFrames(board, top, 1), []);
  assert.equal(suggestPlateFrame(board, top, 1, { left: 50, right: 75, bottom: 90, top: 95 }), null);
});

test("原样放置带圆弧的闭合异形孔，转向、镜像和重复核对保留曲线", () => {
  const curve = -.414213562373;
  const contour = [[-25, -5, curve], [-15, 5, 0], [15, 5, curve], [25, -5, 0]];
  const profile = { ...slot, type: "profile", width: 50, height: 10, contour };
  const [result] = placeHoleGroup({ ...subject, candidates: [profile], flip: true });
  assert.equal(result.state, "new");
  assert.deepEqual(result.hole.contour, [[5, 25, -curve], [-5, 15, 0], [-5, -15, -curve], [5, -25, 0]]);
  assert.deepEqual([result.hole.width, result.hole.height], [10, 50]);
  assert.match(profilePath(contour, { x: 0, y: 0 }, true), / A [^ ]+ [^ ]+ 0 0 0 /);
  assert.equal(outlineDistance(profile, { x: 0, y: 0 }, { x: 0, y: 0 }), 0);
  assert.ok(outlineDistance(profile, { x: 0, y: 0 }, { x: -24.5, y: 4.5 }) > 0);
  const [again] = placeHoleGroup({ ...subject, candidates: [profile], flip: true, existing: [result.hole] });
  assert.equal(again.state, "existing");
});

test("右开门以正视图落孔，机械坐标与用户的左右翻转独立换算", () => {
  const curve = -.414213562373;
  const profile = { ...slot, type: "profile", width: 50, height: 10,
    contour: [[-25, -5, curve], [-15, 5, 0], [15, 5, curve], [25, -5, 0]] };
  const input = { ...subject, candidates: [profile], from: { x: 0, y: 0 }, turn: 0, reverseU: true };
  const [aligned] = placeHoleGroup({ ...input, to: { x: face.width, y: 0 } });
  const [flipped] = placeHoleGroup({ ...input, to: { x: 0, y: 0 }, flip: true });
  assert.deepEqual([aligned.state, aligned.hole.u, aligned.hole.v], ["new", 495, 35]);
  assert.deepEqual([flipped.state, flipped.hole.u, flipped.hole.v], ["new", 100, 35]);
  const visible = result => profilePath(result.hole.contour, { x: face.width - result.hole.u, y: result.hole.v }, true);
  assert.equal(visible(aligned), profilePath(profile.contour, profile));
  assert.equal(visible(flipped), profilePath(profile.contour, { x: 495, y: 35 }, true));
});
