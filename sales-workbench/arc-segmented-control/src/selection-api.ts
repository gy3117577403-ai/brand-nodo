import { trialPrefix } from "./trial-route";
import { upload } from "./work-progress";
import type { SalesDraft } from "./quote-intake-store";
import type { ModelKind, PricePart, PriceRecord, QuoteParts } from "./price-library-api";

export interface Original {
  id: string;
  name: string;
  size: number;
  sha256: string;
  revisionLabel?: string;
  engineeringSupplement?: string;
}
export interface Point {
  file: string;
  page: number;
  x: number;
  y: number;
}
export type SpecKey =
  | "kind"
  | "model"
  | "quantity"
  | "unit"
  | "material"
  | "thickness"
  | "finish"
  | "color"
  | "frontDoor"
  | "rearDoor"
  | "width"
  | "depth"
  | "height"
  | "requirements"
  | "drawingNo"
  | "baseHeight"
  | "doorHinge"
  | "structure";
export type CabinetMaterial = "cold_rolled" | "galvanized" | "stainless";
export type DoorLockChoice = "stock" | "MS813" | "MS813-pair" | "MS821" | "none";
export type InnerEquipment = {
  hinges?: boolean;
  lock?: "none" | "auto" | "MS813" | "MS821";
  brace?: boolean;
  strip?: boolean;
  lift?: boolean;
};
export type InnerAssembly = {
  parentItemId: string;
  height: number;
  options: (keyof InnerEquipment)[];
  settings: InnerEquipment;
  rows: { id: string; kind: string; name: string; code: string; perUnit: number; unit: string; pending?: boolean }[];
};
export type AccessoryPriceDetail = {
  key: string; name: string; code: string; unit: string; perUnit: number;
  unitCents: number | null; amountCents: number | null;
  source: "temporary" | "catalog" | "reference" | "pending" | "manual"; position?: string;
};
export type TemporaryPriceEvent = {
  key: string; name: string; at: string; actor: string; fromCents: number | null; toCents: number | null;
};
export type AccessoryPriceAudit = { priceDetails?: AccessoryPriceDetail[]; pending?: boolean };
export type AssemblyDoorLock = {
  value: DoorLockChoice;
  current: string;
  deltaCents?: number | null;
  options: { value: DoorLockChoice; label: string }[];
  reason?: string;
};
export type Specs = Record<SpecKey, string> & {
  series?: string;
  variantCode?: string;
  cabinetMaterial?: CabinetMaterial | "";
  cabinetGrade?: "SUS304" | "SUS316";
  mountMaterial?: CabinetMaterial | "";
  doorLock?: DoorLockChoice;
  innerEquipment?: InnerEquipment;
  temporaryPrices?: Record<string, number>;
  temporaryPriceHistory?: TemporaryPriceEvent[];
  panelChoices?: Partial<Record<import("./series-data").BoardKey,{material?:string;thickness?:string}>>;
  salesGauge?: boolean;
  drawingCheck?: {file:string;width?:string;height?:string;depth?:string;thickness?:string;door?:string;mount?:string;frontDoor?:string};
  sheetStock?: Record<string, unknown>;
  accessoryFacePrice?: string;
  accessoryCatalogPriced?: boolean;
  accessorySource?: string;
  quoteRemark?: string;
  quoteRemarkManual?: boolean;
  extras: { name: string; perUnit: number }[];
  evidence: Partial<Record<SpecKey, Point>>;
  catalogParts?: QuoteParts;
  salesAssembly?: {
    scope: string; standard: AssemblyRow[]; source: string; confirmedAt: string;
    configuration?: AssemblyConfiguration;
    optionParents?: Record<string, string>;
    processes?: AssemblyProcess[];
    innerEquipment?: InnerAssembly;
    innerHardware?: {
      id?: string; kind: string; code: string; name: string; specification?: string; unit: string;
      perUnit: number; lengthMm?: number; charged: boolean; pending: boolean;
    }[];
    doorLock?: Pick<AssemblyDoorLock, "value" | "current" | "deltaCents">;
  };
  materialBom?: import("./bom-data").Sheet;
  bomPlan?: import("./bom-data").Plan;
  bomEnabled?: boolean;
  detachBom?: boolean;
};
export type LineStatus = "draft" | "confirmed" | "missing" | "submitted";
export type EngineeringReview = {
  id: string;
  state: "pending" | "working" | "supplement" | "done" | "superseded";
  version: number;
  drawingRevision: string;
  assignee: string;
  returnKind?: string;
  returnNote?: string;
  conclusion?: string;
  change?: {
    id: string;
    state: string;
    reason: string;
    decisionNote?: string;
    differences: { label: string; before: string; after: string }[];
  };
};
export interface SelectionLine {
  quoteDisposition?: "later" | "cancelled";
  sourceOrder?: { id: string; lineKey: string; unitPriceCents: number | null };
  laborSetting?: LaborSetting;
  coatingSetting?: CoatingSetting;
  key: string;
  number: number;
  name: string;
  material: string;
  thickness: string;
  quantity: string;
  unit: string;
  requirements: string;
  revisionLabel: string;
  fields: Specs;
  suggestedQuoteRemark?: string;
  files: Original[];
  previousDrawings?: Original[];
  revision: number;
  status: LineStatus;
  updated: string;
  reason: string;
  receipt: string | null;
  unitPriceCents?: number;
  engineering?: EngineeringReview;
}
export interface QuoteReview {
  quick?: boolean;
  round: number;
  version: string;
  status: "revision" | "approval";
  reason: string;
  reviewer: string;
  returnedAt: string;
  submittedAt: string | null;
  totalCents: number | null;
  changed: boolean;
  ready: boolean;
  generationId?: string;
}
export type QuoteOutputEdit = { unitPriceCents?: number; note?: string; componentPrices?: Record<string, number> };
export type QuoteOutputSettings = {
  batchLineKeys?: string[];
  revision: number;
  orderNature?: "INTERNAL" | "EXTERNAL";
  projectFreightCents?: number;
  freightCents?: number;
  productFreightCents?: Record<string, number>;
  productDiscountFactors?: Record<string, number>;
  seriesDiscountFactors?: Record<string, number>;
  discountFactor?: number;
  edits: Partial<Record<string, QuoteOutputEdit>>;
};
export type QuoteOutputUpdate = {
  versionId: string | null;
  revision: number;
  orderNature: NonNullable<QuoteOutputSettings["orderNature"]>;
  edits: (QuoteOutputEdit & { key: string; revision: number })[];
};
export type QuoteFamily = { id: string; code: string; number: number };
export type RelatedQuote = {
  id: string; code: string; number: number; count: number; state: string;
  deferred?: number; cancelled?: number;
  version?: string; versionId?: string; freightCents?: number; amountCents?: number;
};
export interface SelectionDoc {
  quoteFamily?: QuoteFamily;
  relatedQuotes?: RelatedQuote[];
  legacyAEQuote?: boolean;
  costFreightSetting?: import("./quote-cost-freight").FreightSetting;
  directFlow?: { kind: "contract" | "order"; orderType: string; documentId?: string };
  copiedVersionId?: string;
  draftVersion?: string;
  inquiryType?: "常规" | "投标";
  bid?: { deadline: string; opening: string; submitted?: string; result?: string; lossReason?: string };
  hasOfficialVersion?: boolean;
  previousReviewRound?: number;
  draftQuoteOutput?: QuoteOutputSettings;
  draftQuoteGenerated?: { pendingLines?: PendingLines; at: string; signature: string; outputRevision?: number; lines: Pick<SelectionLine, "key" | "revision">[] };
  id: string;
  code: string;
  subject: string;
  customer: string;
  due: string;
  company: string;
  companyId: string;
  ownerId: string;
  owner: string;
  source: string;
  createdAt: string;
  lines: SelectionLine[];
  draftDrawings?: Original[];
  previousDraftDrawings?: Original[];
  review?: QuoteReview;
}
export interface Receipt extends Omit<SelectionDoc, "lines"> {
  line: SelectionLine;
  receipt: string;
  received: string;
  receiver: string;
  standardParts?: { name: string; perUnit: number }[];
}
export const statusNames: Record<LineStatus, string> = {
  draft: "待选型",
  confirmed: "已确认",
  missing: "待补件",
  submitted: "已确认",
};
export const kindNames: Record<string, string> = { cabinet: "成套柜体", sheet: "钣金件", other: "其他产品", accessory: "独立附件" };
export const workspaceApiOrigin = location.origin === "http://127.0.0.1:53251" ? "http://127.0.0.1:53252" : location.origin + trialPrefix;
const origin = workspaceApiOrigin;
const base = origin + "/api/selection";
export type CatalogProduct = { product_code: string; product_name: string; models: string[] };
let supportsSeriesFields: boolean | undefined;
export async function productCatalog(): Promise<CatalogProduct[]> {
  const response = await fetch(origin + "/api/products/catalog", { cache: "no-store" });
  supportsSeriesFields = response.status !== 404;
  if (!response.ok) throw new Error("暂未连接产品目录。");
  const data = await response.json();
  if (!Array.isArray(data.items)) throw new Error("产品目录格式不正确。");
  return data.items.flatMap((item: Record<string, unknown>) =>
    typeof item?.product_code === "string" && item.product_code &&
    typeof item.product_name === "string" && item.product_name ? [{
      product_code: item.product_code, product_name: item.product_name,
      models: Array.isArray(item.models) ? item.models.filter(model => typeof model === "string") : [],
    }] : []);
}
async function requireSeriesFields(fields?: Specs) {
  if (!fields?.series) return;
  if (supportsSeriesFields === undefined) await productCatalog().catch(() => {});
  if (supportsSeriesFields === false) throw new Error("当前本地服务版本较旧。重启本地服务后即可保存产品系列。");
}
export const pdfAssets = base + "/pdf-assets/";
export const selectionFileUrl = (id: string) => base + "/files/" + encodeURIComponent(id);
class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export const previewLineBom = <T>(quote:string,line:string,data:unknown)=>
  request<T>("/quotes/"+quote+"/lines/"+line+"/bom-preview","POST",data);
