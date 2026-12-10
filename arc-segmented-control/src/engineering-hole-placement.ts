import type { CabinetFace, CabinetHole, CutContour, HoleImportDrawing } from "./engineering-api";

export type Point = { x: number; y: number };
export type Bounds = { left: number; right: number; bottom: number; top: number };
export type Candidate = HoleImportDrawing["holes"][number];
export type Outline = { type: "circle"; diameter: number }
  | { type: "rectangle" | "slot"; width: number; height: number }
  | { type: "profile"; width: number; height: number; contour?: CutContour };
export type Turn = 0 | 90 | 180 | 270;
export const unitScales = { mm: 1, cm: 10, m: 1000, inch: 25.4 };
export const shapeNames = { circle: "圆孔", rectangle: "矩形孔", slot: "长圆孔", profile: "异形轮廓" };
export const millimetres = (value: number) => String(Number(value.toFixed(3)));

export const dimensionsOf = (shape: Outline) => shape.type === "circle"
  ? [shape.diameter, shape.diameter] : [shape.width, shape.height];

export function boundsOf(shape: Outline, point: Point): Bounds {
  const [width, height] = dimensionsOf(shape);
  return { left: point.x - width / 2, right: point.x + width / 2,
    bottom: point.y - height / 2, top: point.y + height / 2 };
}

export function includesPoint(bounds: Bounds, point: Point) {
  return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.bottom && point.y <= bounds.top;
}

export function encloses(bounds: Bounds, shape: Bounds) {
  return includesPoint(bounds, { x: shape.left, y: shape.bottom })
    && includesPoint(bounds, { x: shape.right, y: shape.top });
}

type SourceFrame = Bounds & { id: number };
export type PlateFrame = Bounds & { fromGuides?: boolean };

export function datumCorners(bounds: Bounds) {
  return [
    { label: "左下", point: { x: bounds.left, y: bounds.bottom } },
    { label: "右下", point: { x: bounds.right, y: bounds.bottom } },
    { label: "左上", point: { x: bounds.left, y: bounds.top } },
    { label: "右上", point: { x: bounds.right, y: bounds.top } },
  ];
}

export function suggestPlateFrame(geometry: HoleImportDrawing, face: CabinetFace, scale: number, area: Bounds): PlateFrame | null {
  if (geometry.image || !Number.isFinite(scale) || scale <= 0) return null;
  const nearSize = (size: number, expected: number) => Math.abs(size * scale - expected) <= Math.max(8, expected * .12);
  const ranked: { frame: PlateFrame; score: number }[] = [];
  function consider(frame: PlateFrame, joints = 0) {
    const width = frame.right - frame.left, height = frame.top - frame.bottom;
    if (nearSize(width, face.width) && nearSize(height, face.height) && encloses(frame, area)) {
      ranked.push({ frame, score: Math.abs(width * scale - face.width) + Math.abs(height * scale - face.height) + joints });
    }
  }

  for (const shape of geometry.holes) {
    if (!shape.reference && !shape.crossLayerEdges && (shape.type === "rectangle" || shape.type === "profile")) {
      consider(boundsOf(shape, shape));
    }
  }

  // Long straight sides can bound the manufacturing view even when the corners are chamfered.
  const reach = 8 / scale;
  const band = (value: number, min: number, max: number, expected: number) =>
    value >= min - expected * 1.12 / scale - reach && value <= max + expected * 1.12 / scale + reach;
  const horizontals = (geometry.guides?.horizontal ?? []).filter(([y, start, end]) => nearSize(end - start, face.width)
    && start - reach <= area.left && end + reach >= area.right && band(y, area.bottom, area.top, face.height));
  const verticals = (geometry.guides?.vertical ?? []).filter(([x, start, end]) => nearSize(end - start, face.height)
    && start - reach <= area.bottom && end + reach >= area.top && band(x, area.left, area.right, face.width));
  if (horizontals.length <= 48 && verticals.length <= 48) {
    const tops = horizontals.filter(([y]) => y >= area.top);
    for (const [bottom, lowLeft, lowRight] of horizontals.filter(([y]) => y <= area.bottom)) {
      for (const [top, highLeft, highRight] of tops) {
        if (!nearSize(top - bottom, face.height)) continue;
        const sides = (first: number, second: number) => verticals.flatMap(([x, start, end]) => {
          const gaps = [x - first, x - second, start - bottom, end - top].map(Math.abs);
          return gaps.every(gap => gap <= reach) ? [{ x, gap: gaps.reduce((sum, gap) => sum + gap, 0) }] : [];
        });
        for (const left of sides(lowLeft, highLeft)) {
          for (const right of sides(lowRight, highRight)) {
            consider({ left: left.x, right: right.x, bottom, top, fromGuides: true }, (left.gap + right.gap) * scale);
          }
        }
      }
    }
  }
  ranked.sort((a, b) => a.score - b.score);
  const best = ranked[0];
  if (!best) return null;
  const edges = ["left", "right", "bottom", "top"] as const;
  const ambiguous = ranked.some(({ score, frame }) => score < best.score + 1 &&
    edges.some(edge => Math.abs(frame[edge] - best.frame[edge]) * scale > .2));
  return ambiguous ? null : best.frame;
}

