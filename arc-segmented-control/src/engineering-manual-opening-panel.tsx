import { LocateFixed, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type { CabinetHole, ManualHoleBoard, ManualHoleEdges } from "./engineering-api";
import { holeSizeText, type Point } from "./engineering-hole-placement";
import { holeCenter, holeEdgesFromPoint, holePointFromEdges } from "./engineering-manual-opening";

type ManualShape = { type: "circle"; diameter: number }
  | { type: "rectangle" | "slot"; width: number; height: number }
  | Pick<Extract<CabinetHole, { type: "profile" }>, "type" | "width" | "height" | "contour">;
type EdgeText<T> = Omit<T, "distance"> & { distance: string };
type ManualEdgeText = {
  horizontal: EdgeText<ManualHoleEdges["horizontal"]>;
  vertical: EdgeText<ManualHoleEdges["vertical"]>;
};
export type ManualOpeningForm = {
  type: CabinetHole["type"];
  profile?: Extract<CabinetHole, { type: "profile" }>;
  editing?: string;
  copiedFrom?: string;
  mode: "coordinates" | "edges";
  u: string;
  v: string;
  diameter: string;
  width: string;
  height: string;
  direction: "horizontal" | "vertical";
  edges: ManualEdgeText;
};

const shapes = [{ value: "circle", label: "圆孔" }, { value: "rectangle", label: "矩形孔" }, { value: "slot", label: "长圆孔" }];
const locations = [{ value: "coordinates", label: "板面坐标" }, { value: "edges", label: "按板边定位" }];
const directions = [{ value: "horizontal", label: "横向" }, { value: "vertical", label: "纵向" }];
const endpoints = [{ value: "center", label: "孔心" }, { value: "edge", label: "孔边" }];
const edgeLabels = { left: "左边", right: "右边", bottom: "下边", top: "上边" };
const horizontalEdges = [{ value: "left", label: "左边" }, { value: "right", label: "右边" }];
const verticalEdges = [{ value: "bottom", label: "下边" }, { value: "top", label: "上边" }];
export const twoDecimals = (number: number) => number.toFixed(2).replace(/^-0\.00$/, "0.00");
const numberInput = (value: string) => /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value))
  ? Number(value) : null;
const locationError = (value: string) => value && !["-", "+", ".", "-."].includes(value) && numberInput(value) === null
  ? "请输入有效毫米数。" : undefined;

export function newManualOpening(hole?: CabinetHole, editing = false, keepEdges = true): ManualOpeningForm {
  const oldEdges = hole?.manualPlacement?.edges;
  const slotVertical = hole?.type === "slot" && hole.height > hole.width;
  return {
    type: hole?.type ?? "circle",
    profile: hole?.type === "profile" ? hole : undefined,
    ...(editing ? { editing: hole?.id, copiedFrom: hole?.manualPlacement?.copiedFrom } : { copiedFrom: hole?.id }),
    mode: editing && keepEdges && oldEdges ? "edges" : "coordinates",
    u: editing && hole ? String(hole.u) : "",
    v: editing && hole ? String(hole.v) : "",
    diameter: hole?.type === "circle" ? String(hole.diameter) : "",
    width: hole && hole.type !== "circle" ? String(slotVertical ? hole.height : hole.width) : "",
    height: hole && hole.type !== "circle" ? String(slotVertical ? hole.width : hole.height) : "",
    direction: slotVertical ? "vertical" : "horizontal",
    edges: editing && oldEdges ? edgeTexts(oldEdges) : {
      horizontal: { from: "left", to: "center", distance: "" },
      vertical: { from: "bottom", to: "center", distance: "" },
    },
  };
}

function edgeTexts(edges: ManualHoleEdges): ManualEdgeText {
  return { horizontal: { ...edges.horizontal, distance: String(edges.horizontal.distance) },
    vertical: { ...edges.vertical, distance: String(edges.vertical.distance) } };
}

export function clearManualPoint(form: ManualOpeningForm): ManualOpeningForm {
  return { ...form, u: "", v: "", edges: {
    horizontal: { ...form.edges.horizontal, distance: "" }, vertical: { ...form.edges.vertical, distance: "" },
  } };
}

export function hasManualPoint(form: ManualOpeningForm) {
  return Boolean(form.editing || (form.mode === "coordinates" ? form.u || form.v
    : form.edges.horizontal.distance || form.edges.vertical.distance));
}

function inputShape(form: ManualOpeningForm): ManualShape | undefined {
  if (form.type === "profile") {
    const profile = form.profile;
    return profile && { type: "profile", width: profile.width, height: profile.height, contour: profile.contour };
  }
  if (form.type === "circle") {
    const diameter = numberInput(form.diameter);
    return diameter !== null && diameter > 0 ? { type: "circle", diameter } : undefined;
  }
  const width = numberInput(form.width);
  const height = numberInput(form.height);
  if (width === null || height === null || width <= 0 || height <= 0) return;
  if (form.type === "rectangle") return { type: "rectangle", width, height };
  if (width < height) return;
  if (width === height) return { type: "circle", diameter: width };
  return form.direction === "vertical" ? { type: "slot", width: height, height: width } : { type: "slot", width, height };
}