export type AssemblyRow = Pick<PricePart, "id" | "code" | "name" | "unit" | "perUnit"> & {
  total: number; kind: ModelKind; linked: boolean;
  specification?: string; parentItemId?: string;
  modelVersion?: number; ruleVersion?: number; priceVersion?: number;
};
type AssemblyConfiguration = { target: string; revision: number };
export type AssemblyProcess = Pick<AssemblyRow, "id" | "name" | "code" | "unit" | "parentItemId"> & {
  perUnit: number | null; total: number | null; inner?: boolean;
};
export type AssemblyItem = Omit<PricePart, "note"> & Partial<Pick<PriceRecord,
  "meshUrl" | "imageUrl" | "image2x" | "previewKind" | "modelCode" | "customModel">> & {
  kind: ModelKind; fixed: boolean; standalone?: boolean; formulaPending?: boolean; fittedSpec?: string; hasSalesPrice?: boolean; hasBusinessPrice?: boolean;
  parentItemId?: string;
  conflicts?: string[];
};
export type AssemblyPreview = {
  unitScope?: import("./ae-unit-list").UnitScope | null;
  ready: boolean;
  matchVersion?: string;
  message: string;
  doorLock?: AssemblyDoorLock;
  innerEquipment?: InnerAssembly;
  standard: AssemblyRow[];
  configuration?: AssemblyConfiguration;
  optionParents?: Record<string, string>;
  processes?: AssemblyProcess[];
  options: AssemblyItem[];
  independent?: string[];
  invalid: { id: string; reason: string }[];
};
export const previewQuoteAssembly = (quote: string, line: string, revision: number, fields: Specs, signal: AbortSignal) =>
  request<AssemblyPreview>("/quotes/" + quote + "/lines/" + line + "/assembly-preview", "POST", { revision, fields }, signal);
