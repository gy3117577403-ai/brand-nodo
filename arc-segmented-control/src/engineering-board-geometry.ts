import type { CabinetFace, CabinetHole } from "./engineering-api";
import type { Point } from "./engineering-hole-placement";

type Vector = [number, number, number];
type MeshOpening = { id: string; ownerAccessory?: string; accessoryUsers?: string[];
  cutStatus?: "through" | "edge" | "merged" | "outside"; cutArea?: number };
type Triangle = [Point, Point, Point];
type Segment = [Point, Point];

export type CabinetMesh = {
  parts: { id?: string; vertices?: Vector[]; triangles?: [number, number, number][]; holes?: MeshOpening[] }[];
  faces?: CabinetFace[];
  dimensions?: { width: number; depth: number; height: number };
  parameters?: { holes?: (CabinetHole & MeshOpening)[]; fixingHoleIds?: string[];
    structureMachining?: {brace?:{variant?:string;inset:number;seam?:number;end:number}} };
};

export type PlateSurface = { triangles: Triangle[]; boundary: Segment[]; openings: Point[][] };

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const keyOf = (point: Point) => Math.round(point.x * 1000) + "/" + Math.round(point.y * 1000);

export function linkedCabinetHoles(mesh?: CabinetMesh) {
  const indexed = [...(mesh?.parameters?.holes ?? []), ...(mesh?.parts.flatMap(part => part.holes ?? []) ?? [])];
  return new Set(indexed.filter(hole => hole.ownerAccessory || hole.accessoryUsers?.length).map(hole => hole.id));
}

export function contourContains(points: Point[], point: Point) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const a = points[index], b = points[previous];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function contourCenter(points: Point[]): Point {
  let area = 0, x = 0, y = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index], b = points[(index + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  }
  return Math.abs(area) > 1e-8 ? { x: x / (3 * area), y: y / (3 * area) } : points[0];
}

function closedContours(boundary: Segment[]) {
  const adjacent = new Map<string, number[]>();
  boundary.forEach((edge, index) => edge.forEach(vertex => {
    const key = keyOf(vertex);
    const neighbours = adjacent.get(key) ?? [];
    neighbours.push(index);
    adjacent.set(key, neighbours);
  }));
  const used = new Set<number>();
  const loops: Point[][] = [];
  boundary.forEach(([start, next], index) => {
    if (used.has(index)) return;
    used.add(index);
    const startKey = keyOf(start);
    const points = [start];
    let point = next;
    while (keyOf(point) !== startKey) {
      points.push(point);
      const key = keyOf(point);
      const match = adjacent.get(key)?.find(id => !used.has(id));
      if (match === undefined) return;
      used.add(match);
      const [a, b] = boundary[match];
      point = keyOf(a) === key ? b : a;
    }
    if (points.length >= 3) loops.push(points);
  });
  return loops;
}

/** Project the triangles on the machining plane in millimetres, using the CAD face's own datum. */
export function projectPlate(mesh: CabinetMesh, face: CabinetFace): PlateSurface | null {
  const { origin, uAxis, vAxis, normal } = face;
  const part = mesh.parts.find(item => item.id === face.part);
  if (!origin || !uAxis || !vAxis || !normal || !part?.vertices || !part.triangles) return null;
  const projected = part.vertices.map(vertex => {
    const delta: Vector = [vertex[0] - origin[0], vertex[1] - origin[1], vertex[2] - origin[2]];
    return { point: { x: dot(delta, uAxis), y: dot(delta, vAxis) }, depth: dot(delta, normal) };
  });
  const triangles: Triangle[] = [];
  const edges = new Map<string, { segment: Segment; count: number }>();
  for (const indices of part.triangles) {
    const a = projected[indices[0]], b = projected[indices[1]], c = projected[indices[2]];
    if (!a || !b || !c || [a, b, c].some(vertex => Math.abs(vertex.depth) > .02)) continue;
    const points: Triangle = [a.point, b.point, c.point];
    const [p, q, r] = points;
    if (Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) <= 1e-9) continue;
    triangles.push(points);
    const segments: Segment[] = [[p, q], [q, r], [r, p]];
    for (const segment of segments) {
      const key = segment.map(keyOf).sort().join("|");
      const existing = edges.get(key);
      if (existing) existing.count++;
      else edges.set(key, { segment, count: 1 });
    }
  }
  if (!triangles.length) return null;
  const boundary = [...edges.values()].filter(edge => edge.count === 1).map(edge => edge.segment);
  const contours = closedContours(boundary);
  // The outer contour may have open notches. Only enclosed voids can be selected as apertures.
  const openings = contours.filter(loop => contours.some(other => other !== loop && contourContains(other, loop[0])));
  return { triangles, boundary, openings };
}
