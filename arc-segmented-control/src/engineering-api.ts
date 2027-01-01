import { upload } from "./work-progress";
import { draftScope, DraftFailure } from "./draft-journal";
import { refreshSnapshot, clearWorkspaceSnapshots } from "./workspace-snapshot";
import { workspaceApiOrigin, type Original, type Point, type SelectionDoc, type SelectionLine, type SpecKey } from "./selection-api";
import type { ModelKind, PriceRecord } from "./price-library-api";

export type EngineeringState = "pending" | "working" | "supplement" | "done" | "superseded";
export type ReturnKind = "details" | "original" | "revision";
export interface EngineeringSummary {
  id: string;
  state: EngineeringState;
  version: number;
  inputRevision: number;
  drawingRevision: string;
  originalFileId: string;
  assignee: string;
  returnKind: ReturnKind | "";
  returnNote: string;
  returnPoint?: Point | null;
  conclusion: string;
  resubmitted: boolean;
  updated: string;
  change?: ConfigurationChange | null;
}

export interface ConfigurationChange {
  id: string;
  state: "pending" | "applying" | "applied" | "rejected" | "failed" | "superseded";
  reason: string;
  author: string;
  decisionBy: string;
  decisionNote: string;
  created: string;
  decided: string;
  revision: number | null;
  differences: { label: string; before: string; after: string }[];
}

export const configurationChangeLabel: Record<ConfigurationChange["state"], string> = {
  pending: "待销售审批", applying: "销售已同意 · 正在生成三维",
  applied: "变更已生效", rejected: "销售退回", failed: "三维生成失败", superseded: "原单已换版",
};

export interface EngineeringTask extends EngineeringSummary {
  restricted?: boolean;
  quoteCode: string;
  lineNumber: number;
  name: string;
  customer: string;
  salesperson: string;
  due: string;
  request: string;
  original: Original;
  drawings: Original[];
  supplements: Original[];
  salesAssembly?: boolean;
  assignedToMe: boolean;
  specs: Record<SpecKey, string> & CabinetMaterials;
  materialBom?: import("./bom-data").Sheet;
  parts: Record<"accessory" | "auxiliary" | "standard",
    { code?: string; name: string; specification?: string; version?: string; unit?: string; perUnit: number }[]>;
  events: { action: string; actor: string; note: string; at: string }[];
}

export interface EngineeringQueue {
  member: string;
  tasks: EngineeringTask[];
  costingRequests?: import("./quote-technical-costing-api").CostingRequestSummary[];
}

export type CabinetDimensions = Record<"width" | "depth" | "height", number>;
export type CabinetModel = "AE-101" | "AE-202";
export type DoorHinge = "left" | "right" | "";
export const hinges = [{ value: "left", label: "左开门（左铰链）" }, { value: "right", label: "右开门（右铰链）" }];
export const hingeName = (value: string) => hinges.find(option => option.value === value)?.label ?? "门向待确认";
export const sheetCategories = { cold_rolled: "冷轧板", galvanized: "镀锌板", stainless: "不锈钢板" };
export type SheetCategory = keyof typeof sheetCategories;
export type SheetKey = "body" | "wrap" | "top" | "bottom" | "door" | "mount" | "brace";
export interface SheetChoice {
  category: SheetCategory;
  thickness: number;
  grade?: string;
  condition?: string;
  finish?: string;
  note?: string;
  id?: string;
  revision?: number;
}
export type CabinetStock = Partial<Record<SheetKey, SheetChoice>>;

export interface CabinetBoard extends SheetChoice {
  key: Exclude<SheetKey, "body">;
  group: "body" | "door" | "mount";
  name: string;
  material: string;
  materialSource: string;
  thicknessSource: string;
  override: boolean;
}

interface CabinetMaterials {
  cabinetMaterial?: SheetCategory;
  mountMaterial?: SheetCategory;
}

export interface CabinetSpec extends CabinetMaterials {
  dimensions: CabinetDimensions;
  model: CabinetModel;
  doorHinge: DoorHinge;
  sheetStock: CabinetStock;
  boards: CabinetBoard[];
}

