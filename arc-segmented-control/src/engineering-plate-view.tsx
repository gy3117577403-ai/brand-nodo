import { WorkbenchTable } from "./workbench-table";
import {useHoleAdjustment} from "./hole-adjustment";
import {FindHole,HoleEditor,HoleQueue} from "./hole-tools";
import {ignored} from "./ae-issues";
import {focusText} from "./hole-policy";
import {useWork} from "./ae-workflow";
import { Copy, Crosshair, LockKeyhole, Maximize2, Minimize2, Pencil, RotateCcw, ScanLine, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import { getHoleImport, type CabinetFace, type CabinetHole, type HoleImportStatus, type ManualDatumReference, type ManualHoleBoard } from "./engineering-api";
import { contourCenter, contourContains, projectPlate, type CabinetMesh } from "./engineering-board-geometry";
import {isPunch} from "./engineering-hole-placement";
import { mirrorDirections } from "./engineering-cabinet-holes";
import { HoleCanvas, HoleOutline, ImportMarker, type CanvasHover } from "./engineering-hole-canvas";
import { boundsOf, compareHoleDatum, datumCorners, dimensionsOf, drawingHoleReference, encloses, holeSizeText, includeOpening, millimetres, outlineDistance, sameOpening,
  shapeNames, type Bounds, type Point } from "./engineering-hole-placement";
import "./engineering-plate-view.css";
import { boardViewPoint, defaultManualDatum, findManualOpeningConflict, manualDatumFrame, nearestPlatePoint, sameManualBoard } from "./engineering-manual-opening";
import { chooseManualDatum, clearManualPoint, hasManualPoint, manualCandidate, manualPoint, manualShape, ManualOpeningPanel, manualReferenceText, newManualOpening,
  placeManualPoint, twoDecimals, type ManualOpeningForm } from "./engineering-manual-opening-panel";

type ApertureSelection = string | number | null;
const centerOf = (hole: CabinetHole): Point => ({ x: hole.u, y: hole.v });
const cutLabels = { through: "完整贯穿", edge: "板边缺口", merged: "相交合并", outside: "无可切材料" };
const coordinateText = (value: number) => value.toFixed(2).replace(/^-0\.00$/, "0.00");
const coordinatePair = (point: Point, axes: [string, string], unit: string) =>
  axes[0] + " " + coordinateText(point.x) + " / " + axes[1] + " " + coordinateText(point.y) + " " + unit;
const xy = (point: Point) => point.x + " " + -point.y;
const outlinePath = (points: Point[], display: (point: Point) => Point, close = true) =>
  "M " + points.map(point => xy(display(point))).join(" L ") + (close ? " Z" : "");

function PlateMeasurements({ face, reverse, point, showPointLines, zoom, caption }: {
  zoom:number; caption?:string;
  face: CabinetFace; reverse: boolean; point: Point | null; showPointLines: boolean;
}) {
  const { width, height } = face;
  const offset = Math.max(width, height) * .044;
  const fontSize = offset * (zoom>1.6 ? .8 : .52) / Math.max(1,zoom);
  const tick = offset * .18;
  const top = -height - offset;
  const side = width + offset;
  const origin = reverse ? width : 0;
  const direction = reverse ? -1 : 1;
  const axisY = offset * .56;
  const axisX = origin - direction * offset * .52;
  const leg = offset * .62;
  const value = point && { u: reverse ? width - point.x : point.x, v: point.y };
  return <g className="eng-plate-measurement" fontSize={fontSize}>
    <path className="eng-plate-dimension-line" vectorEffect="non-scaling-stroke" d={
      `M 0 ${-height} V ${top - tick} M ${width} ${-height} V ${top - tick} M 0 ${top} H ${width} `
      + `M ${width} 0 H ${side + tick} M ${width} ${-height} H ${side + tick} M ${side} 0 V ${-height}`
    } />
    <path className="eng-plate-tick" vectorEffect="non-scaling-stroke" d={
      `M ${-tick} ${top + tick} l ${2 * tick} ${-2 * tick} M ${width - tick} ${top + tick} l ${2 * tick} ${-2 * tick} `
      + `M ${side - tick} ${tick} l ${2 * tick} ${-2 * tick} M ${side - tick} ${-height + tick} l ${2 * tick} ${-2 * tick}`
    } />
    <text x={width / 2} y={top - tick * 1.5} textAnchor="middle">{millimetres(width)} mm</text>
    <text x={side + fontSize} y={-height / 2} textAnchor="middle"
      transform={`rotate(-90 ${side + fontSize} ${-height / 2})`}>{millimetres(height)} mm</text>
    <path className="eng-plate-axis" vectorEffect="non-scaling-stroke" d={
      `M ${axisX} ${axisY - leg} v ${leg} h ${direction * leg} `
      + `m ${-direction * tick} ${-tick} l ${direction * tick} ${tick} l ${-direction * tick} ${tick} `
      + `M ${axisX - tick} ${axisY - leg + tick} l ${tick} ${-tick} l ${tick} ${tick}`
    } />
    <text x={axisX} y={axisY + fontSize * .75} textAnchor="middle">0</text>
    <text x={axisX + direction * (leg + fontSize * .5)} y={axisY + fontSize * .35} textAnchor="middle">U</text>
    <text x={axisX} y={axisY - leg - fontSize * .25} textAnchor="middle">V</text>
    {point && value && <g className="eng-plate-center-lines">
      {showPointLines && <>
        <path vectorEffect="non-scaling-stroke" d={`M ${point.x} 0 V ${-point.y} H ${origin}`} />
        {value.u!==0&&(zoom<=1.6||Math.abs(value.u)>fontSize*7) && <text x={(point.x + origin) / 2} y={-point.y - fontSize * .36} textAnchor="middle">
          U {millimetres(value.u)}
        </text>}
        {value.v!==0&&(zoom<=1.6||Math.abs(value.v)>fontSize*7) && <text x={point.x + fontSize * .46} y={-point.y / 2}>V {millimetres(value.v)}</text>}
      </>}
      {caption&&zoom>1.6&&<text x={point.x+fontSize*2.5} y={-point.y-fontSize*2.5} textAnchor="middle" fontWeight="600">
        {caption}
      </text>}
      <ImportMarker point={point} state="datum" size={fontSize * .42} />
    </g>}
  </g>;
}

function PlateCoordinateComparison({ project, hole, boardHoles, point }: {
  project: string; hole?: CabinetHole; boardHoles: CabinetHole[]; point: Point;
}) {
  const sourceId = hole?.sourceId;
  const [status, setStatus] = useState<HoleImportStatus | "unavailable" | null>(null);
  useEffect(() => {
    if (!sourceId) return;
    const request = new AbortController();
    getHoleImport(project, sourceId, request.signal).then(result => {
      if (!request.signal.aborted) setStatus(result);
    }, () => {
      if (!request.signal.aborted) setStatus("unavailable");
    });
    return () => request.abort();
  }, [project, sourceId]);
  const source = status && status !== "unavailable" && status.state === "ready" ? status : null;
  const reference = useMemo(() => source && hole && drawingHoleReference(source.geometry, hole, boardHoles),
    [source, hole, boardHoles]);
  const datum = reference && reference.datum;
  const comparison = hole && reference && datum ? compareHoleDatum(hole, reference.center, datum) : null;
  const unit = source?.geometry.image ? "像素" : source?.geometry.unit === "inch" ? "英寸" : source?.geometry.unit || "图纸单位";
  const message = !sourceId ? "无关联原图" : status === null ? "读取原图…" : !source ? "原图暂不可读" : "基准待核对";
  const details = [
    ["板面孔中心", coordinatePair(point, ["U", "V"], "mm")],
    ...(source ? [["原图文件", source.name]] : []),
    ...(reference ? [["原图孔中心", coordinatePair(reference.center, ["X", "Y"], unit)]] : []),
    ...(datum ? [
      [reference?.recovered ? "原图等效基点" : "原图基点", coordinatePair(datum.from, ["X", "Y"], unit)],
      ["板面基点", coordinatePair(datum.to, ["U", "V"], "mm")],
      ["换算比例", new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 6, useGrouping: false }).format(datum.scale) + " mm / " + unit],
      ...(!reference?.recovered ? [
        ["对齐方向", ["旋转 " + datum.turn + "°", datum.flip && "左右翻转", datum.reverseU && "板面 U 轴换向"]
          .filter(Boolean).join(" · ")],
      ] : []),
    ] : []),
  ];
  return <div className="eng-plate-comparison">
    {comparison && datum ? <>
      <div className="eng-plate-comparison-caption">
        {reference?.recovered ? "按孔组换算 · 板面原点" : "原图" + (datum.sourceCorner ?? "选定点") + " → 板面" + (datum.targetCorner ?? "选定点")}
      </div>
      <WorkbenchTable aria-label="同基准坐标对照">
        <thead><tr><th scope="col">毫米</th><th scope="col">U</th><th scope="col">V</th></tr></thead>
        <tbody>{([
          ["原图换算", comparison.expected], ["实际落孔", comparison.actual], ["偏差", comparison.difference],
        ] as const).map(([label, value]) => <tr key={label}>
          <th scope="row">{label}</th><td>{coordinateText(value.x)}</td><td>{coordinateText(value.y)}</td>
        </tr>)}</tbody>
      </WorkbenchTable>
    </> : <>
      <dl className="eng-plate-center-values">
        <div><dt>中心 U</dt><dd>{coordinateText(point.x)} <small>mm</small></dd></div>
        <div><dt>中心 V</dt><dd>{coordinateText(point.y)} <small>mm</small></dd></div>
      </dl>
      {!hole?.manualPlacement && <p>{message}</p>}
    </>}
    {source && <details className="eng-plate-datum-details">
      <summary>基准详情</summary>
      <dl>{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>}
  </div>;
}