export function sourcePlateFrames(geometry: HoleImportDrawing, face: CabinetFace, scale: number): SourceFrame[] {
  if (geometry.image || !Number.isFinite(scale) || scale <= 0) return [];
  // Match a closed board outline in physical units, independent of view zoom.
  return geometry.holes.flatMap(shape => {
    if (shape.reference || shape.crossLayerEdges ||
        (shape.type !== "rectangle" && !(shape.type === "profile" && shape.contour?.length))) return [];
    if (Math.abs(shape.width * scale - face.width) > .2 || Math.abs(shape.height * scale - face.height) > .2) return [];
    return [{ ...boundsOf(shape, shape), id: shape.id }];
  });
}

export function sourcePlateDatum(frames: SourceFrame[], candidates: Candidate[], scale: number): Point | null {
  if (!candidates.length) return null;
  const boxes = candidates.map(hole => boundsOf(hole, hole));
  const matching = frames.filter(frame => boxes.every(box => encloses(frame, box)));
  const first = matching[0];
  if (!first || matching.some(frame => Math.hypot(frame.left - first.left, frame.bottom - first.bottom) * scale > .02)) return null;
  return { x: first.left, y: first.bottom };
}

export function selectableProfile(shape: Outline): shape is Extract<Outline, { type: "profile" }> & { contour: CutContour } {
  return shape.type === "profile" && Boolean(shape.contour && shape.contour.length >= 3 && shape.contour.length <= 128);
}

const rounded = (value: number) => Number(value.toFixed(6));
const boardPoint = (hole: CabinetHole) => ({ x: hole.u, y: hole.v });

export function profilePath(contour: CutContour, point: Point, reverseU = false) {
  const direction = reverseU ? -1 : 1;
  const position = ([x, y]: CutContour[number]) => (point.x + x * direction) + " " + (-point.y - y);
  const edges = contour.map((start, index) => {
    const end = contour[(index + 1) % contour.length];
    const bulge = start[2] * direction;
    if (Math.abs(bulge) < 1e-12) return "L " + position(end);
    const radius = Math.hypot(end[0] - start[0], end[1] - start[1]) * (1 + bulge ** 2) / (4 * Math.abs(bulge));
    return `A ${radius} ${radius} 0 0 ${Number(bulge < 0)} ${position(end)}`;
  });
  return "M " + position(contour[0]) + " " + edges.join(" ") + " Z";
}

// Samples are used for pointer hit testing and preliminary collision feedback.
// The stored and rendered contour still uses the original line and arc edges.
function profilePoints(contour: CutContour): Point[] {
  return contour.flatMap(([x, y, bulge], index) => {
    if (Math.abs(bulge) < 1e-12) return [{ x, y }];
    const [endX, endY] = contour[(index + 1) % contour.length];
    const dx = endX - x, dy = endY - y;
    const offset = (1 - bulge * bulge) / (4 * bulge);
    const cx = (x + endX) / 2 - dy * offset, cy = (y + endY) / 2 + dx * offset;
    const radius = Math.hypot(x - cx, y - cy);
    const start = Math.atan2(y - cy, x - cx), sweep = 4 * Math.atan(bulge);
    const count = Math.ceil(Math.abs(sweep) / (Math.PI / 36));
    return Array.from({ length: count }, (_, step) => {
      const angle = start + sweep * step / count;
      return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
    });
  });
}