export const manageExhibit = <T,>(quote:string,line:string,body:unknown) =>
  request<T>("/quotes/" + quote + "/lines/" + line + "/exhibit", "POST", body);
export const readSalesScene = (quote: string, line: string, revision: number, fields: Specs | undefined, known: string[], signal: AbortSignal) =>
  request<import("./sales-scene").ScenePacket>("/quotes/" + quote + "/lines/" + line + "/assembly-scene", "POST", { revision, fields, known }, signal);
export const readAssemblyVersion = (quote: string, line: string, revision: number, model: string, signal: AbortSignal) =>
  request<{ matchVersion: string }>("/quotes/" + quote + "/lines/" + line + "/assembly-version", "POST", { revision, model }, signal);
export interface MaterialCostRow {
  key: string; id?: string; name: string; code?: string; quantity: number; unit: string;
  grade: string; assumed?: boolean; length?: number; width?: number; thickness?: number;
  density?: number; unitPrice?: number; weight: number | null; amount: number | null;
  issue?: string; reference: boolean; source: string; materialSource?: string;
  priceSource?: string; priceRevision?: number; formula?: string; weightFormula?: string;
}
export interface SupplyCostRow {
  paths?: { name: string; mm: number }[];
  stockKind?: "accessory" | "auxiliary";
  costComponents?: { name: string; amount: number; formula: string }[];
  key: string; id?: string; group: string; code?: string; name: string; specification?: string;
  quantity: number | null; unit: string; measure: "piece" | "metre"; lengthMm?: number; metres?: number;
  unitPrice?: number; baseAmount?: number; sprayAmount?: number; sprayFormula?: string;
  amount: number | null; reference: boolean; source: string; priceSource?: string; priceRevision?: number | null;
  formula?: string; issue?: string; included?: boolean; companions?: string;
}
export interface SupplyBreakdown {
  rows: SupplyCostRow[]; subtotal: number | null; total: number | null; quantity: number;
  complete: boolean; trial: boolean; source: string;
}
export interface PurchaseBreakdown extends SupplyBreakdown {
  excluded: SupplyCostRow[];
  finishedOptions?: boolean;
}
export type CoatingMode = "off" | "follow" | "平光" | "橘纹";
export interface CoatingSetting { mode: CoatingMode; version: number }
export interface CoatingRow {
  key: string; name: string; length: number | null; width: number | null; quantity: number;
  area: number | null; active: boolean; finish: string; unitPrice: number | null;
  amount: number | null; basis: string; issue?: string; source?: string;
}
export interface CoatingBreakdown extends CoatingSetting {
  rows: CoatingRow[]; finish: string; area: number; quantity: number; source: string;
  subtotal: number | null; total: number | null; complete: boolean; trial: boolean;
}
export const setCoating = (quote: string, line: string, input: CoatingSetting & { revision: number; fields?: Specs }) =>
  request<{ setting: CoatingSetting }>("/quotes/" + quote + "/lines/" + line + "/coating-setting", "PUT", input);

