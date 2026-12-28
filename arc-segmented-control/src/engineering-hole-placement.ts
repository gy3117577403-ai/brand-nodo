import type { CabinetFace, CabinetHole, CutContour, HoleDatumCorner, HoleImportDatum, HoleImportDrawing } from "./engineering-api";

export type Point = { x: number; y: number };
export type Bounds = { left: number; right: number; bottom: number; top: number };
export type Candidate = HoleImportDrawing["holes"][number];
export type Outline = { type: "circle"; diameter: number }
  | { type: "rectangle" | "slot"; width: number; height: number }
  | { type: "profile"; width: number; height: number; contour?: CutContour };
// Classification happens in millimetres, independently of the source layer or filename.
export const punchDiameter = 1.5;
export function isPunch(shape:{type:string;diameter?:number}, scale=1){
  return shape.type==="circle" && scale>0 && Math.abs((shape.diameter??0)*scale-punchDiameter)<1e-6;
}
export type Turn = 0 | 90 | 180 | 270;
export const openingCapacity = 500;
export const openingCapacityMessage = "每柜草稿最多 " + openingCapacity + " 孔，可分批启用，每次加工最多 300 孔。";
export type HoleAlignment = {
  from: Point; to: Point; scale: number; turn: Turn; flip: boolean; reverseU?: boolean;
};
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

export function datumCorners(bounds: Bounds): { label: HoleDatumCorner; point: Point }[] {
  return [
    { label: "左下", point: { x: bounds.left, y: bounds.bottom } },
    { label: "右下", point: { x: bounds.right, y: bounds.bottom } },
    { label: "左上", point: { x: bounds.left, y: bounds.top } },
    { label: "右上", point: { x: bounds.right, y: bounds.top } },
  ];
}

export function middleOf(frame: Bounds): Point {
  return { x: (frame.left + frame.right) / 2, y: (frame.bottom + frame.top) / 2 };
}

// An explicitly chosen source frame can have any size. Only use this for a user's click,
// never to infer a machining datum from the largest outline in a multi-view drawing.
export function manualFrameAt(geometry: HoleImportDrawing, point: Point, selected: ReadonlySet<number>) {
  const matches = geometry.holes.flatMap(shape => {
    if (selected.has(shape.id) || shape.crossLayerEdges ||
        (shape.type !== "rectangle" && !(shape.type === "profile" && shape.contour?.length))) return [];
    const frame = boundsOf(shape, shape);
    return includesPoint(frame, point) ? [{ frame, id: shape.id, size: shape.width * shape.height }] : [];
  });
  return matches.sort((a, b) => a.size - b.size)[0];
}

// The physical offset is measured in the displayed face axes. Only the final U
// conversion changes sign on reversed machining planes.
export function offsetDatum(to: Point, offset: Point, reverseU: boolean) {
  return { x: to.x + (reverseU ? -offset.x : offset.x), y: to.y + offset.y };
}

export function correspondingAnchor(point: Point, source: Bounds, target: Bounds, turn: Turn, flip: boolean) {
  const direction = middleOf(source);
  const [dx, dy] = rotate(Math.sign(point.x - direction.x) * (flip ? -1 : 1),
    Math.sign(point.y - direction.y), turn);
  return {
    x: dx ? (dx < 0 ? target.left : target.right) : middleOf(target).x,
    y: dy ? (dy < 0 ? target.bottom : target.top) : middleOf(target).y,
  };
}

// Only inspect lines near the pointer. A full cross product can be large on CAD drawings.
export function* guidePoints(geometry: HoleImportDrawing, point: Point, radius: number) {
  const vertical = (geometry.guides?.vertical ?? []).filter(([x]) => Math.abs(x - point.x) <= radius);
  for (const [x, y1, y2] of vertical) {
    yield { x, y: y1 };
    yield { x, y: y2 };
  }
  for (const [y, x1, x2] of geometry.guides?.horizontal ?? []) {
    if (Math.abs(y - point.y) > radius) continue;
    yield { x: x1, y };
    yield { x: x2, y };
    for (const [x, y1, y2] of vertical) {
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) yield { x, y };
    }
  }
}

export function nearPlateDimension(size: number, expected: number, scale: number) {
  return Math.abs(size * scale - expected) <= Math.max(8, expected * .12);
}