function contains(points: Point[], point: Point) {
  let inside = false;
  for (const [index, a] of points.entries()) {
    const b = points[(index + 1) % points.length];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (point.y - a.y) * (b.x - a.x) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

function segmentDistance(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const fraction = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - fraction * dx, point.y - a.y - fraction * dy);
}

export function outlineDistance(shape: Outline, center: Point, point: Point) {
  const local = { x: point.x - center.x, y: point.y - center.y };
  if (selectableProfile(shape)) {
    const points = profilePoints(shape.contour);
    return contains(points, local) ? 0 : Math.min(...points.map((edge, index) =>
      segmentDistance(local, edge, points[(index + 1) % points.length])));
  }
  const [width, height] = dimensionsOf(shape);
  const radius = shape.type === "circle" || shape.type === "slot" ? Math.min(width, height) / 2 : 0;
  return Math.max(0, Math.hypot(Math.max(0, Math.abs(local.x) - width / 2 + radius),
    Math.max(0, Math.abs(local.y) - height / 2 + radius)) - radius);
}

function rotate(x: number, y: number, turn: Turn): [number, number] {
  return { 0: [x, y], 90: [-y, x], 180: [-x, -y], 270: [y, -x] }[turn] as [number, number];
}

function placed(candidate: Candidate, from: Point, to: Point, scale: number, turn: Turn, flip: boolean,
  reverseU: boolean, face: string, sourceId: string): CabinetHole | null {
  const direction = flip ? -1 : 1;
  // Placement follows the drawing view. The face's machining axis can run the other way.
  const uDirection = reverseU ? -1 : 1;
  const [x, y] = rotate((candidate.x - from.x) * scale * direction, (candidate.y - from.y) * scale, turn);
  const position = { id: "候选 " + (candidate.id + 1), face, u: rounded(to.x + x * uDirection), v: rounded(to.y + y),
    anchor: "left" as const, anchorV: "bottom" as const, sourceId };
  if (candidate.type === "circle") return { ...position, type: "circle", diameter: rounded(candidate.diameter * scale) };
  const quarterTurn = turn === 90 || turn === 270;
  const size = { width: rounded((quarterTurn ? candidate.height : candidate.width) * scale),
    height: rounded((quarterTurn ? candidate.width : candidate.height) * scale) };
  if (candidate.type === "profile") {
    if (!selectableProfile(candidate)) return null;
    const contour: CutContour = candidate.contour.map(([px, py, bulge]) => {
      const [u, v] = rotate(px * scale * direction, py * scale, turn);
      return [rounded(u * uDirection), rounded(v), bulge * direction * uDirection];
    });
    return { ...position, ...size, type: "profile", contour };
  }
  return { ...position, ...size, type: candidate.type };
}

// Treat a circle or long slot as the sweep of a disk along its straight centerline.
function core(hole: CabinetHole) {
  const [width, height] = dimensionsOf(hole);
  const radius = hole.type === "rectangle" ? 0 : Math.min(width, height) / 2;
  return { left: hole.u - width / 2 + radius, right: hole.u + width / 2 - radius,
    bottom: hole.v - height / 2 + radius, top: hole.v + height / 2 - radius, radius };
}

function footprint(hole: CabinetHole): Point[] {
  if (hole.type === "profile") return profilePoints(hole.contour).map(({ x, y }) => ({ x: x + hole.u, y: y + hole.v }));
  const [width, height] = dimensionsOf(hole);
  const x = width / 2, y = height / 2;
  let contour: CutContour = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]];
  if (hole.type === "circle") contour = [[x, 0, 1], [-x, 0, 1]];
  if (hole.type === "slot") {
    const r = Math.min(x, y), d = Math.abs(x - y);
    contour = [[-d, -r, 0], [d, -r, 1], [d, r, 0], [-d, r, 1]];
    if (height > width) contour = contour.map(([u, v, bulge]) => [-v, u, bulge]);
  }
  return profilePoints(contour).map(({ x, y }) => ({ x: x + hole.u, y: y + hole.v }));
}