export const setCostFreight = (quote: string, input: {
  lineId: string; revision: number; version: number; mode: import("./quote-cost-freight").FreightMode; cents?: number;
}) => request<{ setting: import("./quote-cost-freight").FreightSetting }>(
  "/quotes/" + quote + "/cost-freight-setting", "PUT", input);

export interface MaterialBreakdown {
  freight?: import("./quote-cost-freight").FreightMaterial;
  coating?: CoatingBreakdown;
  purchases?: PurchaseBreakdown;
  supplies?: SupplyBreakdown; supplyIssue?: string;
  plates: MaterialCostRow[]; parts: MaterialCostRow[];
  plateSubtotal: number | null; partSubtotal: number | null; subtotal: number | null; total: number | null;
  complete: boolean; trial: boolean; source: string; grade: string | null; lossPercent: number;
  model?: string; size?: string; quantity: number; unit: string; partsOnly?: boolean;
}
export type MaterialOrigin = { key: string; revision: number; fields?: Specs };
export type CostPending = { pending: true; partial?: MaterialBreakdown;
  timing?: { state: "queued" | "running"; elapsed: number; remaining?: number; stage: string; ticket?: string; running?: number } };
export type CostStamp = { stamp: string; revision: number; keys: { material: string; labor: string };
  laborVersion: number; coatingVersion: number; originRevision?: number;
  material?: MaterialBreakdown; labor?: LaborResult | { measured: true } };
export const costProgress = (quote: string, tickets: string[], signal: AbortSignal) =>
  request<Record<string, CostPending["timing"]>>("/quotes/" + quote + "/cost-progress", "POST", { tickets }, signal);
export const costStamps = (quote: string, known: Record<string, string>, grades: Record<string, string>,
  drafts: Record<string, Specs>, signal: AbortSignal) =>
  request<{ lines: Record<string, CostStamp>; catalogue: string }>("/quotes/" + quote + "/cost-stamps",
    "POST", { known, grades, drafts }, signal);
export const previewMaterialCost = (quote: string, line: string, revision: number, fields: Specs | undefined,
  grade: string | undefined, signal: AbortSignal, origin?: MaterialOrigin, partsOnly?: boolean) =>
  request<MaterialBreakdown | CostPending>("/quotes/" + quote + "/lines/" + line + "/material-preview",
    "POST", { revision, fields, grade, origin, partsOnly }, signal);