export interface CabinetPartInput {
  id: string;
  kind: ModelKind;
  version: number | null;
  perUnit: number;
  placement?: { u: number; v: number };
  fitOverrides?: import("./fitting-layout").Adjustments;
  cabinetMount?: {model:string} & (
    {moves:import("./review-pose").Changes;roofRevision?:never} | {roofRevision:2;moves?:never}
  );
}

export interface CabinetPart extends CabinetPartInput {
  name: string;
  code: string;
  specification: string;
  unit: string;
  origin: "sales" | "engineering";
  state: "draft" | "placeable" | "review" | "unlinked";
  partId: string | null;
  note: string;
}

export interface CabinetPreview extends CabinetSpec {
  progress?: number; jobId?: string; stage?: string; cancelled?: boolean;
  suspendedHoles?:CabinetHole[];
  holeFindings?:import("./hole-policy").Finding[];
  revision: number;
  state: "queued" | "running" | "ready" | "failed";
  message: string;
  created: string;
  parts: CabinetPart[] | null;
  materialBom?: import("./bom-data").Sheet;
  standardParts: EngineeringTask["parts"]["standard"];
  holes: CabinetHole[];
  fixingSettings?:import("./fixing-layout").Fixing;
  assemblyOptions?:AssemblyOptions;
  fitReview?:import("./fit-check").Decisions;
  fitFindings?:import("./fit-check").Gap[];
  holeReview?:import("./hole-policy").HoleReview;
  positionPins?:string[];
  hingeSettings?:import("./hinge-layout").HingeSettings;
  lockRules?:import("./lock-pattern").LockRules;
  structurePlan?:import("./structure-layout").Structure;
  fixingPlan?:import("./fixing-layout").FixingPlan;
  lockPlan?:import("./lock-pattern").LockPlan[];
  templateHoles?:CabinetHole[];
  meshUrl: string | null;
}

export interface CabinetFace {
  id: string;
  part: string;
  name: string;
  axes: string;
  width: number;
  height: number;
  margin: number;
  origin?: [number, number, number];
  uAxis?: [number, number, number];
  vAxis?: [number, number, number];
  normal?: [number, number, number];
}

export interface CabinetPoint {
  face: string;
  u: number;
  v: number;
}

export type CutContour = [x: number, y: number, bulge: number][];

export interface ManualHoleBoard {
  model: CabinetModel;
  doorHinge: DoorHinge;
  width: number;
  height: number;
  reverseU: boolean;
}

export type HoleEdgeMeasure<Side extends string> = { from: Side; to: "center" | "edge"; distance: number };
export type ManualHoleEdges = {
  horizontal: HoleEdgeMeasure<"left" | "right">;
  vertical: HoleEdgeMeasure<"bottom" | "top">;
};
export type ManualDatumReference = { kind: "corner"; corner: HoleDatumCorner } | { kind: "point"; u: number; v: number };
export type ManualHoleDatum = { reference: ManualDatumReference; horizontal: number; vertical: number };
export type ManualHolePlacement = { board: ManualHoleBoard; edges?: ManualHoleEdges; datum?: ManualHoleDatum; copiedFrom?: string };

export type CabinetHole = CabinetPoint & {
  id: string; anchor: "left"; anchorV: "bottom"; innerTemplate?: string; sourceId?: string; sourceContourId?: number;
  sourceDatum?: HoleImportDatum;
  manualPlacement?: ManualHolePlacement;
} & (
  { type: "circle"; diameter: number } |
  { type: "rectangle" | "slot"; width: number; height: number } |
  { type: "profile"; width: number; height: number; contour: CutContour }
);

export interface CabinetConfiguration {
  task: EngineeringTask;
  source: CabinetSpec;
  sourceParts: CabinetPart[];
  worker: "online" | "offline" | "unconfigured";
  viewerAvailable: boolean;
  editable: boolean;
  activeRevision: number | null;
  returnedDraft?: Omit<CabinetChangeInput, "version" | "baseRevision" | "parts"> & { parts: CabinetPart[] };
  changeError?: string;
  previews: CabinetPreview[];
  drawingVersions: { id: string; label: string; historical: boolean }[];
}