function inputEdges(form: ManualOpeningForm): ManualHoleEdges | undefined {
  const horizontal = numberInput(form.edges.horizontal.distance);
  const vertical = numberInput(form.edges.vertical.distance);
  if (horizontal === null || vertical === null) return;
  return { horizontal: { ...form.edges.horizontal, distance: horizontal },
    vertical: { ...form.edges.vertical, distance: vertical } };
}

export function placeManualPoint(form: ManualOpeningForm, board: ManualHoleBoard, point: Point): ManualOpeningForm {
  const next = { ...form, u: String(point.x), v: String(point.y) };
  if (form.mode !== "edges") return next;
  const shape = inputShape(form);
  const { horizontal, vertical } = form.edges;
  if (!shape && (horizontal.to === "edge" || vertical.to === "edge")) return next;
  const measured = holeEdgesFromPoint(board, shape ?? { type: "circle", diameter: 0 }, point,
    { horizontal: { ...horizontal, distance: 0 }, vertical: { ...vertical, distance: 0 } });
  return { ...next, edges: edgeTexts(measured) };
}

export function manualCandidate(form: ManualOpeningForm, face: string, board: ManualHoleBoard): CabinetHole | undefined {
  const shape = inputShape(form);
  if (!shape) return;
  const edges = form.mode === "edges" ? inputEdges(form) : undefined;
  const point = manualPoint(form, board);
  if (!point) return;
  return { ...shape, id: form.editing ?? "", face, u: point.x, v: point.y, anchor: "left", anchorV: "bottom",
    manualPlacement: { board, ...(edges ? { edges } : {}), ...(form.copiedFrom ? { copiedFrom: form.copiedFrom } : {}) } };
}

export function manualPoint(form: ManualOpeningForm, board: ManualHoleBoard): Point | undefined {
  if (form.mode === "coordinates") {
    const x = numberInput(form.u), y = numberInput(form.v);
    return x === null || y === null ? undefined : { x, y };
  }
  const edges = inputEdges(form);
  const shape = inputShape(form);
  if (!edges || (!shape && (edges.horizontal.to === "edge" || edges.vertical.to === "edge"))) return;
  const point = holePointFromEdges(board, shape ?? { type: "circle", diameter: 0 }, edges);
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
}

function edgeLabel(edge: ManualHoleEdges["horizontal"] | ManualHoleEdges["vertical"]) {
  return "从" + edgeLabels[edge.from] + "到" + (edge.to === "center" ? "孔心" : "孔边");
}

export function manualReferenceText(hole: CabinetHole) {
  const edges = hole.manualPlacement?.edges;
  return edges && [edges.horizontal, edges.vertical].map(edge => edgeLabel(edge) + " " + twoDecimals(edge.distance) + " 毫米").join(" · ");
}

