import { LockKeyhole, RotateCcw, ScanLine, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { getHoleImport, type CabinetFace, type CabinetHole, type HoleImportStatus } from "./engineering-api";
import { contourCenter, contourContains, projectPlate, type CabinetMesh } from "./engineering-board-geometry";
import { mirrorDirections } from "./engineering-cabinet-holes";
import { HoleCanvas, HoleOutline, ImportMarker } from "./engineering-hole-canvas";
import { boundsOf, compareHoleDatum, drawingHoleReference, encloses, holeSizeText, includeOpening, millimetres, outlineDistance, sameOpening,
  shapeNames, type Bounds, type Point } from "./engineering-hole-placement";
import "./engineering-plate-view.css";

type ApertureSelection = string | number | null;
const centerOf = (hole: CabinetHole): Point => ({ x: hole.u, y: hole.v });
const cutLabels = { through: "完整贯穿", edge: "板边缺口", merged: "相交合并", outside: "无可切材料" };
const coordinateText = (value: number) => value.toFixed(2).replace(/^-0\.00$/, "0.00");
const coordinatePair = (point: Point, axes: [string, string], unit: string) =>
  axes[0] + " " + coordinateText(point.x) + " / " + axes[1] + " " + coordinateText(point.y) + " " + unit;
const xy = (point: Point) => point.x + " " + -point.y;
const outlinePath = (points: Point[], display: (point: Point) => Point, close = true) =>
  "M " + points.map(point => xy(display(point))).join(" L ") + (close ? " Z" : "");

function PlateMeasurements({ face, reverse, point }: { face: CabinetFace; reverse: boolean; point: Point | null }) {
  const { width, height } = face;
  const offset = Math.max(width, height) * .044;
  const fontSize = offset * .52;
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
      <path vectorEffect="non-scaling-stroke" d={`M ${point.x} 0 V ${-point.y} H ${origin}`} />
      {value.u !== 0 && <text x={(point.x + origin) / 2} y={-point.y - fontSize * .36} textAnchor="middle">
        U {millimetres(value.u)}
      </text>}
      {value.v !== 0 && <text x={point.x + fontSize * .46} y={-point.y / 2}>V {millimetres(value.v)}</text>}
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
      <table aria-label="同基准坐标对照">
        <thead><tr><th scope="col">毫米</th><th scope="col">U</th><th scope="col">V</th></tr></thead>
        <tbody>{([
          ["原图换算", comparison.expected], ["实际落孔", comparison.actual], ["偏差", comparison.difference],
        ] as const).map(([label, value]) => <tr key={label}>
          <th scope="row">{label}</th><td>{coordinateText(value.x)}</td><td>{coordinateText(value.y)}</td>
        </tr>)}</tbody>
      </table>
    </> : <>
      <dl className="eng-plate-center-values">
        <div><dt>中心 U</dt><dd>{coordinateText(point.x)} <small>mm</small></dd></div>
        <div><dt>中心 V</dt><dd>{coordinateText(point.y)} <small>mm</small></dd></div>
      </dl>
      <p>{message}</p>
    </>}
    {source && <details className="eng-plate-datum-details">
      <summary>基准详情</summary>
      <dl>{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>}
  </div>;
}

export function CabinetPlateView({ project, mesh, face, name, rightHand, holes, archivedHoles, linked, editable, onRemove, undo, onUndo }: {
  project: string;
  mesh: CabinetMesh;
  face: CabinetFace;
  name: string;
  rightHand: boolean;
  holes: CabinetHole[];
  archivedHoles: CabinetHole[];
  linked: ReadonlySet<string>;
  editable: boolean;
  onRemove: (ids: string[]) => boolean;
  undo?: { name: string; count: number };
  onUndo: () => void;
}) {
  const surface = useMemo(() => projectPlate(mesh, face), [mesh, face]);
  const cuts = useMemo(() => new Map((mesh.parts.find(part => part.id === face.part)?.holes ?? [])
    .map(cut => [cut.id, cut])), [mesh, face.part]);
  const reverse = rightHand && (face.uAxis?.[0] ?? 0) < 0;
  const real = (point: Point): Point => reverse ? { x: face.width - point.x, y: point.y } : point;
  const [inspection, inspect] = useState<ApertureSelection>(null);
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [selectionIssue, setSelectionIssue] = useState("");
  const material = useMemo(() => {
    if (!surface) return null;
    const screen = (point: Point) => reverse ? { x: face.width - point.x, y: point.y } : point;
    return {
      area: surface.triangles.map(triangle => outlinePath(triangle, screen)).join(" "),
      edge: surface.boundary.map(segment => outlinePath(segment, screen, false)).join(" "),
    };
  }, [surface, face.width, reverse]);
  if (!surface || !material) {
    return <div className="eng-plate-empty" role="status">此版暂缺 {name} 的二维加工面。</div>;
  }
  const archived = archivedHoles.filter(hole => hole.face === face.id);
  function matchedCut(hole: CabinetHole) {
    return archived.some(item => item.id === hole.id && sameOpening(item, hole, 0)) ? cuts.get(hole.id) : undefined;
  }
  const originalOpenings = surface.openings.filter(contour =>
    !archived.some(hole => contourContains(contour, centerOf(hole))));
  const removed = archived.filter(hole => !linked.has(hole.id)
    && !holes.some(kept => hole.id === kept.id && sameOpening(hole, kept, 0)));
  const available = holes.filter(hole => !linked.has(hole.id));
  const activeBatch = editable && batch;
  const selectedIds = available.filter(hole => selected.includes(hole.id)).map(hole => hole.id);
  const inspected = holes.find(hole => hole.id === inspection);
  const useArchivedGroup = inspected && archived.some(hole =>
    hole.id === inspected.id && hole.sourceId === inspected.sourceId && sameOpening(hole, inspected, 0));
  const cut = inspected && matchedCut(inspected);
  const original = typeof inspection === "number" ? originalOpenings[inspection] : undefined;
  const point = inspected ? centerOf(inspected) : original ? contourCenter(original) : null;
  const locked = Boolean(original || (inspected && linked.has(inspected.id)));
  const canRemove = editable && !locked && Boolean(inspected);
  const annotationSpace = Math.max(face.width, face.height) * .03;
  const bounds = holes.reduce((area, hole) => includeOpening(area, hole, real(centerOf(hole))),
    { left: -annotationSpace, right: face.width + annotationSpace, bottom: -annotationSpace, top: face.height + annotationSpace });
  const axisText = (rightHand ? mirrorDirections(face.axes) : face.axes).replace(/；/g, " · ");

  function toggle(id: string) {
    setSelected(before => before.includes(id) ? before.filter(key => key !== id) : [...before, id]);
  }

  function pick(displayPoint: Point, tolerance: number) {
    const local = real(displayPoint);
    const hit = holes.map(hole => ({ hole, distance: outlineDistance(hole, centerOf(hole), local) }))
      .filter(item => item.distance <= tolerance / 2).sort((a, b) => a.distance - b.distance)[0]?.hole;
    setSelectionIssue("");
    if (activeBatch) {
      if (hit && !linked.has(hit.id)) toggle(hit.id);
      return;
    }
    const originalIndex = originalOpenings.findIndex(contour => contourContains(contour, local));
    inspect(hit?.id ?? (originalIndex >= 0 ? originalIndex : null));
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
    leaveBatch();
  }

  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === "Escape") {
      if (activeBatch) leaveBatch();
      else inspect(null);
      return;
    }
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

  return <div className="eng-plate-studio">
    <div className="eng-plate-tools">
      {activeBatch && <span role="status">已选 <strong>{selectedIds.length}</strong> 孔</span>}
      {undo && !activeBatch && <Button size="sm" variant="secondary" onClick={onUndo} disabled={!editable}>
        <RotateCcw size={14} aria-hidden="true" />撤销删除
      </Button>}
      {activeBatch ? <>
        <Button size="sm" variant="secondary" onClick={() => setSelected(available.map(hole => hole.id))}>全选本板</Button>
        <Button size="sm" variant="ghost" onClick={leaveBatch}>取消</Button>
        <Button size="sm" variant="danger" disabled={!selectedIds.length} onClick={() => setConfirming(true)}>
          删除所选 {selectedIds.length} 孔
        </Button>
      </> : editable && available.length > 0 && <Button size="sm" variant="secondary"
        onClick={() => { inspect(null); setSelectionIssue(""); setBatch(true); }}>
        <ScanLine size={15} aria-hidden="true" />批量删除
      </Button>}
    </div>
    <div className="eng-plate-drawing">
      <HoleCanvas label="二维板面画布" bounds={bounds} onPoint={pick} onBox={activeBatch ? boxSelect : undefined}
        fitText="适应板面" wheelZoom onKeyDown={keyboard}>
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
          const contour = state && state !== "through";
          return <HoleOutline key={hole.id} shape={hole} point={real(centerOf(hole))} reverseU={reverse} holeId={hole.id}
            state={contour ? (focused ? "plate-contour-selected" : "plate-contour")
              : focused ? "plate-selected" : linked.has(hole.id) ? "plate-locked" : "plate-hole"} />;
        })}
        {original && <path className="eng-plate-original-selection" d={outlinePath(original, real)} vectorEffect="non-scaling-stroke" />}
        <PlateMeasurements face={face} reverse={reverse} point={point && real(point)} />
      </HoleCanvas>
      {point && !activeBatch && <aside className="eng-plate-inspector" aria-label="选中孔位" aria-live="polite">
        <div className="eng-plate-inspector-title">
          <strong>{inspected ? inspected.id + " · " + shapeNames[inspected.type] : "结构开口"}</strong>
          {inspected && <span>{holeSizeText(inspected)}</span>}
        </div>
        <PlateCoordinateComparison key={inspected?.sourceId ?? "no-source"} project={project} hole={inspected}
          boardHoles={useArchivedGroup ? archived : holes} point={point} />
        {cut?.cutStatus && <span className="eng-plate-cut-result">
          {cutLabels[cut.cutStatus]} · 切除 {millimetres(cut.cutArea ?? 0)} mm²
        </span>}
        {locked && <span className="eng-plate-locked"><LockKeyhole size={13} aria-hidden="true" />
          {original ? "只读" : "装配关联 · 只读"}
        </span>}
        {canRemove && inspected && <Button size="sm" variant="secondary" className="eng-plate-delete"
          onClick={() => remove([inspected.id])}><Trash2 size={14} aria-hidden="true" />删除此孔</Button>}
      </aside>}
    </div>
    <div className="eng-plate-footer">
      <span>{axisText}</span>
      {activeBatch && <span>拖框选择，单击可补选或取消</span>}
      {undo && !activeBatch && <span role="status">{undo.name} · 已删 {undo.count} 孔</span>}
      {selectionIssue && <span role="alert">{selectionIssue}</span>}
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