export interface CabinetChangeInput {
  mountUpdates?:Record<string,number>;
  assemblyOptions?:AssemblyOptions;
  fixingSettings?:import("./fixing-layout").Fixing;
  fitReview?:import("./fit-check").Decisions;
  fitFindings?:import("./fit-check").Gap[];
  holeReview?:import("./hole-policy").HoleReview;
  positionPins?:string[];
  hingeSettings?:import("./hinge-layout").HingeSettings;
  lockRules?:import("./lock-pattern").LockRules;
  version: number;
  baseRevision: number | null;
  model: CabinetModel;
  doorHinge: DoorHinge;
  dimensions: CabinetDimensions;
  sheetStock: CabinetStock;
  parts: CabinetPartInput[];
  holes: CabinetHole[];
  reason: string;
}

export interface ModelProject {
  id: string;
  source: "sales" | "local";
  orderNumber?: string;
  name: string;
  detail: string;
  status: string;
}

export type OrderModelProduct = {
  line: number;
  name: string;
  projectId: string;
  state: "waiting" | "queued" | "ready" | "failed";
  canRetry?: boolean;
  stage: string;
  started?: string;
  revision: number;
  progress?: number;
  error?: string;
  assembly: boolean;
  holes: "" | "done" | "none";
  drawings: boolean;
  checked: boolean;
  change?: {
    state: "pending" | "approved" | "returned" | "applied";
    id?: string;
    stage?: "sales" | "supervisor";
    withdrawn?: boolean;
    appliedRevision?: number;
    reason: string;
    note?: string;
    version: number;
    summary: string;
  };
};

export interface EngineeringOrder {
  number: string;
  task: string;
  customer: string;
  salesperson: string;
  line: number;
  projectId: string;
  name: string;
  fileId?: string;
  fileName?: string;
  drawingVersion?: string;
  quantity?: string | number;
  config: Record<string, string | number>;
  parts: Array<{name:string; kind:string; included?:boolean; quantity?:string | number | null; unit?:string; location?:string; parent?:string}>;
  products: OrderModelProduct[];
  editable: boolean;
  canEdit: boolean;
  canGenerate: boolean;
  requiresChange?: boolean;
  changeSummary?: string;
}

export type OrderModelAction =
  | { action: "assembly" | "check" | "retry" | "priority" | "unlock" }
  | { action:"withdraw"; changeId?:string }
  | { action: "holes"; mode: "done" | "none" }
  | { action: "change"; reason: string; version: number;
      impacts?:string[]; attachment?:{name:string;data:string} };

export type AssemblyAction = {id:string;type:"remove"|"group"|"quantity"|"replace";target?:string;qty?:number;lock?:boolean};
export type AssemblyOptions = {actions?:AssemblyAction[];foam?:boolean;foamRevision?:number;reset?:boolean;restore?:string[]};

export interface CabinetDraft extends CabinetMaterials {
  mountUpdates?:Record<string,number>;
  assemblyOptions?:AssemblyOptions;
  model: CabinetModel;
  doorHinge: DoorHinge;
  dimensions: Record<keyof CabinetDimensions, string>;
  sheetStock: CabinetStock;
  parts: CabinetPart[];
  holes: CabinetHole[];
  fixingSettings?:import("./fixing-layout").Fixing;
  fitReview?:import("./fit-check").Decisions;
  fitFindings?:import("./fit-check").Gap[];
  holeReview?:import("./hole-policy").HoleReview;
  positionPins?:string[];
  hingeSettings?:import("./hinge-layout").HingeSettings;
  lockRules?:import("./lock-pattern").LockRules;
  lastHoleGroup?: string[];
  lastHoleRemoval?: { holes: CabinetHole[]; lastHoleGroup?: string[] };
  reason: string;
}

export interface CabinetDraftBase {
  taskVersion: number | null;
  revision: number | null;
}