export function CabinetPlateView({ project, mesh, face, name, revision, board, holes, archivedHoles, archivedLocks, linked, editable, onRemove, undo, onUndo,
  manual, onManual, onSaveManual, canUndoManual, onUndoManual }: {
  project: string;
  mesh: CabinetMesh;
  face: CabinetFace;
  name: string;
  revision: string;
  board: ManualHoleBoard;
  holes: CabinetHole[];
  archivedHoles: CabinetHole[];
  archivedLocks: CabinetHole[];
  linked: ReadonlySet<string>;
  editable: boolean;
  onRemove: (ids: string[]) => boolean;
  undo?: { name: string; count: number };
  onUndo: () => void;
  manual?: ManualOpeningForm;
  onManual: (form?: ManualOpeningForm) => void;
  onSaveManual: (hole: CabinetHole) => string | undefined;
  canUndoManual: boolean;
  onUndoManual: () => void;
}) {
  const surface = useMemo(() => projectPlate(mesh, face), [mesh, face]);
  const cuts = useMemo(() => new Map((mesh.parts.find(part => part.id === face.part)?.holes ?? [])
    .map(cut => [cut.id, cut])), [mesh, face.part]);
  const reverse = board.reverseU;
  const real = (point: Point) => boardViewPoint(point, board);
  const [inspection, inspect] = useState<ApertureSelection>(null);
  const [coincident, setCoincident] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [selectionIssue, setSelectionIssue] = useState("");
  const [focusArea, focusOn] = useState<Bounds | null>(null);
  const [pickingDatum, setPickingDatum] = useState(false);
  const material = useMemo(() => {
    if (!surface) return null;
    const screen = (point: Point) => reverse ? { x: face.width - point.x, y: point.y } : point;
    return {
      area: surface.triangles.map(triangle => outlinePath(triangle, screen)).join(" "),
      edge: surface.boundary.map(segment => outlinePath(segment, screen, false)).join(" "),
    };
  }, [surface, face.width, reverse]);
  const [shelved,shelve]=useState(false);
  const activeManual = editable&&!shelved ? manual : undefined;
  useEffect(()=>{if(!manual)shelve(false);},[!!manual]);
  const work=useWork();
  const inspected = holes.find(hole => hole.id === inspection);
  const flow=work?.flow;
  const adjust=useHoleAdjustment(flow,project,board,inspected,editable&&!activeManual&&!batch&&!!inspected&&!linked.has(inspected.id));
  const paused=flow?.paused;
  const current=work?.issues.find(q=>q.point===inspection&&q.finding&&q.finding.key===work.fixing?.finding?.key)
    ??work?.issues.find(q=>q.point===inspection&&q.finding&&!ignored(q))??work?.issues.find(q=>q.point===inspection&&q.finding);
  const related=current?.finding?.at;
  const [hoverTip,hint]=useState("");
  const [focused, setFocused] = useState(false);
  const cursor = useRef<HTMLSpanElement>(null);
  const studio = useRef<HTMLDivElement>(null);
  const focusLabel = focused ? "退出专注模式" : "专注模式";
  useEffect(() => {
    if (!focused || activeManual || batch || adjust.open || confirming || work?.fixing) return;
    function exitFocus(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || !studio.current?.getClientRects().length
        || document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      setFocused(false);
    }
    window.addEventListener("keydown", exitFocus);
    return () => window.removeEventListener("keydown", exitFocus);
  }, [focused, activeManual, batch, adjust.open, confirming, work?.fixing]);
  const marks=new Map<string,string>();
  for(const q of work?.issues??[]){
    if(!q.point||q.go!=="board"||flow?.layer==="off"||ignored(q)&&flow?.layer!=="all")continue;
    if(!marks.has(q.point))marks.set(q.point,ignored(q)?"ignored":q.level==="建议"?"advice":q.finding?"risk":"invalid");
  }
  useEffect(()=>{
    const q=work?.next;
    if(!surface||q?.go!=="board"||q.face&&q.face!==face.id)return;
    const target=holes.find(h=>h.id===q.point);
    if(q.point&&!target){
      if(flow?.busy)return;
      setSelectionIssue("未找到 "+q.point+"，可返回清单复查板面。");
    }
    if(target){
      if(activeManual)shelve(true);
      if(batch)leaveBatch();
      setSelectionIssue("");setCoincident([]);inspect(target.id);locate(target,q.finding?.at);
    }
    work?.ready();
  },[work?.next,face.id,holes.length,surface,flow?.busy]);
  const archived = useMemo(() => archivedHoles.filter(hole => hole.face === face.id), [archivedHoles, face.id]);
  const originalOpenings = useMemo(() => surface?.openings.filter(contour =>
    !archived.some(hole => contourContains(contour, centerOf(hole)))) ?? [], [surface, archived]);
  const candidate = useMemo(() => activeManual && manualCandidate(activeManual, face.id, board), [activeManual, face.id, board]);
  const conflict = useMemo(() => candidate && findManualOpeningConflict(candidate, holes.filter(h=>!paused?.has(h.id)), originalOpenings), [candidate, holes, originalOpenings]);
  if (!surface || !material) {
    return <div className="eng-plate-empty" role="status">此版暂缺 {name} 的二维加工面。</div>;
  }
  function matchedCut(hole: CabinetHole) {
    return archived.some(item => item.id === hole.id && sameOpening(item, hole, 0)) ? cuts.get(hole.id) : undefined;
  }
  // A moved lock keeps its ID. Fill its previous cut before drawing the current read-only group.
  const removed = archived.filter(hole => (!linked.has(hole.id) || archivedLocks.includes(hole))
    && !holes.some(kept => !paused?.has(kept.id)&&hole.id === kept.id && sameOpening(hole, kept, 0)));
  const available = holes.filter(hole => !linked.has(hole.id));
  const punchHoles=available.filter(h=>isPunch(h));
  const activeBatch = editable && !activeManual && batch;
  const selectedIds = available.filter(hole => selected.includes(hole.id)).map(hole => hole.id);
  const editingHole = activeManual?.editing ? holes.find(hole => hole.id === activeManual.editing) : undefined;
  const needsReview = available.filter(hole => hole.manualPlacement && !sameManualBoard(hole.manualPlacement.board, board));
  const proposedBounds = candidate && boundsOf(candidate, centerOf(candidate));
  const onEdge = proposedBounds && (proposedBounds.left <= 0 || proposedBounds.bottom <= 0
    || proposedBounds.right >= face.width || proposedBounds.top >= face.height);
  const entirelyOutside = proposedBounds && (proposedBounds.right <= 0 || proposedBounds.top <= 0
    || proposedBounds.left >= face.width || proposedBounds.bottom >= face.height);
  const useArchivedGroup = inspected && archived.some(hole =>
    hole.id === inspected.id && hole.sourceId === inspected.sourceId && sameOpening(hole, inspected, 0));
  const cut = inspected && !paused?.has(inspected.id)&&matchedCut(inspected) || undefined;
  const original = typeof inspection === "number" ? originalOpenings[inspection] : undefined;
  const point = inspected ? centerOf(inspected) : original ? contourCenter(original) : null;
  const locked = Boolean(original || (inspected && linked.has(inspected.id)));
  const canRemove = editable && !locked && Boolean(inspected);
  const annotationSpace = Math.max(face.width, face.height) * .03;
  const bounds = holes.reduce((area, hole) => includeOpening(area, hole, real(centerOf(hole))),
    { left: -annotationSpace, right: face.width + annotationSpace, bottom: -annotationSpace, top: face.height + annotationSpace });
  const axisText = (board.doorHinge === "right" && face.id!=="inner" ? mirrorDirections(face.axes) : face.axes).replace(/；/g, " · ");
  const corners = datumCorners({ left: 0, right: face.width, bottom: 0, top: face.height });

  function nearCorner(point: Point, radius: number) {
    let nearest: (typeof corners)[number] | undefined;
    let distance = radius;
    for (const corner of corners) {
      const gap = Math.hypot(corner.point.x - point.x, corner.point.y - point.y);
      if (gap <= distance) { nearest = corner; distance = gap; }
    }
    return nearest;
  }

  function freeDatum(point: Point, radius: number): ManualDatumReference {
    const local = real(point);
    const snapped = nearestPlatePoint(local, surface?.boundary ?? [], radius);
    return { kind: "point", u: snapped === local ? Number(twoDecimals(local.x)) : snapped.x,
      v: snapped === local ? Number(twoDecimals(local.y)) : snapped.y };
  }

  function selectDatum(reference: ManualDatumReference) {
    if (!activeManual) return;
    setPickingDatum(false);
    setSelectionIssue("");
    onManual(chooseManualDatum(activeManual, board, reference));
  }

  function toggle(id: string) {
    setSelected(before => before.includes(id) ? before.filter(key => key !== id) : [...before, id]);
  }

  function pick(displayPoint: Point, tolerance: number) {
    if(adjust.open)return;
    const local = real(displayPoint);
    if (activeManual) {
      const corner = nearCorner(displayPoint, tolerance);
      if (corner) { selectDatum({ kind: "corner", corner: corner.label }); return; }
      if (pickingDatum) { selectDatum(freeDatum(displayPoint, tolerance)); return; }
      setSelectionIssue("");
      onManual(placeManualPoint(activeManual, board, { x: Number(twoDecimals(local.x)), y: Number(twoDecimals(local.y)) }));
      return;
    }
    const hits = holes.map(hole => ({ hole, distance: outlineDistance(hole, centerOf(hole), local),
      toCenter: Math.hypot(hole.u - local.x, hole.v - local.y) })).filter(item => item.distance <= tolerance / 2)
      .sort((a, b) => a.distance - b.distance || a.toCenter - b.toCenter);
    const hit = hits[0]?.hole;
    setSelectionIssue("");
    if (activeBatch) {
      if (hit && !linked.has(hit.id)) toggle(hit.id);
      return;
    }
    const originalIndex = originalOpenings.findIndex(contour => contourContains(contour, local));
    setCoincident(hits.filter(item => item.distance === 0).map(item => item.hole.id));
    inspect(hit?.id ?? (originalIndex >= 0 ? originalIndex : null));
    if(work){
      const next=hit&&work.issues.find(q=>q.point===hit.id&&q.go==="board"&&!ignored(q));
      if(next||work.fixing?.go==="board")work.track(next);
    }
  }

  function boxSelect(box: Bounds) {
    const boxPoints = [real({ x: box.left, y: box.bottom }), real({ x: box.right, y: box.top })];
    const local = { left: Math.min(boxPoints[0].x, boxPoints[1].x), right: Math.max(boxPoints[0].x, boxPoints[1].x),
      bottom: box.bottom, top: box.top };
    const ids = available.filter(hole => encloses(local, boundsOf(hole, centerOf(hole)))).map(hole => hole.id);
    setSelected(previous => [...new Set([...previous, ...ids])]);
    setSelectionIssue("");
  }

  function leaveBatch() {
    setBatch(false);
    setSelected([]);
    setConfirming(false);
    setSelectionIssue("");
  }

  function remove(ids: string[]) {
    if (!onRemove(ids)) {
      setConfirming(false);
      setSelectionIssue("孔位已更新，请重新选择。");
      return;
    }
    inspect(null);
    setCoincident([]);
    leaveBatch();
  }

  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if(adjust.open)return;
    if (event.key === "Escape") {
      if (activeManual || activeBatch) event.stopPropagation();
      if (activeManual) cancelManual();
      else if (activeBatch) leaveBatch();
      else if (!focused) inspect(null);
      return;
    }
    if (activeManual) return;
    if (event.key === " " && activeBatch && inspected && !linked.has(inspected.id)) {
      event.preventDefault();
      toggle(inspected.id);
      return;
    }
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const list: ApertureSelection[] = activeBatch ? available.map(hole => hole.id)
      : [...holes.map(hole => hole.id), ...originalOpenings.map((_, index) => index)];
    if (!list.length) return;
    event.preventDefault();
    const position = list.indexOf(inspection);
    const step = event.key === "ArrowRight" ? 1 : -1;
    inspect(list[position < 0 ? (step === 1 ? 0 : list.length - 1) : (position + step + list.length) % list.length]);
  }

  function cancelManual() {
    if (!activeManual) return;
    if (pickingDatum) { setPickingDatum(false); return; }
    setSelectionIssue("");
    onManual(hasManualPoint(activeManual) && !activeManual.editing ? clearManualPoint(activeManual) : undefined);
  }

  function beginManual(hole?: CabinetHole, edit = false) {
    leaveBatch();
    inspect(null);
    setCoincident([]);
    setPickingDatum(false);
    shelve(false);
    onManual(newManualOpening(hole, edit, !hole?.manualPlacement || sameManualBoard(hole.manualPlacement.board, board)));
  }

  function closeManual() {
    setPickingDatum(false);
    setSelectionIssue("");
    onManual(undefined);
  }

  function commitManual() {
    if (!candidate || !activeManual || conflict?.duplicate || pickingDatum) return;
    const id = onSaveManual(candidate);
    if(id&&activeManual.editing)flow?.changed();
    if (!id) {
      work?.error(name+" · 孔位尚未添加，请核对当前板面和草稿状态。");
      setSelectionIssue("孔位尚未添加，请核对当前板面和草稿状态。");
      return;
    }
    setSelectionIssue("");
    if (activeManual.editing) {
      closeManual();
      inspect(id);
    } else onManual(clearManualPoint(activeManual));
  }

  function locate(hole: CabinetHole,other?:[number,number]) {
    const center = real(centerOf(hole));
    const extent = boundsOf(hole, center);
    const adjacent=other&&real({x:other[0],y:other[1]});
    if(adjacent&&Math.hypot(adjacent.x-center.x,adjacent.y-center.y)<Math.max(face.width,face.height)*.35){
      extent.left=Math.min(extent.left,adjacent.x);extent.right=Math.max(extent.right,adjacent.x);
      extent.bottom=Math.min(extent.bottom,adjacent.y);extent.top=Math.max(extent.top,adjacent.y);
    }
    const space = Math.max(15, Math.max(face.width, face.height) / 20);
    focusOn({ left: extent.left - space, right: extent.right + space, bottom: extent.bottom - space, top: extent.top + space });
  }

  const guides = activeManual?.mode === "edges" ? activeManual.edges : undefined;
  const proposedPoint = activeManual && manualPoint(activeManual, board);
  const position = proposedPoint && real(proposedPoint);
  const selectedSideX = guides?.horizontal.from === "right" ? face.width : 0;
  const selectedSideY = guides?.vertical.from === "top" ? face.height : 0;
  const edgeDimensions = candidate?.manualPlacement?.edges;
  const [candidateWidth, candidateHeight] = candidate ? dimensionsOf(candidate) : [0, 0];
  const selectedReference = activeManual?.mode === "datum" ? activeManual.reference ?? defaultManualDatum(board) : defaultManualDatum(board);
  const datumOrigin = real(manualDatumFrame(board, selectedReference).origin);
  const markerSize = Math.max(face.width, face.height) * .012;
  const floatingShape = activeManual && !position && !pickingDatum && manualShape(activeManual);

  function datumMarker(reference: ManualDatumReference, mark: Point, preview: boolean, size: number) {
    const label = reference.kind === "corner" ? reference.corner + "角基点" : "自选基点";
    const left = mark.x < face.width / 2;
    const upper = mark.y > face.height / 2;
    return <g className="eng-manual-datum-marker" data-manual-datum={label} data-datum-preview={preview || undefined}>
      <ImportMarker point={mark} state={preview ? "manual-datum-preview" : "manual-datum"} size={size} />
      <text x={mark.x + (left ? 1 : -1) * size * 1.5} y={-mark.y + (upper ? 2.2 : -1.2) * size}
        textAnchor={left ? "start" : "end"} fontSize={size * 1.55}>{label}</text>
    </g>;
  }

  function renderManualHover(hover: CanvasHover | null, zoom: number) {
    const corner = hover && nearCorner(hover.point, hover.radius);
    const hoveredReference = corner ? { kind: "corner" as const, corner: corner.label }
      : pickingDatum && hover ? freeDatum(hover.point, hover.radius) : undefined;
    const hoveredOrigin = hoveredReference && real(manualDatumFrame(board, hoveredReference).origin);
    const floatingPoint = hover?.point ?? { x: face.width / 2, y: face.height / 2 };
    const size = markerSize / zoom;
    return <g className="eng-manual-datum-marks" aria-hidden="true">
      {corners.map(corner => <circle key={corner.label} data-manual-corner={corner.label} cx={corner.point.x} cy={-corner.point.y}
        r={size * .53} vectorEffect="non-scaling-stroke" />)}
      {floatingShape && !hoveredReference && <HoleOutline shape={floatingShape} point={floatingPoint} reverseU={reverse} state="plate-manual-hover" />}
      {(!hoveredOrigin || hoveredOrigin.x !== datumOrigin.x || hoveredOrigin.y !== datumOrigin.y) &&
        datumMarker(selectedReference, datumOrigin, false, size)}
      {hover && hoveredOrigin && hoveredReference && datumMarker(hoveredReference, hoveredOrigin, true, hover.radius * .65)}
    </g>;
  }

  function readCursor(p: Point | null, radius: number) {
    const local = p && real(p);
    // The cursor is already sampled once per frame by HoleCanvas. Keep the mesh out of that render loop.
    if (cursor.current) cursor.current.textContent = local && local.x >= 0 && local.x <= face.width && local.y >= 0 && local.y <= face.height
      ? coordinatePair(local, ["U", "V"], "mm") : "";
    const hit = local && !activeManual && !activeBatch && !adjust.open
      && holes.find(h => outlineDistance(h, centerOf(h), local) <= radius / 2);
    hint(hit ? [focusText(hit), paused?.has(hit.id) ? "停用" : work?.issues.find(q => q.point === hit.id)?.title]
      .filter(Boolean).join(" · ") : "");
  }

  function keepFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!focused || event.key !== "Tab" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button,input,select,textarea,[tabindex]"))
      .filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
    const first = items[0], last = items[items.length - 1];
    if (first && (event.shiftKey ? event.target === first : event.target === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  const tools = (
    <div className="eng-plate-tools">
      {!activeBatch&&!adjust.open&&<FindHole/>}
      {shelved&&manual&&<Button size="sm" variant="secondary" onClick={()=>{shelve(false);flow?.exit();}}>继续手动开孔</Button>}
      {editable && !activeBatch && !adjust.open&&!(manual&&shelved)&&<Button size="sm" variant={activeManual ? "primary" : "secondary"}
        aria-pressed={Boolean(activeManual)} onClick={() => activeManual ? closeManual() : beginManual()}>
        <Crosshair size={15} aria-hidden="true" />手动开孔
      </Button>}
      {editable && !activeBatch && !activeManual && !adjust.open && punchHoles.length>0 &&
        <Button size="sm" variant="secondary" title="选择本板所有可编辑的 Ø1.5 mm 通孔，点击孔可排除"
          onClick={()=>{inspect(null);setSelectionIssue("");setBatch(true);setSelected(punchHoles.map(h=>h.id));}}>
          选取样冲点 · {punchHoles.length}
        </Button>}
      {editable && !activeBatch && !activeManual && needsReview[0] && <Button size="sm" variant="secondary"
        onClick={() => beginManual(needsReview[0], true)}>核对本板 {needsReview.length} 孔</Button>}
      {editable && !activeBatch && canUndoManual && <Button size="sm" variant="ghost" onClick={onUndoManual}>
        <RotateCcw size={14} aria-hidden="true" />撤销手动开孔
      </Button>}
      {activeBatch && <span role="status">已选 <strong>{selectedIds.length}</strong> 孔</span>}
      {undo && !activeBatch && !activeManual && <Button size="sm" variant="secondary" onClick={onUndo} disabled={!editable}>
        <RotateCcw size={14} aria-hidden="true" />撤销删除
      </Button>}
      {activeBatch ? <>
        <Button size="sm" variant="secondary" onClick={() => setSelected(available.map(hole => hole.id))}>全选本板</Button>
        <Button size="sm" variant="ghost" onClick={leaveBatch}>取消</Button>
        {selectedIds.some(id=>!paused?.has(id))&&<Button size="sm" variant="secondary" onClick={()=>{flow?.pause(selectedIds);leaveBatch();}}>停用所选</Button>}
        {selectedIds.some(id=>paused?.has(id))&&<Button size="sm" variant="secondary" onClick={()=>{flow?.pause(selectedIds,false);leaveBatch();}}>恢复所选</Button>}
        <Button size="sm" variant="danger" disabled={!selectedIds.length} onClick={() => setConfirming(true)}>
          删除所选 {selectedIds.length} 孔
        </Button>
      </> : editable && !activeManual && available.length > 0 && <Button size="sm" variant="secondary"
        onClick={() => { inspect(null); setSelectionIssue(""); setBatch(true); }}>
        <ScanLine size={15} aria-hidden="true" />批量操作
      </Button>}
      <Button type="button" variant="secondary" size="sm" aria-label={focusLabel} aria-pressed={focused}
        title={focused ? "退出专注模式 · Esc" : "专注模式 · 双击空白处"} onClick={() => setFocused(value => !value)}>
        {focused ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
      </Button>
    </div>
  );

  return <div className="eng-plate-studio" ref={studio} data-focus={focused || undefined} onKeyDown={keepFocus}>
    <div className="eng-plate-drawing" data-manual={Boolean(activeManual) || undefined}>
      <div className="eng-plate-surface">
        {tools}
        <HoleCanvas label="二维板面画布" bounds={bounds} onPoint={pick} onBox={activeBatch ? boxSelect : undefined}
          overlay={zoom=><PlateMeasurements face={face} reverse={reverse} zoom={zoom} caption={!activeManual?inspected?.id:undefined}
            point={position ?? (!activeManual && point ? real(point) : null)}
            showPointLines={!position || (!guides && activeManual?.mode !== "datum")}/>}
          onMovePoint={adjust.open?adjust.drag:undefined}
          onEditPoint={!activeManual && !activeBatch && !adjust.open ? (p, r) => {
            const local = real(p);
            const near = (h: CabinetHole) => outlineDistance(h, centerOf(h), local) <= r / 2;
            const target = editable && available.find(near);
            if (target) { inspect(target.id); adjust.start(target); }
            else if (!holes.some(near) && !originalOpenings.some(loop => contourContains(loop, local))) setFocused(value => !value);
          } : undefined}
          onHover={readCursor}
          renderHover={activeManual ? renderManualHover : undefined}
          fitText="适应板面" wheelZoom="pointer" focusArea={focusArea} onKeyDown={keyboard}>
          <path className="eng-plate-material" d={material.area} />
          <path className="eng-plate-edge" d={material.edge} vectorEffect="non-scaling-stroke" />
          {removed.map(hole => {
            const contour = surface.openings.find(loop => contourContains(loop, centerOf(hole)));
            return contour ? <path key={hole.id} className="eng-plate-restored" d={outlinePath(contour, real)}
              vectorEffect="non-scaling-stroke" />
              : <HoleOutline key={hole.id} shape={hole} point={real(centerOf(hole))} reverseU={reverse} state="plate-restored" />;
          })}
          {holes.map(hole => {
            const state = matchedCut(hole)?.cutStatus;
            const focused = selectedIds.includes(hole.id) || inspected?.id === hole.id;
            if (editingHole?.id === hole.id && candidate) return <HoleOutline key={hole.id} shape={hole}
              point={real(centerOf(hole))} reverseU={reverse} state="plate-manual-reference" />;
            const contour = state && state !== "through";
            return <HoleOutline key={hole.id} shape={hole} point={real(centerOf(hole))} reverseU={reverse} holeId={hole.id}
              state={paused?.has(hole.id)?"hr-disabled":contour ? (focused ? "plate-contour-selected" : "plate-contour")
                : focused ? "plate-selected" : linked.has(hole.id) ? "plate-locked"
                : needsReview.some(item => item.id === hole.id) && editable ? "plate-manual-review"
                : hole.manualPlacement && !matchedCut(hole) ? "plate-manual-draft" : "plate-hole"} />;
          })}
          <g fill="none" pointerEvents="none" aria-label="样冲点 Ø1.5 通孔">
            {holes.filter(h=>isPunch(h)).map(h=>{
              const p=real(centerOf(h)), r=Math.max(1.2,Math.min(4,face.width/185));
              return <path key={h.id} data-punch={h.id} stroke={selectedIds.includes(h.id)||inspection===h.id?"var(--accent)":"#8747ce"}
                strokeWidth={1.5} vectorEffect="non-scaling-stroke" d={`M${p.x-r} ${-p.y}h${r*2} M${p.x} ${-p.y-r}v${r*2}`}/>;
            })}
          </g>
          <g className="hr-marks" pointerEvents="none">
            {holes.map(h=>{
              const tag=h.id===inspection?"selected":marks.get(h.id);
              if(!tag)return null;
              const p=real(centerOf(h)),r=Math.max(...dimensionsOf(h))/2;
              const ring=r+Math.max(1.2,Math.min(3,r*.35));
              return <g key={h.id} data-mark={tag} data-point={h.id}>
                <HoleOutline shape={h} point={p} reverseU={reverse} state="hr-highlight"/>
                <circle cx={p.x} cy={-p.y} r={ring}/>
                {tag==="selected"&&<path d={`M ${p.x-ring*1.32} ${-p.y}h ${ring*.42} M ${p.x+ring*1.32} ${-p.y}h ${-ring*.42} M ${p.x} ${-p.y-ring*1.32}v ${ring*.42} M ${p.x} ${-p.y+ring*1.32}v ${-ring*.42}`}/>}
              </g>;
            })}
            {related&&point&&<g data-mark="related">
              <line x1={real(point).x} y1={-point.y} x2={real({x:related[0],y:related[1]}).x} y2={-related[1]}/>
              <circle cx={real({x:related[0],y:related[1]}).x} cy={-related[1]} r={2.4}/>
            </g>}
            {adjust.ghosts.map(h=><HoleOutline key={h.id} shape={h} point={real(centerOf(h))} reverseU={reverse} state="hr-proposed"/>)}
          </g>
          {original && <path className="eng-plate-original-selection" d={outlinePath(original, real)} vectorEffect="non-scaling-stroke" />}
          {guides && <g className="eng-manual-guides" aria-hidden="true">
            <path data-manual-edge={guides.horizontal.from} d={`M ${selectedSideX} 0 V ${-face.height}`} />
            <path data-manual-edge={guides.vertical.from} d={`M 0 ${-selectedSideY} H ${face.width}`} />
            {position && edgeDimensions && <>
              <path className="eng-manual-measure" d={`M ${selectedSideX} ${-position.y} H ${position.x +
                (edgeDimensions.horizontal.to === "edge" ? (selectedSideX === 0 ? -1 : 1) * candidateWidth / 2 : 0)}`} />
              <path className="eng-manual-measure" d={`M ${position.x} ${-selectedSideY} V ${-position.y -
                (edgeDimensions.vertical.to === "edge" ? (selectedSideY === 0 ? -1 : 1) * candidateHeight / 2 : 0)}`} />
            </>}
          </g>}
          {candidate && position && <HoleOutline shape={candidate} point={position} reverseU={reverse} state="plate-manual-preview" />}
          {position && activeManual?.mode === "datum" && <g className="eng-manual-datum-marks" aria-hidden="true">
            <path className="eng-manual-datum-offset" vectorEffect="non-scaling-stroke"
              d={`M ${datumOrigin.x} ${-datumOrigin.y} H ${position.x} V ${-position.y}`} />
          </g>}
        </HoleCanvas>
        {!activeManual&&!activeBatch&&<HoleQueue/>}
        <div className="eng-plate-footer">
          {selectionIssue && !activeManual && <span role="alert">{selectionIssue}</span>}
          {activeBatch && <span>拖框选择，单击可补选或取消</span>}
          {undo && !activeBatch && <span role="status">{undo.name} · 已删 {undo.count} 孔</span>}
          {hoverTip && !activeManual && !activeBatch && !adjust.open && <span className="hr-hover">{hoverTip}</span>}
          <span ref={cursor} className="eng-plate-cursor" aria-label="板面坐标" />
          <span className="eng-plate-axes">{axisText}</span>
        </div>
      </div>
      {activeManual && <ManualOpeningPanel board={board} boardName={name} revision={revision} form={activeManual}
        candidate={candidate} original={editingHole} requiresReview={Boolean(editingHole && needsReview.includes(editingHole))}
        pickingDatum={pickingDatum} onDatumPick={() => setPickingDatum(!pickingDatum)}
        onCorner={corner => selectDatum({ kind: "corner", corner })}
        onChange={form => { setSelectionIssue(""); onManual(form); }} onClose={closeManual}
        onEscape={cancelManual} onCommit={commitManual} onLocate={() => { if (candidate) locate(candidate); }}
        blocked={Boolean(conflict?.duplicate)} issue={conflict?.duplicate ? "此处已有相同孔。" : selectionIssue || undefined}>
        {conflict?.duplicate && <Button size="sm" variant="ghost" onClick={() => { if (conflict.duplicate) locate(conflict.duplicate); }}>
          定位已有孔 {conflict.duplicate.id}</Button>}
        {!conflict?.duplicate && conflict?.intersecting && <p className="eng-manual-warning" role="status">与 {conflict.intersecting.id} 的轮廓相交。</p>}
        {conflict?.structure && <p className="eng-manual-warning" role="status">轮廓接触原有结构开口。</p>}
        {onEdge && <p className="eng-manual-warning" role="status">{entirelyOutside ? "轮廓位于板面外。" : "轮廓接触或跨出板边。"}</p>}
      </ManualOpeningPanel>}
      {point && !activeBatch && !activeManual && <aside className="eng-plate-inspector" aria-label="选中孔位" aria-live="polite">
        <div className="eng-plate-inspector-title">
          <strong>{inspected ? inspected.id + " · " + (isPunch(inspected)?"样冲点 Ø1.5":shapeNames[inspected.type]) : "结构开口"}</strong>
          {inspected && <span>{holeSizeText(inspected)}</span>}
        </div>
        {inspected && coincident.length > 1 && coincident.includes(inspected.id) && <Select label="相交孔位" value={inspected.id}
          options={holes.filter(hole => coincident.includes(hole.id)).map(hole => ({ value: hole.id,
            label: hole.id + " · " + shapeNames[hole.type] + " " + holeSizeText(hole) }))} onValueChange={inspect} />}
        {inspected&&<HoleEditor item={inspected} adjust={adjust} editable={canRemove}/>}
        <PlateCoordinateComparison key={inspected?.sourceId ?? "no-source"} project={project} hole={inspected}
          boardHoles={useArchivedGroup ? archived : holes} point={point} />
        {inspected?.manualPlacement && <p className="eng-manual-origin">
          手动补孔{inspected.manualPlacement.copiedFrom ? " · 复制自 " + inspected.manualPlacement.copiedFrom : ""}
          {manualReferenceText(inspected) && <small>{manualReferenceText(inspected)}</small>}
        </p>}
        {cut?.cutStatus && <span className="eng-plate-cut-result">
          {cutLabels[cut.cutStatus]} · 切除 {millimetres(cut.cutArea ?? 0)} mm²
        </span>}
        {locked && <span className="eng-plate-locked"><LockKeyhole size={13} aria-hidden="true" />
          {original ? "只读" : "装配关联 · 只读"}
        </span>}
        {inspected && editable && !adjust.open && !shelved && <div className="eng-manual-actions">
          <Button size="sm" variant="secondary" onClick={() => beginManual(inspected)}><Copy size={14} aria-hidden="true" />复制孔形</Button>
          {canRemove && inspected.manualPlacement && <Button size="sm" variant="secondary" onClick={() => beginManual(inspected, true)}>
            <Pencil size={14} aria-hidden="true" />{needsReview.includes(inspected) ? "核对位置" : "编辑孔位"}
          </Button>}
          {canRemove && <Button size="sm" variant="secondary" className="eng-plate-delete"
            onClick={() => remove([inspected.id])}><Trash2 size={14} aria-hidden="true" />删除此孔</Button>}
        </div>}
      </aside>}
    </div>
    <Dialog open={confirming && activeBatch} onOpenChange={setConfirming}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog"
        title={`删除${name}的 ${selectedIds.length} 个孔位`} description="删除会暂存到工程草稿，可以整批撤销。"
        closeLabel="关闭删孔确认">
        <div className="eng-config-inline">
          <Button variant="secondary" onClick={() => setConfirming(false)}>取消</Button>
          <Button variant="danger" disabled={!selectedIds.length} onClick={() => remove(selectedIds)}>确认删除</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
