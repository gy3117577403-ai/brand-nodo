import type { CabinetFace, CabinetHole, CabinetModel, DoorHinge, ManualDatumReference, ManualHoleBoard, ManualHoleDatum,
  ManualHoleEdges } from "./engineering-api";
import { contourContains } from "./engineering-board-geometry";
import { boundsOf, dimensionsOf, outlineDistance, profilePoints, sameOpening, type Outline, type Point } from "./engineering-hole-placement";

export function manualHoleBoard(face: CabinetFace, model: CabinetModel, doorHinge: DoorHinge): ManualHoleBoard {
  return { model, doorHinge, width: face.width, height: face.height,
    reverseU: doorHinge === "right" && (face.uAxis?.[0] ?? 0) < 0 };
}

export function sameManualBoard(first: ManualHoleBoard, second: ManualHoleBoard) {
  return first.model === second.model && first.doorHinge === second.doorHinge
    && first.width === second.width && first.height === second.height && first.reverseU === second.reverseU;
}

export function boardViewPoint(point: Point, board: Pick<ManualHoleBoard, "reverseU" | "width">): Point {
  return board.reverseU ? { x: board.width - point.x, y: point.y } : point;
}

export function defaultManualDatum(board: ManualHoleBoard): ManualDatumReference {
  return { kind: "corner", corner: board.reverseU ? "右下" : "左下" };
}

export function manualDatumFrame(board: ManualHoleBoard, reference: ManualDatumReference) {
  if (reference.kind === "point") {
    return { origin: { x: reference.u, y: reference.v }, signU: 1, signV: 1 };
  }
  const right = reference.corner.startsWith("右");
  const top = reference.corner.endsWith("上");
  return { origin: boardViewPoint({ x: right ? board.width : 0, y: top ? board.height : 0 }, board),
    signU: right === board.reverseU ? 1 : -1, signV: top ? -1 : 1 };
}

export function manualDatumDirections(board: ManualHoleBoard, reference: ManualDatumReference) {
  const frame = manualDatumFrame(board, reference);
  return { horizontal: frame.signU * (board.reverseU ? -1 : 1) < 0 ? "向左" : "向右",
    vertical: frame.signV < 0 ? "向下" : "向上" };
}

export function holePointFromDatum(board: ManualHoleBoard, datum: ManualHoleDatum): Point {
  const { origin, signU, signV } = manualDatumFrame(board, datum.reference);
  return { x: origin.x + datum.horizontal * signU, y: origin.y + datum.vertical * signV };
}

export function holeDatumFromPoint(board: ManualHoleBoard, reference: ManualDatumReference, point: Point): ManualHoleDatum {
  const { origin, signU, signV } = manualDatumFrame(board, reference);
  return { reference, horizontal: (point.x - origin.x) * signU, vertical: (point.y - origin.y) * signV };
}

export function nearestPlatePoint(point: Point, boundary: readonly [Point, Point][], tolerance: number) {
  let snapped = point;
  let distance = tolerance;
  for (const [a, b] of boundary) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    if (!length) continue;
    const fraction = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
    const next = { x: a.x + dx * fraction, y: a.y + dy * fraction };
    const gap = Math.hypot(point.x - next.x, point.y - next.y);
    if (gap < distance) { snapped = next; distance = gap; }
  }
  return snapped;
}

export function holePointFromEdges(board: ManualHoleBoard, shape: Outline, edges: ManualHoleEdges): Point {
  const [width, height] = dimensionsOf(shape);
  const x = edges.horizontal.distance + (edges.horizontal.to === "edge" ? width / 2 : 0);
  const y = edges.vertical.distance + (edges.vertical.to === "edge" ? height / 2 : 0);
  return boardViewPoint({ x: edges.horizontal.from === "left" ? x : board.width - x,
    y: edges.vertical.from === "bottom" ? y : board.height - y }, board);
}

export function holeEdgesFromPoint(board: ManualHoleBoard, shape: Outline, point: Point, edges: ManualHoleEdges): ManualHoleEdges {
  const [width, height] = dimensionsOf(shape);
  const shown = boardViewPoint(point, board);
  return {
    horizontal: { ...edges.horizontal, distance: (edges.horizontal.from === "left" ? shown.x : board.width - shown.x)
      - (edges.horizontal.to === "edge" ? width / 2 : 0) },
    vertical: { ...edges.vertical, distance: (edges.vertical.from === "bottom" ? shown.y : board.height - shown.y)
      - (edges.vertical.to === "edge" ? height / 2 : 0) },
  };
}

export const holeCenter = (hole: Pick<CabinetHole, "u" | "v">): Point => ({ x: hole.u, y: hole.v });

export function outlinePoints(shape: CabinetHole): Point[] {
  const [width, height] = dimensionsOf(shape);
  if (shape.type === "profile") return profilePoints(shape.contour).map(point => ({ x: point.x + shape.u, y: point.y + shape.v }));
  const radius = shape.type === "rectangle" ? 0 : Math.min(width, height) / 2;
  const quadrants = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  return quadrants.flatMap(([x, y], quadrant) => {
    const centerX = shape.u + x * (width / 2 - radius);
    const centerY = shape.v + y * (height / 2 - radius);
    if (!radius) return [{ x: centerX, y: centerY }];
    return Array.from({ length: 13 }, (_, index) => {
      const angle = (quadrant + index / 12) * Math.PI / 2;
      return { x: centerX + radius * Math.cos(angle), y: centerY + radius * Math.sin(angle) };
    });
  });
}

function crosses(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function contourCrosses(first: Point[], second: Point[]) {
  return first.some((a, i) => second.some((c, j) => crosses(a, first[(i + 1) % first.length], c, second[(j + 1) % second.length])));
}

export function findManualOpeningConflict(hole: CabinetHole, existing: CabinetHole[], structure: Point[][]) {
  const center = holeCenter(hole);
  const extent = boundsOf(hole, center);
  const ownOutline = outlinePoints(hole);
  const duplicate = existing.find(other => other.id !== hole.id && sameOpening(hole, other, 1e-6));
  const intersecting = existing.find(other => {
    if (other.id === hole.id) return false;
    const otherCenter = holeCenter(other);
    const otherBounds = boundsOf(other, otherCenter);
    if (otherBounds.right <= extent.left || otherBounds.left >= extent.right
        || otherBounds.top <= extent.bottom || otherBounds.bottom >= extent.top) return false;
    const otherOutline = outlinePoints(other);
    return outlineDistance(hole, center, otherCenter) === 0 || outlineDistance(other, otherCenter, center) === 0
      || otherOutline.some(point => outlineDistance(hole, center, point) === 0)
      || ownOutline.some(point => outlineDistance(other, otherCenter, point) === 0)
      || contourCrosses(ownOutline, otherOutline);
  });
  return { duplicate, intersecting, structure: structure.find(loop => contourContains(loop, center)
    || loop.some(point => outlineDistance(hole, center, point) === 0) || contourCrosses(ownOutline, loop)) };
}