export function ManualOpeningPanel({ board, boardName, revision, form, candidate, original, requiresReview,
  issue, blocked, onChange, onClose, onEscape, onCommit, onLocate, children }: {
  board: ManualHoleBoard;
  boardName: string;
  revision: string;
  form: ManualOpeningForm;
  candidate?: CabinetHole;
  original?: CabinetHole;
  requiresReview: boolean;
  issue?: string;
  blocked: boolean;
  onChange: (next: ManualOpeningForm) => void;
  onClose: () => void;
  onEscape: () => void;
  onCommit: () => void;
  onLocate: () => void;
  children?: ReactNode;
}) {
  const oldEdges = original?.manualPlacement?.edges;
  function chooseMethod(value: string) {
    const next = { ...form, mode: value as ManualOpeningForm["mode"] };
    const point = manualPoint(form, board);
    onChange(point ? placeManualPoint(next, board, point) : next);
  }
  const longTooSmall = form.type === "slot" && form.width !== "" && form.height !== "" && Number(form.width) < Number(form.height);
  const sizeField = (key: "diameter" | "width" | "height", label: string) => <Input label={label} value={form[key]} inputMode="decimal"
    error={form[key] !== "" && !(Number(form[key]) > 0 && numberInput(form[key]) !== null) ? "请输入有效正数。" : undefined}
    onChange={event => onChange({ ...form, [key]: event.target.value })} />;
  return <aside className="eng-plate-inspector eng-manual-opening" aria-label="手动开孔参数" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onEscape(); }
  }}>
    <header className="eng-manual-heading">
      <div><strong>{requiresReview ? "核对手动孔位" : form.editing ? "修改手动孔位" : "手动开孔"}</strong>
        <small>{boardName} · {revision}</small></div>
      <Button type="button" size="sm" variant="ghost" aria-label="退出手动开孔" onClick={onClose}><X size={15} aria-hidden="true" /></Button>
    </header>
    {requiresReview && original?.manualPlacement && <div className="eng-manual-review">
      <span>原板面 {twoDecimals(original.manualPlacement.board.width)} × {twoDecimals(original.manualPlacement.board.height)} 毫米</span>
      <div className="eng-manual-actions">
        <Button size="sm" variant="secondary" onClick={() => onChange(placeManualPoint({ ...form, mode: "coordinates" }, board, holeCenter(original)))}>保留原孔心</Button>
        {oldEdges && <Button size="sm" variant="secondary" onClick={() => onChange({ ...form, mode: "edges", edges: edgeTexts(oldEdges) })}>
          按原边距重算
        </Button>}
      </div>
    </div>}
    {form.type === "profile" && form.profile ? <div className="eng-manual-profile">
      <strong>异形轮廓</strong><span>{holeSizeText(form.profile)}</span>
    </div> : <SegmentedControl label="孔型" options={shapes} value={form.type} fullWidth
      onValueChange={value => onChange({ ...form, type: value as ManualOpeningForm["type"] })} />}
    <SegmentedControl label="定位方式" options={locations} value={form.mode} fullWidth onValueChange={chooseMethod} />
    <div className="eng-manual-unit"><span>原点{board.reverseU ? "右下 · U 向左" : "左下 · U 向右"} · V 向上</span><span>毫米</span></div>
    {form.mode === "coordinates" ? <div className="eng-manual-fields">
      <Input label="中心 U" value={form.u} inputMode="decimal" error={locationError(form.u)}
        onChange={event => onChange({ ...form, u: event.target.value })} />
      <Input label="中心 V" value={form.v} inputMode="decimal" error={locationError(form.v)}
        onChange={event => onChange({ ...form, v: event.target.value })} />
    </div> : <>
      <div className="eng-manual-edge-fields">
        <Select label="横向基准" options={horizontalEdges} value={form.edges.horizontal.from}
          onValueChange={from => onChange({ ...form, edges: { ...form.edges, horizontal: { ...form.edges.horizontal, from: from as "left" | "right" } } })} />
        <Input label="横向距离" value={form.edges.horizontal.distance} inputMode="decimal" error={locationError(form.edges.horizontal.distance)}
          onChange={event => onChange({ ...form, edges: { ...form.edges, horizontal: { ...form.edges.horizontal, distance: event.target.value } } })} />
        <Select label="横向量到" options={endpoints} value={form.edges.horizontal.to}
          onValueChange={to => onChange({ ...form, edges: { ...form.edges, horizontal: { ...form.edges.horizontal, to: to as "center" | "edge" } } })} />
        <Select label="纵向基准" options={verticalEdges} value={form.edges.vertical.from}
          onValueChange={from => onChange({ ...form, edges: { ...form.edges, vertical: { ...form.edges.vertical, from: from as "bottom" | "top" } } })} />
        <Input label="纵向距离" value={form.edges.vertical.distance} inputMode="decimal" error={locationError(form.edges.vertical.distance)}
          onChange={event => onChange({ ...form, edges: { ...form.edges, vertical: { ...form.edges.vertical, distance: event.target.value } } })} />
        <Select label="纵向量到" options={endpoints} value={form.edges.vertical.to}
          onValueChange={to => onChange({ ...form, edges: { ...form.edges, vertical: { ...form.edges.vertical, to: to as "center" | "edge" } } })} />
      </div>
      {candidate && <output className="eng-manual-coordinate">孔心 U {twoDecimals(candidate.u)} ／ V {twoDecimals(candidate.v)}</output>}
    </>}
    {form.type === "circle" && sizeField("diameter", "直径")}
    {form.type !== "circle" && form.type !== "profile" && <div className="eng-manual-fields">
      {sizeField("width", form.type === "slot" ? "总长" : "孔宽 U")}
      {sizeField("height", form.type === "slot" ? "槽宽" : "孔高 V")}
    </div>}
    {form.type === "slot" && <SegmentedControl label="长圆孔方向" options={directions} value={form.direction}
      onValueChange={value => onChange({ ...form, direction: value as ManualOpeningForm["direction"] })} />}
    {longTooSmall && <span className="eng-manual-error" role="alert">总长须大于或等于槽宽。</span>}
    {form.type === "slot" && candidate?.type === "circle" && <small>总长与槽宽相等，按圆孔预览。</small>}
    {!hasManualPoint(form) && <small>点击板面定位，或直接输入坐标。</small>}
    {children}
    {issue && <span className="eng-manual-error" role="alert">{issue}</span>}
    <div className="eng-manual-actions eng-manual-confirm">
      <Button size="sm" variant="ghost" onClick={onLocate} disabled={!candidate}>
        <LocateFixed size={14} aria-hidden="true" />定位孔心
      </Button>
      <Button size="sm" variant="primary" disabled={!candidate || blocked} onClick={onCommit}>
        {requiresReview ? "确认本孔位置" : form.editing ? "保存孔位" : "添加孔位"}
      </Button>
    </div>
  </aside>;
}