export type LaborMethod = "JA" | "JE";
export interface LaborSetting {
  method: LaborMethod;
  discount: number;
  version: number;
}
export interface LaborRequest extends LaborSetting {
  revision: number;
  grade?: string;
  fields?: Specs;
}
export interface LaborResult {
  method: LaborMethod;
  discount: number;
  fixed: number;
  coefficient: number;
  netWeight: number;
  family: "steel" | "stainless";
  parts: {
    id: string; key: string; name: string; source: string; thickness: number; grade: string; assumed: boolean;
    volume: number; density: number | null; weight: number | null; excluded: boolean; quantity: number;
  }[];
  source: string;
  quantity: number;
  subtotal: number;
  total: number;
  trial: boolean;
  complete: true;
}
const laborPath = (quote: string, line: string) => "/quotes/" + quote + "/lines/" + line;
export const previewLabor = (quote: string, line: string, input: LaborRequest, signal: AbortSignal) =>
  request<LaborResult | CostPending>(laborPath(quote, line) + "/labor-preview", "POST", input, signal);
export const measureLabor = (quote: string, line: string, input: { revision: number; fields?: Specs; version: number }, signal: AbortSignal) =>
  request<{ measured: true } | CostPending>(laborPath(quote, line) + "/labor-preview", "POST",
    { ...input, measureOnly: true }, signal);
export const confirmLabor = (quote: string, line: string, input: LaborRequest) =>
  request<{setting: LaborSetting; result: LaborResult}>(laborPath(quote, line) + "/labor-setting", "PUT", input);

async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (method !== "GET") {
    headers["X-NODO-Request"] = "selection";
    if (body instanceof FormData) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body, (key, value) =>
        key === "temporaryPriceHistory" || key === "salesPriceSnapshot" ? undefined : value);
    }
  }
  try {
    res = payload instanceof FormData && method === "POST" ? await upload(base + path, payload, headers)
      : await fetch(base + path, { method, headers, body: payload, cache: "no-store", signal });
  } catch {
    throw new Error("未连接到选型服务。请恢复连接后重试。");
  }
  const data = await res.json().catch(() => null);
  // A proxy can close a successful response before the JSON is complete. Do not
  // treat a truncated cost payload as an empty, fully verified ledger.
  if (res.ok && /\/(cost-stamps|cost-progress|material-preview|labor-preview)$/.test(path)) {
    const valid = data && typeof data === "object" && !Array.isArray(data) && (
      path.endsWith("/cost-stamps") ? data.lines && typeof data.catalogue === "string"
        : path.endsWith("/cost-progress") || data.pending === true ||
          (path.endsWith("/material-preview") ? Array.isArray(data.plates) && Array.isArray(data.parts)
            : data.measured === true || Array.isArray(data.parts) && Number.isFinite(data.netWeight)));
    if (!valid) throw new Error("未连接到选型服务，成本数据接收不完整。");
  }
  if (data == null) {
    if (res.ok) return {} as T;
    throw new ApiError("选型服务暂时不可用。", res.status);
  }
  if (res.status === 404 && data.error === "接口不存在。" &&
      (path.endsWith("/files/replace") || path.endsWith("/calculate") || path.endsWith("/calculate-sales") || path.endsWith("/confirm-calculation") || path.endsWith("/quote-output"))) {
    throw new ApiError("当前本地服务版本较旧。重启本地服务后重试。", res.status);
  }
  if (!res.ok) throw new ApiError(data.error || "选型服务暂时不可用。", res.status);
  return data;
}
export function selectionMaterialOptions() {
  return request<{ configured: boolean; items: { value: string; label: string }[] }>("/materials");
}

export function selectionCoatingSpecifications() {
  return request<{ items: { value: string; label: string }[] }>("/coating-specifications");
}

export const selectionQuotes = () => request<SelectionDoc[]>("/quotes");
export const deletedQuoteDrafts = () => request<string[]>("/quotes/deleted-drafts");
export const checkQuoteDraftDeletion = (id: string) =>
  request<{ token: string; lines: Pick<SelectionLine, "key" | "revision">[] }>("/quotes/" + id + "/deletion");
export const deleteQuoteDraft = (id: string, token: string) =>
  request<{ id: string }>("/quotes/" + id + "/deletion", "POST", { token });