function footprintsOverlap(first: CabinetHole, second: CabinetHole) {
  const a = footprint(first), b = footprint(second);
  if (contains(a, b[0]) || contains(b, a[0])) return true;
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return a.some((start, index) => {
    const end = a[(index + 1) % a.length];
    return b.some((other, index) => {
      const next = b[(index + 1) % b.length];
      return segmentDistance(other, start, end) < 1e-6 || segmentDistance(start, other, next) < 1e-6
        || (side(start, end, other) * side(start, end, next) < 0 && side(other, next, start) * side(other, next, end) < 0);
    });
  });
}

function intersects(first: CabinetHole, second: CabinetHole) {
  if (first.type === "profile" || second.type === "profile") {
    const a = boundsOf(first, boardPoint(first)), b = boundsOf(second, boardPoint(second));
    return a.left <= b.right && a.right >= b.left && a.bottom <= b.top && a.top >= b.bottom
      && footprintsOverlap(first, second);
  }
  const a = core(first), b = core(second);
  const x = Math.max(a.left - b.right, b.left - a.right);
  const y = Math.max(a.bottom - b.top, b.bottom - a.top);
  return Math.hypot(Math.max(x, 0), Math.max(y, 0)) <= a.radius + b.radius + 1e-6;
}

function contourKey(contour: CutContour) {
  return contour.map(([x, y, bulge], index) => {
    const [u, v] = contour[(index + 1) % contour.length];
    const begin = x + "," + y, end = u + "," + v;
    return begin < end ? [begin, end, bulge].join(",") : [end, begin, -bulge].join(",");
  }).sort().join(";");
}

export function sameOpening(first: CabinetHole, second: CabinetHole, tolerance = .01) {
  if (first.type !== second.type) return false;
  const a = dimensionsOf(first), b = dimensionsOf(second);
  return Math.hypot(first.u - second.u, first.v - second.v) <= tolerance
    && Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance
    && (first.type !== "profile" || second.type === "profile" && contourKey(first.contour) === contourKey(second.contour));
}

export function edgeClearance(hole: CabinetHole, face: CabinetFace) {
  const box = boundsOf(hole, boardPoint(hole));
  return [box.left, face.width - box.right, box.bottom, face.height - box.top];
}

export function holeSizeText(hole: Outline) {
  return hole.type === "circle" ? "Ø" + millimetres(hole.diameter) + " mm"
    : millimetres(hole.width) + " × " + millimetres(hole.height) + " mm";
}

export type Placement = { source: Candidate; hole: CabinetHole; state: "new" | "existing" | "conflict"; note: string };

export function placeHoleGroup({ candidates, sourceId, from, to, scale, turn, flip, reverseU = false, face, existing, check }: {
  candidates: Candidate[]; sourceId: string; from: Point; to: Point; scale: number; turn: Turn; flip: boolean;
  reverseU?: boolean; face: CabinetFace; existing: CabinetHole[]; check: (hole: CabinetHole, others: CabinetHole[]) => string;
}): Placement[] {
  const boardHoles = existing.filter(hole => hole.face === face.id);
  const result: Placement[] = [];
  const group: CabinetHole[] = [];
  for (const source of candidates) {
    const hole = placed(source, from, to, scale, turn, flip, reverseU, face.id, sourceId);
    if (!hole) continue;
    const previous = boardHoles.find(item => sameOpening(hole, item));
    if (previous) {
      result.push({ source, hole: previous, state: "existing", note: previous.id });
      continue;
    }
    const [width, height] = dimensionsOf(hole);
    const maximum = hole.type === "circle" ? 200 : 250;
    const sizeIssue = Math.min(width, height) < 2 ? "小于最小孔尺寸 2 mm。"
      : Math.max(width, height) > maximum ? "超过最大孔尺寸 " + maximum + " mm。" : "";
    const marginIssue = Math.min(...edgeClearance(hole, face)) < face.margin
      ? "超出板面加工范围，板边须预留 " + millimetres(face.margin) + " mm。" : "";
    const overlapIssue = [...boardHoles, ...group].some(item => intersects(hole, item)) ? "与其他孔位重叠。" : "";
    const capacityIssue = existing.length + group.length >= 300 ? "单柜最多可保存 300 个加工孔位。" : "";
    const note = sizeIssue || marginIssue || overlapIssue || capacityIssue || check(hole, [...boardHoles, ...group]);
    result.push({ source, hole, state: note ? "conflict" : "new", note });
    if (!note) group.push(hole);
  }
  return result;
}