export interface SavedCabinetDraft {
  requiresChange?: boolean;
  changeSummary?: string;
  version: number;
  value: CabinetDraft | null;
  base: CabinetDraftBase;
  savedAt: string;
  stale: boolean;
}

export interface ModelProjectConfiguration extends Omit<CabinetConfiguration, "task"> {
  project: ModelProject;
  order?: EngineeringOrder;
  task: EngineeringTask | null;
  workingDraft: SavedCabinetDraft;
  workingPreview: (CabinetPreview & { draftVersion: number }) | null;
  plateReview?: CabinetPreview | null;
}

export type ModelProjectSaveDecision =
  | { state: "unchanged"; revision: number }
  | { state: "confirm"; revision: number; confirmation: string; differences: ConfigurationChange["differences"] };

export interface NewModelProject {
  id: string;
  name: string;
  model: CabinetModel;
  doorHinge: DoorHinge;
  dimensions: CabinetDraft["dimensions"];
  material: string;
  thickness: string;
}

export interface CabinetSheetRow {
  key: string;
  name: string;
  code: string;
  material: string;
  thickness: number;
  quantity: number;
  area: number;
  weight: number;
  cutArea?: number;
  netArea?: number;
  areaSource: "original" | "derived" | "pending";
  needsReview: boolean;
  imageUrl: string;
}

export interface CabinetTakeoffResult {
  sheet: { rows: CabinetSheetRow[]; pieces: number; area: number; weight: number; density: number; reviewCount: number; mirrored?: boolean };
  coating: { area: number; rows: {
    key: string; faces: number; outer: number; inner: number; other: number; area: number;
  }[] };
}

export interface CabinetTakeoffStatus {
  revision: number;
  state: "idle" | "queued" | "running" | "failed" | "ready";
  worker: CabinetConfiguration["worker"];
  canGenerate: boolean;
  message: string;
  result: CabinetTakeoffResult | null;
}

export interface CabinetDrawingSheet {
  key: string;
  name: string;
  category: "assembly" | "formed" | "flat" | "weld" | "schedule" | "bom" | "installation" | "component";
  code: string;
  preview: string;
  hiddenPreview?: string;
  dwg: string;
  pdf?: string;
  paper?: string;
  scale?: string;
  cut: string | null;
}

export interface CabinetDrawingLink { name: string; url: string }

export interface CabinetDrawingVersion {
  revision: number;
  current: boolean;
  state: CabinetDrawingStatus["state"];
  sheetCount: number;
  hasTakeoff: boolean;
  archivedAt: string | null;
}

export interface CabinetDrawingStatus {
  layoutUpgrade?: boolean;
  jobId?: string;
  cancelled?: boolean;
  delivery?:import("./engineering-delivery").Delivery;
  revision: number;
  state: "idle" | "queued" | "running" | "failed" | "ready" | "reference";
  progress: number;
  message: string;
  canGenerate: boolean;
  generationBlock?: string;
  engineAvailable: boolean;
  sheets: CabinetDrawingSheet[];
  downloads: CabinetDrawingLink[];
  versions: CabinetDrawingVersion[];
  base: { label: string; dimensions: CabinetPreview["dimensions"]; sheets: CabinetDrawingSheet[] } | null;
}

export interface EngineeringModelEntry {
  id: string;
  kind: ModelKind;
  name: string;
  code: string;
  specification: string;
  version: number | null;
  openedAt: string | null;
  relatedQuotes: string[];
}

export interface EngineeringModelReference extends Pick<EngineeringSummary, "state" | "resubmitted" | "drawingRevision"> {
  taskId: string;
  quoteCode: string;
  lineNumber: number;
}

export interface EngineeringModelPreview {
  record: PriceRecord;
  openedAt: string | null;
  documents: EngineeringModelReference[];
  uses: (EngineeringModelReference & { at: string; perUnit: number; unit: string; action: string })[];
}

export function engineeringTaskReference(task: EngineeringTask) {
  return [task.quoteCode, task.drawingRevision, "明细 " + String(task.lineNumber).padStart(2, "0")].join(" · ");
}