export const getSelection = (id: string, signal?: AbortSignal) => request<SelectionDoc>("/quotes/" + id, "GET", undefined, signal);
export type RevisionQuoteSheet = {
  quoteId: string;
  code: string;
  customer: string;
  round: number;
  version: string;
  status: "revision-preview";
  reviewSource: { round: number; lines: { key: string; revision: number }[]; outputRevision: number };
  date: string;
  freightCents: number;
  productFreightCents: Record<string, number>;
  amountCents: number;
  lines: { key: string; name: string; quantity: number; unit: string; specification: string;
    unitPriceCents: number; amountCents: number; note: string }[];
};
export const generateRevisionQuoteSheet = (id: string, source: RevisionQuoteSheet["reviewSource"],
  edits?: { key: string; revision: number; unitPriceCents?: number; note?: string }[]) =>
  request<{ sheet: RevisionQuoteSheet; generationId?: string; document?: SelectionDoc }>(
    "/quotes/" + id + "/revision-quote-sheet", "POST", { ...source, edits });
export type QuotePricingSettings = {
  batchLineKeys?: string[];
  lineDiscountFactors?: Record<string, number>;
  revision: number;
  projectFreightCents?: number;
  productFreightCents?: Record<string, number>;
  seriesDiscountFactors?: Record<string, number>;
  replaceLegacyFreight?: boolean;
};
export const saveQuotePricing = (id: string, pricing: QuotePricingSettings) =>
  request<SelectionDoc>("/quotes/" + id + "/pricing", "PUT", pricing);
export const saveQuoteOutput = (id: string, data: QuoteOutputUpdate) =>
  request<QuoteOutputSettings>("/quotes/" + id + "/quote-output", "PUT", data);
type SalesConfigurationLine = Pick<SalesPriceLine, "key" | "revision" | "factor"> & { configuration: Specs };
export const startDirectSelection = (id: string, kind: "contract" | "order", customerId: string, orderType: string) =>
  request<SelectionDoc>("/quotes/" + id + "/direct-start", "POST", { kind, customerId, orderType });
export const finishDirectSelection = (id: string, lines: SalesConfigurationLine[], outputRevision: number, amountCents: number, customerPdf?: {name: string; content: string}) =>
  request<{ id: string; kind: "contract" | "order" }>("/quotes/" + id + "/direct-finish", "POST", { lines, outputRevision, amountCents, customerPdf });
export const markQuoteGenerated = (id: string, signature: string, lines: SalesConfigurationLine[], outputRevision: number, pendingLines?: PendingLines) =>
  request<SelectionDoc>("/quotes/" + id + "/quote-generated", "POST", { signature, lines, outputRevision, pendingLines }, AbortSignal.timeout(60000));
type PendingLines = Pick<SelectionLine, "key" | "revision">[];
export const confirmSalesCalculation = (id: string, lines: SalesConfigurationLine[], pricing?: QuotePricingSettings, pendingLines?: PendingLines, signal?: AbortSignal) =>
  request<{ selection: SelectionDoc; result: SalesPriceResult }>("/quotes/" + id + "/confirm-calculation", "POST", { lines, pricing, pendingLines }, signal);
export function uncertainWrite(error: unknown) {
  return error instanceof ApiError ? [408, 409, 412].includes(error.status) || error.status >= 500 :
    error instanceof Error && /未连接到选型服务|选型回执不完整/.test(error.message);
}
export const calculateQuote = (id: string, input: CalculationInput) =>
  request<CalculationResult>("/quotes/" + id + "/calculate", "POST", input);
export const calculateSalesQuote = (id: string, lines: SalesPriceLine[], pendingLines?: PendingLines, refreshSalesPrices?: boolean, signal?: AbortSignal) =>
  request<SalesPriceResult>("/quotes/" + id + "/calculate-sales", "POST", { lines, pendingLines, refreshSalesPrices }, signal);