export function suggestPlateFrame(geometry: HoleImportDrawing, face: CabinetFace, scale: number, area: Bounds,
  selected?: ReadonlySet<number>, frameIds?: ReadonlySet<number>): PlateFrame | null {
  if (geometry.image || !Number.isFinite(scale) || scale <= 0) return null;
  const nearSize = (size: number, expected: number) => nearPlateDimension(size, expected, scale);
  const ranked: { frame: PlateFrame; score: number }[] = [];
  function consider(frame: PlateFrame, joints = 0) {
    const width = frame.right - frame.left, height = frame.top - frame.bottom;
    if (nearSize(width, face.width) && nearSize(height, face.height) && encloses(frame, area)) {
      ranked.push({ frame, score: Math.abs(width * scale - face.width) + Math.abs(height * scale - face.height) + joints });
    }
  }

  for (const shape of geometry.holes) {
    if (!selected?.has(shape.id) && (frameIds ? frameIds.has(shape.id) : !shape.reference) && !shape.crossLayerEdges
        && (shape.type === "rectangle" || shape.type === "profile")) {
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

export function sourcePlateFrames(geometry: HoleImportDrawing, face: CabinetFace, scale: number,
  frameIds?: ReadonlySet<number>): SourceFrame[] {
  if (geometry.image || !Number.isFinite(scale) || scale <= 0) return [];
  // Match a closed board outline in physical units, independent of view zoom.
  return geometry.holes.flatMap(shape => {
    if ((frameIds ? !frameIds.has(shape.id) : shape.reference) || shape.crossLayerEdges ||
        (shape.type !== "rectangle" && !(shape.type === "profile" && shape.contour?.length))) return [];
    if (Math.abs(shape.width * scale - face.width) > .2 || Math.abs(shape.height * scale - face.height) > .2) return [];
    return [{ ...boundsOf(shape, shape), id: shape.id }];
  });
}

export function automaticPlateFrame(frames: SourceFrame[], geometry: HoleImportDrawing, face: CabinetFace,
  candidates: (Point & { id: number })[], scale: number, frameIds?: ReadonlySet<number>): PlateFrame | null {
  if (!candidates.length || !Number.isFinite(scale) || scale <= 0) return null;
  // A cut contour can cross an edge and still belong to the view containing its center.
  const matching = frames.filter(frame => candidates.every(hole => includesPoint(frame, hole)));
  const first = matching[0];
  if (first) {
    return matching.some(frame => Math.hypot(frame.left - first.left, frame.bottom - first.bottom) * scale > .02) ? null : first;
  }
  const x = candidates.map(hole => hole.x), y = candidates.map(hole => hole.y);
  return suggestPlateFrame(geometry, face, scale, {
    left: Math.min(...x), right: Math.max(...x), bottom: Math.min(...y), top: Math.max(...y),
  }, new Set(candidates.map(hole => hole.id)), frameIds);
}

export function selectableProfile(shape: Outline): shape is Extract<Outline, { type: "profile" }> & { contour: CutContour } {
  return shape.type === "profile" && Boolean(shape.contour && shape.contour.length >= 3 && shape.contour.length <= 128);
}

export function includeOpening(bounds: Bounds, hole: Outline, point: Point): Bounds {
  const extent = boundsOf(hole, point);
  return { left: Math.min(bounds.left, extent.left), right: Math.max(bounds.right, extent.right),
    bottom: Math.min(bounds.bottom, extent.bottom), top: Math.max(bounds.top, extent.top) };
}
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
export function profilePoints(contour: CutContour): Point[] {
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

export function alignHolePoint(point: Point, { from, to, scale, turn, flip, reverseU }: HoleAlignment): Point {
  const [x, y] = rotate((point.x - from.x) * scale * (flip ? -1 : 1), (point.y - from.y) * scale, turn);
  // Placement follows the drawing view. The face's machining axis can run the other way.
  return { x: to.x + x * (reverseU ? -1 : 1), y: to.y + y };
}

export function projectOpening(candidate: Candidate, alignment: HoleAlignment, face: string, sourceId: string): CabinetHole | null {
  const { scale, turn, flip, reverseU } = alignment;
  const { x: u, y: v } = alignHolePoint(candidate, alignment);
  const position = { id: "候选 " + (candidate.id + 1), face, u, v,
    anchor: "left" as const, anchorV: "bottom" as const, sourceId };
  if (candidate.type === "circle") return { ...position, type: "circle", diameter: candidate.diameter * scale };
  const quarterTurn = turn === 90 || turn === 270;
  const size = { width: (quarterTurn ? candidate.height : candidate.width) * scale,
    height: (quarterTurn ? candidate.width : candidate.height) * scale };
  if (candidate.type === "profile") {
    if (!selectableProfile(candidate)) return null;
    const direction = flip ? -1 : 1;
    const uDirection = reverseU ? -1 : 1;
    const contour: CutContour = candidate.contour.map(([px, py, bulge]) => {
      const [u, v] = rotate(px * scale * direction, py * scale, turn);
      return [u * uDirection || 0, v || 0, bulge * direction * uDirection || 0];
    });
    return { ...position, ...size, type: "profile", contour };
  }
  return candidate.type === "slot" && size.width === size.height
    ? { ...position, diameter: size.width, type: "circle" }
    : { ...position, ...size, type: candidate.type };
}

function contourKey(contour: CutContour) {
  return contour.map(([x, y, bulge], index) => {
    const [u, v] = contour[(index + 1) % contour.length];
    const begin = x + "," + y, end = u + "," + v;
    return begin < end ? [begin, end, bulge].join(",") : [end, begin, -bulge].join(",");
  }).sort().join(";");
}

export function sameOpening(first: CabinetHole, second: CabinetHole, tolerance = 1e-8) {
  if (first.type !== second.type) return false;
  const a = dimensionsOf(first), b = dimensionsOf(second);
  return Math.hypot(first.u - second.u, first.v - second.v) <= tolerance
    && Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance
    && (first.type !== "profile" || second.type === "profile" && contourKey(first.contour) === contourKey(second.contour));
}

type DrawingHoleReference = { center: Point; datum?: HoleImportDatum; recovered?: true };

export function drawingHoleReference(drawing: HoleImportDrawing, hole: CabinetHole, boardHoles: CabinetHole[]): DrawingHoleReference | undefined {
  const candidates = drawing.holes.filter(candidate => !candidate.reference);
  const recorded = candidates.find(candidate => candidate.id === hole.sourceContourId);
  if (hole.sourceContourId !== undefined && !recorded) return undefined;
  if (recorded && hole.sourceDatum) {
    return { center: { x: recorded.x, y: recorded.y }, datum: hole.sourceDatum };
  }

  // Recover the effective transform only when the archived group identifies one placement.
  const peers = boardHoles.filter(other => other.id !== hole.id && other.face === hole.face && other.sourceId === hole.sourceId);
  const origin = { x: 0, y: 0 };
  const tolerance = 1e-6;
  let matched: { center: Point; alignment: HoleAlignment } | undefined;
  let ambiguousDatum = false;
  for (const turn of [0, 90, 180, 270] as const) {
    const swapped = turn === 90 || turn === 270;
    const scales = drawing.image
      ? new Set(candidates.filter(candidate => candidate.type === hole.type)
        .map(candidate => dimensionsOf(hole)[0] / dimensionsOf(candidate)[swapped ? 1 : 0]))
      : Object.values(unitScales);
    for (const scale of scales) {
      if (!Number.isFinite(scale) || scale <= 0) continue;
      for (const flip of [false, true]) {
        const alignment = { from: origin, to: origin, scale, turn, flip };
        const projected = candidates.flatMap(candidate => {
          const placed = projectOpening(candidate, alignment, hole.face, hole.sourceId ?? "");
          return placed ? [{ candidate, placed }] : [];
        });
        for (const { candidate, placed } of projected) {
          if (recorded && candidate.id !== recorded.id) continue;
          if (!sameOpening(hole, { ...placed, u: hole.u, v: hole.v }, tolerance)) continue;
          const aligned = peers.every(peer => {
            const point = { ...peer, u: peer.u - hole.u + placed.u, v: peer.v - hole.v + placed.v };
            return projected.some(item => (peer.sourceContourId === undefined || peer.sourceContourId === item.candidate.id)
              && sameOpening(point, item.placed, tolerance));
          });
          if (!aligned) continue;
          if (matched) {
            if (matched.center.x !== candidate.x || matched.center.y !== candidate.y) return undefined;
            const prior = matched.alignment;
            if (prior.turn !== turn || prior.flip !== flip || prior.scale !== scale) ambiguousDatum = true;
          } else matched = { center: { x: candidate.x, y: candidate.y }, alignment };
        }
      }
    }
  }
  if (!matched) return recorded ? { center: { x: recorded.x, y: recorded.y } } : undefined;
  const { center, alignment } = matched;
  if (ambiguousDatum || !peers.some(peer => Math.hypot(peer.u - hole.u, peer.v - hole.v) > tolerance)) return { center };
  const { turn, flip, scale } = alignment;
  const [x, y] = rotate(hole.u, hole.v, ((360 - turn) % 360) as Turn);
  const from = { x: center.x - x * (flip ? -1 : 1) / scale, y: center.y - y / scale };
  return { center, datum: { ...alignment, from, sourceCorner: null, targetCorner: null, reverseU: false }, recovered: true };
}

export function compareHoleDatum(hole: CabinetHole, center: Point, datum: HoleImportDatum) {
  const expected = alignHolePoint(center, { ...datum, to: { x: 0, y: 0 } });
  const actual = { x: hole.u - datum.to.x, y: hole.v - datum.to.y };
  return { expected, actual, difference: { x: actual.x - expected.x, y: actual.y - expected.y } };
}

export function edgeClearance(hole: CabinetHole, face: CabinetFace) {
  const box = boundsOf(hole, boardPoint(hole));
  return [box.left, face.width - box.right, box.bottom, face.height - box.top];
}

export function holeSizeText(hole: Outline) {
  return hole.type === "circle" ? "Ø" + millimetres(hole.diameter) + " mm"
    : millimetres(hole.width) + " × " + millimetres(hole.height) + " mm";
}

export type Placement = {
  source: Candidate; hole: CabinetHole; state: "new" | "existing" | "conflict"; note: string; overlap?: string;
};

export function nearestPitch(reference: Placement, group: Placement[]) {
  let nearest: { id: number; distance: number } | undefined;
  for (const item of group) {
    if (item.source.id === reference.source.id) continue;
    const distance = Math.hypot(item.hole.u - reference.hole.u, item.hole.v - reference.hole.v);
    if (distance > 1e-8 && (!nearest || distance < nearest.distance)) nearest = { id: item.source.id, distance };
  }
  return nearest;
}

// The opening can intentionally cross an edge. Reject only contours with no material
// on the rectangular face. CAD still determines the final cut on nonrectangular outlines.
export function missesFace(hole: CabinetHole, face: CabinetFace) {
  const [w, h] = dimensionsOf(hole);
  const dx = Math.max(-hole.u, hole.u - face.width);
  const dy = Math.max(-hole.v, hole.v - face.height);
  if (dx >= w / 2 || dy >= h / 2) return true;
  if (hole.type === "rectangle" || hole.type === "profile") return false;
  const radius = Math.min(w, h) / 2;
  return Math.hypot(Math.max(0, dx - w / 2 + radius), Math.max(0, dy - h / 2 + radius)) >= radius;
}

function overlaps(a: CabinetHole, b: CabinetHole) {
  const [aw, ah] = dimensionsOf(a), [bw, bh] = dimensionsOf(b);
  const dx = Math.abs(a.u - b.u), dy = Math.abs(a.v - b.v);
  if (dx >= (aw + bw) / 2 || dy >= (ah + bh) / 2) return false;
  if (a.type === "profile" || b.type === "profile") {
    // Profiles have curved and concave edges. Only flag a proven overlap of centres
    // here; leave the complete contour pass to the existing CAD check.
    return !outlineDistance(a, boardPoint(a), boardPoint(b)) || !outlineDistance(b, boardPoint(b), boardPoint(a));
  }
  const radius = (a.type === "rectangle" ? 0 : Math.min(aw, ah) / 2)
    + (b.type === "rectangle" ? 0 : Math.min(bw, bh) / 2);
  return !radius || Math.hypot(Math.max(0, dx - (aw + bw) / 2 + radius),
    Math.max(0, dy - (ah + bh) / 2 + radius)) < radius - 1e-7;
}

export function placeHoleGroup({ candidates, sourceId, from, to, scale, turn, flip, reverseU = false, face, existing,
  linked = [], checkMaterial = false }: {
  candidates: Candidate[]; sourceId: string; from: Point; to: Point; scale: number; turn: Turn; flip: boolean;
  reverseU?: boolean; face: CabinetFace; existing: CabinetHole[]; linked?: CabinetHole[]; checkMaterial?: boolean;
}): Placement[] {
  const accessoryHoles = linked.filter(hole => hole.face === face.id);
  const boardHoles = [...existing.filter(hole => hole.face === face.id), ...accessoryHoles];
  const result: Placement[] = [];
  const group: CabinetHole[] = [];
  for (const source of candidates) {
    const hole = projectOpening(source, { from, to, scale, turn, flip, reverseU }, face.id, sourceId);
    if (!hole) continue;
    const previous = boardHoles.find(item => sameOpening(hole, item)) ?? group.find(item => sameOpening(hole, item));
    if (previous) {
      result.push({ source, hole: previous, state: "existing", note: previous.id });
      continue;
    }
    const [width, height] = dimensionsOf(hole);
    const geometryIssue = ![width, height, hole.u, hole.v].every(Number.isFinite) || Math.min(width, height) <= 0
      ? "轮廓尺寸或坐标无效。" : "";
    const capacityIssue = existing.length + group.length >= openingCapacity ? openingCapacityMessage : "";
    const accessory = accessoryHoles.find(item => overlaps(hole, item));
    const note = geometryIssue || (checkMaterial && missesFace(hole, face) ? "整孔在板外，请调整基准。" : "")
      || (accessory ? "与配件孔 " + accessory.id + " 重叠，请调整基准。" : "") || capacityIssue;
    // Compound openings may deliberately intersect. Ask for a visual check without
    // dropping either contour. Accessory holes, in contrast, are owned by the assembly.
    const overlap = checkMaterial && !note
      ? boardHoles.find(item => overlaps(hole, item)) ?? group.find(item => overlaps(hole, item)) : undefined;
    result.push({ source, hole, state: note ? "conflict" : "new", note, ...(overlap && { overlap: overlap.id }) });
    if (!note) group.push(hole);
  }
  return result;
}