export const returnReasons = [
  { value: "details", label: "缺少补充资料" },
  { value: "original", label: "原图缺失或无法打开" },
  { value: "revision", label: "原图图版不符" },
] as const;

export function salesReviewLabel(task: EngineeringSummary) {
  if (task.resubmitted) return "补件待复核";
  return {
    pending: "待技术接收", working: "技术核对中", supplement: "技术退回补资料",
    done: "技术已核对", superseded: "待重新送技术核对",
  }[task.state];
}

const apiPath = "/api/engineering";
const base = workspaceApiOrigin + apiPath;
export const engineeringFileUrl = (task: string, file: string) =>
  base + "/" + encodeURIComponent(task) + "/files/" + encodeURIComponent(file);

async function request<T>(path: string, body?: object | FormData, signal?: AbortSignal): Promise<T> {
  let result: Response;
  const guard = body && path.endsWith("/draft") ? draftScope("cabinet",path) : null;
  try {
    result = body instanceof FormData ? await upload(base + path, body, { "X-NODO-Request": "engineering" }, signal)
      : await fetch(base + path, body ? {
      method: "POST", cache: "no-store",
      headers: { "X-NODO-Request": "engineering", "Content-Type": "application/json",
        ...(guard ? {"X-NODO-Draft-Actor":guard.actor} : {}) },
      body: JSON.stringify(body), signal:signal??(guard?AbortSignal.timeout(8000):undefined),
    } : { cache: "no-store", signal });
  } catch {
    throw new TypeError("暂时无法连接技术交接服务，请重试。");
  }
  const data = await result.json().catch(() => ({}));
  if(result.status===401||result.status===403||result.ok&&body&&
    (path==="/model-projects"||path.endsWith("/delete")))clearWorkspaceSnapshots();
  if (guard && !result.ok) throw new DraftFailure(result.status, data.error || "暂存服务不可用。");
  if (guard && !Number.isSafeInteger(data.version)) throw new TypeError("暂未收到草稿版本。");
  if (!result.ok) throw new Error(data.error || "技术交接暂时不可用。");
  return data;
}

export const getEngineeringQueue = (signal?: AbortSignal) => request<EngineeringQueue>("", undefined, signal);

const projectPath = (id: string) => "/model-projects/" + encodeURIComponent(id);
export const getModelProjects = (signal: AbortSignal) =>
  refreshSnapshot("projects",s=>request<{ sales: ModelProject[]; local: ModelProject[] }>("/model-projects", undefined, s),signal);
export const getModelProject = (id: string, signal: AbortSignal) =>
  request<ModelProjectConfiguration>(projectPath(id), undefined, signal);
export const actOnOrderModel = (id:string, revision:number, action:OrderModelAction, signal?:AbortSignal) =>
  request<EngineeringOrder>(projectPath(id) + "/order", { ...action, revision }, signal);
export const orderDrawingUrl = (id:string) =>
  workspaceApiOrigin + "/api/workspace/order-work?file=" + encodeURIComponent(id) + "&preview=1";
export const previewLocalBom = (id: string, revision: number, signal?: AbortSignal) =>
  request<import("./bom-data").Sheet>(projectPath(id) + "/bom", { revision }, signal);
export const previewAssembly = (id: string, draft: Pick<CabinetDraft, "model"|"doorHinge"|"dimensions"|"sheetStock"|"parts"|"holes"|"fitReview"|"holeReview"|"lockRules"|"hingeSettings"|"fixingSettings"|"assemblyOptions"|"mountUpdates">, signal?:AbortSignal) =>
  request<import("./bom-data").Sheet>(projectPath(id) + "/assembly", draft, signal);
export const createLocalModelProject = (data: NewModelProject) =>
  request<ModelProjectConfiguration>("/model-projects", data);
export const deleteLocalModelProject = (id: string) =>
  request<{ deleted: true }>(projectPath(id) + "/delete", {});
export const saveModelDraft = (id: string, version: number, base: CabinetDraftBase, value: CabinetDraft | null) =>
  request<SavedCabinetDraft>(projectPath(id) + "/draft", { version, base, value });