export const draftQuoteDrawings = (id: string) => request<Original[]>("/quotes/" + id + "/drawings");
export const draftDrawingHistory = (id: string) => request<Original[]>("/quotes/" + id + "/drawings/history");
type DraftDrawingUpdate = { files: Original[]; uploaded: string; previousDrawings?: Original[] };
function sendDraftDrawing(id: string, file: File, replaced?: { id: string; revisionLabel: string }) {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("quote", JSON.stringify({ name: file.name, replaceId: replaced?.id, revisionLabel: replaced?.revisionLabel }));
  return request<DraftDrawingUpdate>("/quotes/" + id + "/drawings" + (replaced ? "/replace" : ""), "POST", form);
}
export const uploadDraftQuoteDrawing = (id: string, file: File) => sendDraftDrawing(id, file);
export function importQuoteDrawing(id: string, file: File, relativePath: string, replace?: {fileId: string; revision: number}) {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("quote", JSON.stringify({name: file.name, relativePath, replaceId: replace?.fileId, revision: replace?.revision}));
  return request<{status: "added" | "duplicate" | "conflict" | "replaced"; key: string; fileId: string; revision: number}>(
    "/quotes/" + id + "/import-drawing", "POST", form);
}
export async function replaceDraftDrawing(id: string, replaced: Original, file: File, revisionLabel = "") {
  try { await draftDrawingHistory(id); }
  catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new Error("当前本地服务版本较旧。重启本地服务后即可替换图纸。");
    throw error;
  }
  return sendDraftDrawing(id, file, { id: replaced.id, revisionLabel });
}
export const costingReceipts = () => request<Receipt[]>("/inbox");
export interface NewQuoteProduct {
  key: string; name: string; quantity: string; unit: string; selectionFields?: Specs;
  cabinetSource?: { key: string; revision: number; fields?: Specs };
}
export type NewQuoteAccessoryBatch = {
  cabinetSource: NonNullable<NewQuoteProduct["cabinetSource"]>;
  products: (Omit<NewQuoteProduct, "cabinetSource"> & { selectionFields: Specs })[];
};
export type ProductAction = { key: string } & (
  | { action: "copy"; fields: Specs }
  | { action: "rename"; name: string }
  | { action: "delete" }
  | { action: "disposition"; state: "later" | "cancelled" | "active" }
  | { action: "move"; index: number }
);
export type ProductBatchAction =
  | { action: "copyMany"; items: { key: string; fields: Specs }[] }
  | { action: "deleteMany"; items: { key: string }[] };
export const changeQuoteProduct = (doc: SelectionDoc, action: ProductAction | ProductBatchAction) =>
  request<SelectionDoc>("/quotes/" + doc.id + "/products", "POST", {
    ...action, lines: doc.lines.map(({ key, revision }) => ({ key, revision })),
  });
export async function appendQuoteProduct(id: string, product: NewQuoteProduct | NewQuoteAccessoryBatch) {
  const saved = await request<SelectionDoc>("/quotes/" + id + "/lines", "POST", product);
  if ("products" in product) {
    const lines = new Set(saved.lines?.map(row => row.key));
    if (!lines.has(product.cabinetSource.key) || product.products.some(row => !lines.has(row.key))) {
      throw new Error("独立附件保存结果接收不完整，请保留选择并重试。");
    }
  }
  return saved;
}
export const saveBidTracking = (id: string, previous: SelectionDoc["bid"], bid: NonNullable<SelectionDoc["bid"]>) =>
  request<SelectionDoc>("/quotes/" + id + "/bid-tracking", "PUT", { previous, bid });
