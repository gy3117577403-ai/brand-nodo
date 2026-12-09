import type { CabinetFace, CabinetHole, HoleImportDrawing } from "./engineering-api";

export type Point = { x: number; y: number };
export type Bounds = { left: number; right: number; bottom: number; top: number };
export type Candidate = HoleImportDrawing["holes"][number];
export type Outline = { type: "circle"; diameter: number } | { type: "rectangle" | "slot" | "profile"; width: number; height: number };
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

const rounded = (value: number) => Number(value.toFixed(6));
const boardPoint = (hole: CabinetHole) => ({ x: hole.u, y: hole.v });

function placed(candidate: Candidate, from: Point, to: Point, scale: number, turn: Turn, flip: boolean, face: string, sourceId: string): CabinetHole | null {
  if (candidate.type === "profile") return null;
  const x = (candidate.x - from.x) * scale * (flip ? -1 : 1);
  const y = (candidate.y - from.y) * scale;
  const rotated = { 0: [x, y], 90: [-y, x], 180: [-x, -y], 270: [y, -x] }[turn];
  const position = { id: "候选 " + (candidate.id + 1), face, u: rounded(to.x + rotated[0]), v: rounded(to.y + rotated[1]),
    anchor: "left" as const, anchorV: "bottom" as const, sourceId };
  if (candidate.type === "circle") return { ...position, type: "circle", diameter: rounded(candidate.diameter * scale) };
  const quarterTurn = turn === 90 || turn === 270;
  return { ...position, type: candidate.type, width: rounded((quarterTurn ? candidate.height : candidate.width) * scale),
    height: rounded((quarterTurn ? candidate.width : candidate.height) * scale) };
}

// Treat a circle or long slot as the sweep of a disk along its straight centerline.
function core(hole: CabinetHole) {
  const [width, height] = dimensionsOf(hole);
  const radius = hole.type === "rectangle" ? 0 : Math.min(width, height) / 2;
  return { left: hole.u - width / 2 + radius, right: hole.u + width / 2 - radius,
    bottom: hole.v - height / 2 + radius, top: hole.v + height / 2 - radius, radius };
}

function intersects(first: CabinetHole, second: CabinetHole) {
  const a = core(first), b = core(second);
  const x = Math.max(a.left - b.right, b.left - a.right);
  const y = Math.max(a.bottom - b.top, b.bottom - a.top);
  return Math.hypot(Math.max(x, 0), Math.max(y, 0)) <= a.radius + b.radius + 1e-6;
}

function sameOpening(first: CabinetHole, second: CabinetHole) {
  if (first.type !== second.type) return false;
  const a = dimensionsOf(first), b = dimensionsOf(second);
  return Math.hypot(first.u - second.u, first.v - second.v) <= .01
    && Math.abs(a[0] - b[0]) <= .01 && Math.abs(a[1] - b[1]) <= .01;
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

export function placeHoleGroup({ candidates, sourceId, from, to, scale, turn, flip, face, existing, check }: {
  candidates: Candidate[]; sourceId: string; from: Point; to: Point; scale: number; turn: Turn; flip: boolean;
  face: CabinetFace; existing: CabinetHole[]; check: (hole: CabinetHole, others: CabinetHole[]) => string;
}): Placement[] {
  const boardHoles = existing.filter(hole => hole.face === face.id);
  const result: Placement[] = [];
  const group: CabinetHole[] = [];
  for (const source of candidates) {
    const hole = placed(source, from, to, scale, turn, flip, face.id, sourceId);
    if (!hole) continue;
    const previous = boardHoles.find(item => sameOpening(hole, item));
    if (previous) {
      result.push({ source, hole: previous, state: "existing", note: previous.id });
      continue;
    }
    const [width, height] = dimensionsOf(hole);
    const maximum = hole.type === "circle" ? 200 : 250;
    const sizeIssue = Math.min(width, height) < 2 || Math.max(width, height) > maximum
      ? "孔尺寸须在 2 至 " + maximum + " mm 之间。" : "";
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