export const upgradeProjectLayout = (id:string, revision:number, signal:AbortSignal) =>
  request<ModelProjectConfiguration>(projectPath(id)+"/layout-upgrade", {revision}, signal);
export const generateProjectModel = (id: string, version: number, confirmation?: string) =>
  request<ModelProjectConfiguration & { saveDecision?: ModelProjectSaveDecision }>(
    projectPath(id) + "/generate", { version, confirmation },
  );
export const previewProjectPlates = (id: string, version: number) =>
  request<ModelProjectConfiguration>(projectPath(id) + "/plate-review", { version });

export type HoleContourIssue = {
  id: number; reason: "gap" | "branch" | "multiple";
  x: number; y: number; width: number; height: number;
};

export interface HoleImportDrawing {
  unit: "" | "mm" | "cm" | "m" | "inch";
  image?: { width: number; height: number };
  drawing?: { left: number; top: number; right: number; bottom: number };
  layers: string[];
  holes: Array<{
    id: number; x: number; y: number; layer: string; layers?: string[];
    reference?: boolean; crossLayerEdges?: number; reviewReason?: "branch";
  } & (
    { type: "circle"; diameter: number } |
    { type: "rectangle" | "slot"; width: number; height: number } |
    { type: "profile"; width: number; height: number; contour?: CutContour }
  )>;
  contourIssues?: HoleContourIssue[];
  guides?: { horizontal: [number, number, number][]; vertical: [number, number, number][] };
}

export type HoleImportStatus = { id: string; name: string } & (
  { state: "ready"; geometry: HoleImportDrawing; preview: boolean } |
  { state: "pending" | "failed"; message: string }
);

export type HoleContourRoles = { frames: number[]; review: number[] };
export type ImportedCabinetHole = CabinetHole & {
  sourceId: string; sourceContourId: number; sourceScale: number; sourceDatum: HoleImportDatum; confirmedOpening: boolean;
};

export type HoleDatumCorner = "左下" | "右下" | "左上" | "右上";
export type HoleDatum = {
  from: { x: number; y: number };
  to: { x: number; y: number };
  scale: number;
  turn: 0 | 90 | 180 | 270;
  flip: boolean;
  sourceCorner: HoleDatumCorner | null;
  targetCorner: HoleDatumCorner | null;
};
export type HoleImportDatum = HoleDatum & { reverseU: boolean };
export type HoleDatumState = { state: "empty"; version: null } | {
  version: string; sourceId: string; sourceName: string;
} & ({ state: "fixed"; datum: HoleDatum } | { state: "stale"; reason: "drawing" | "surface" });
type HoleDatumAction = { action: "read"; sourceId?: string } |
  { action: "unlock"; sourceId: string; version: string } |
  { action: "lock"; sourceId: string; version: string | null; datum: HoleDatum };

const holeImportPath = (project: string) => projectPath(project) + "/hole-imports";
export const holeImportFileUrl = (project: string, id: string, kind: "preview" | "original") =>
  base + holeImportPath(project) + "/" + encodeURIComponent(id) + "/" + kind;
export const startHoleImport = (project: string, data: {
  face: string; draftVersion: number; geometryRevision: number; draftGeometry: boolean; plateReview?:boolean;
} & ({ name: string; content: string } | { sourceId: string }), signal: AbortSignal) =>
  request<{id: string}>(holeImportPath(project), data, signal);
export const applyHoleImports = (project: string, data: {
  holes: ImportedCabinetHole[]; draftVersion: number; geometryRevision: number; draftGeometry: boolean; plateReview?:boolean;
}, signal: AbortSignal) => request<SavedCabinetDraft>(holeImportPath(project) + "/apply", data, signal);
export const getHoleImport = (project: string, id: string, signal: AbortSignal) =>
  request<HoleImportStatus>(holeImportPath(project) + "/" + encodeURIComponent(id), undefined, signal);