export async function openSelection(
  quote: Pick<SalesDraft, "id" | "intake" | "customer" | "subject"> & { selection?: SelectionDoc },
) {
  const record = quote.intake;
  if (quote.selection) return getSelection(record.requestId);
  try {
    return await getSelection(record.requestId);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  const form = new FormData();
  let index = 0;
  for (const line of record.lines) await requireSeriesFields(line.selectionFields);
  const lines = record.lines.map((line) => ({
    ...line,
    revisionLabel: line.revision,
    files: line.files.map((file) => {
      if (!(file instanceof Blob)) throw new Error("原件未载入，请重新打开报价。");
      const part = "file" + index++;
      form.append(part, file, file.name);
      return { part, name: file.name };
    }),
  }));
  form.append(
    "quote",
    JSON.stringify({
      ...record,
      id: record.requestId,
      code: quote.id,
      customer: quote.customer,
      subject: quote.subject,
      lines,
    }),
  );
  return request<SelectionDoc>("/quotes", "POST", form);
}
export function previewQuoteRemark(id: string, lineId: string, revision: number, fields: Specs) {
  return request<{ remark: string }>("/quotes/" + id + "/lines/" + lineId + "/remark-preview", "POST", { revision, fields });
}
export async function saveSelection(
  id: string,
  line: SelectionLine,
  fields: Specs,
  status: "draft" | "confirmed",
  revision = line.revision,
  unitPriceCents?: number,
  signal?: AbortSignal,
) {
  await requireSeriesFields(fields);
  return request<SelectionDoc>("/quotes/" + id + "/lines/" + line.key, "PUT", {
    revision,
    fields,
    status,
    unitPriceCents,
  }, signal);
}
export const costingUrl = (id: string) => origin+"/costing?receipt="+encodeURIComponent(id);
export function sendToCosting(id: string, lines: SelectionLine[]) {
  return request<SelectionDoc>("/quotes/" + id + "/submit", "POST", {
    lines: lines.map(({ key, revision }) => ({ key, revision })),
  });
}
export function resubmitQuoteReview(id: string, round: number, lines: SelectionLine[], orderNature: NonNullable<QuoteOutputSettings["orderNature"]>, generationId?: string) {
  return request<SelectionDoc>("/quotes/" + id + "/resubmit-review", "POST", {
    round,
    orderNature,
    generationId,
    lines: lines.map(({ key, revision }) => ({ key, revision })),
  });
}
export function submitQuoteReview(id: string, outputRevision: number, lines: (SalesPriceLine & { configuration: Specs })[], orderNature: NonNullable<QuoteOutputSettings["orderNature"]>, direct = false, generatedAt?: string) {
  return request<SelectionDoc>("/quotes/" + id + (direct ? "/finalize-own" : "/submit-review"), "POST", { outputRevision, lines, orderNature, generatedAt });
}
export function supplement(id: string, line: SelectionLine, files: File[], revisionLabel: string, draftDrawingIds: string[], replaceId?: string) {
  const form = new FormData();
  const manifest = files.map((file, i) => {
    const part = "f" + i;
    form.append(part, file, file.name);
    return { part, name: file.name };
  });
  form.append("quote", JSON.stringify({ revision: line.revision, revisionLabel, files: manifest, draftDrawingIds, replaceId }));
  return request<SelectionDoc>("/quotes/" + id + "/lines/" + line.key + "/files" + (replaceId ? "/replace" : ""), "POST", form);
}
export const explain = (e: unknown) => (e instanceof Error ? e.message : "无法完成操作，请重试。");
import type { QuoteAccessory, QuoteCostLine, QuoteDetailLine } from "./quote-detail-tabs";

export type CalculationInput = {
  coefficients: Record<string, number>;
  lines: { key: string; revision: number; fields: Specs; factor: number }[];
};
export type SalesPriceLine = {
  key: string;
  revision: number;
  factor: number;
  fields: Pick<Specs, "series" | "quantity" | "width" | "height" | "depth" | "material" | "extras"> & {
    model?: string;
    kind?: string;
    cabinetMaterial?: Specs["cabinetMaterial"];
    mountMaterial?: Specs["mountMaterial"];
    panelChoices?: Specs["panelChoices"];
    doorLock?: DoorLockChoice;
    innerEquipment?: InnerEquipment;
    temporaryPrices?: Specs["temporaryPrices"];
    unit?: string;
    frontDoor?: string;
    doorHinge?: string;
    baseHeight?: string;
    thickness?: string;
    accessoryFacePrice?: string;
    catalogParts?: Partial<Record<keyof QuoteParts,
      Pick<NonNullable<QuoteParts["accessory"]>[number], "id" | "revision" | "perUnit">[]>>;
    accessories?: Pick<NonNullable<QuoteParts["accessory"]>[number], "id" | "revision" | "perUnit">[];
    purchased?: Pick<NonNullable<QuoteParts["auxiliary"]>[number], "id" | "revision" | "perUnit">[];
  };
};
export type PriceBreakdownLine = { lineId?: string; name: string; specification?: string; amount?: number };
export type SalesPriceResult = {
  quote: number; freight?: number; total: number;
  fixed: PriceBreakdownLine[];
  discounted: PriceBreakdownLine[];
  lines: QuoteDetailLine[]; accessories: QuoteAccessory[];
  priceAudit?: Record<string, import("./quote-price-audit").QuotePriceAudit & AccessoryPriceAudit>;
};
export type CalculationResult = SalesPriceResult & {
  freight: number; costSummary: Record<string, number>; costs: QuoteCostLine[];
};