export const getHoleContourRoles = (project: string, data: {
  sourceId: string; geometryRevision: number; draftGeometry: boolean; plateReview?:boolean;
}, signal: AbortSignal) => request<HoleContourRoles>(holeImportPath(project) + "/roles", data, signal);
export const requestHoleDatum = (project: string, data: {
  face: string; geometryRevision: number; draftGeometry: boolean; plateReview?:boolean;
} & HoleDatumAction, signal: AbortSignal) =>
  request<HoleDatumState>(holeImportPath(project) + "/datum", data, signal);

export const initializeCabinet = (task: string) =>
  request<CabinetConfiguration>("/" + encodeURIComponent(task) + "/cabinet", { action: "initialize" });
export const submitCabinetChange = (task: string, draftVersion: number) =>
  request<CabinetConfiguration>("/" + encodeURIComponent(task) + "/changes", { draftVersion });
export const decideCabinetChange = (task: string, change: string, action: "approve" | "return", note: string) =>
  request<SelectionDoc>("/" + encodeURIComponent(task) + "/changes/" + encodeURIComponent(change), { action, note });

const cabinetRevisionPath = (task: string, revision: number, workspace: boolean) =>
  (workspace ? projectPath(task) + "/previews/" : "/" + encodeURIComponent(task) + "/cabinet/") + revision;
export const productionForms = (task: string, revision: number, workspace: boolean, body?: object, signal?: AbortSignal) =>
  request<import("./production-revision").ProductionSnapshot>(
    cabinetRevisionPath(task, revision, workspace) + "/production", body, signal);
const takeoffPath = (task: string, revision: number, workspace: boolean) =>
  cabinetRevisionPath(task, revision, workspace) + "/takeoff";
export const getCabinetTakeoff = (task: string, revision: number, signal: AbortSignal, workspace = false) =>
  request<CabinetTakeoffStatus>(takeoffPath(task, revision, workspace), undefined, signal);
export const generateCabinetTakeoff = (task: string, revision: number, workspace = false) =>
  request<CabinetTakeoffStatus>(takeoffPath(task, revision, workspace), {});

const drawingsPath = (task: string, revision: number, workspace: boolean) =>
  cabinetRevisionPath(task, revision, workspace) + "/drawings";
export const drawingAssetPath = (task: string, revision: number, workspace: boolean) =>
  apiPath + drawingsPath(task, revision, workspace);
export const getCabinetDrawings = (task: string, revision: number, workspace: boolean, signal: AbortSignal) =>
  request<CabinetDrawingStatus>(drawingsPath(task, revision, workspace), undefined, signal);
export const generateCabinetDrawings = (task: string, revision: number, workspace: boolean, signal: AbortSignal) =>
  request<CabinetDrawingStatus>(drawingsPath(task, revision, workspace), {}, signal);

export const listEngineeringModels = (signal: AbortSignal) =>
  request<{ items: EngineeringModelEntry[] }>("/models", undefined, signal);

export function getEngineeringModel(entry: EngineeringModelEntry, signal: AbortSignal) {
  const query = new URLSearchParams({ version: String(entry.version ?? "") });
  return request<EngineeringModelPreview>("/models/" + encodeURIComponent(entry.id) + "?" + query, undefined, signal);
}

export function sendEngineeringReview(quoteId: string, line: SelectionLine, fileId: string, note: string, due: string) {
  return request<SelectionDoc>("", { quoteId, lineId: line.key, revision: line.revision, fileId, note, due });
}

export function actOnEngineering(task: EngineeringTask, action: "claim" | "return" | "complete", note = "", reason?: ReturnKind, point?: Point) {
  return request<EngineeringTask & { modelNotice?: string }>("/" + task.id + "/" + action, { version: task.version, note, reason, point });
}

export function resubmitEngineering(task: EngineeringSummary, note: string, files: File[]) {
  const form = new FormData();
  const manifest = files.map((file, index) => {
    const part = "f" + index;
    form.append(part, file, file.name);
    return { part, name: file.name };
  });
  form.append("quote", JSON.stringify({ version: task.version, note, files: manifest }));
  return request<SelectionDoc>("/" + task.id + "/supplement", form);
}
