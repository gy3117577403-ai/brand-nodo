import { workspaceApiOrigin } from "./selection-api";
import { clearWorkspaceSnapshots, refreshSnapshot } from "./workspace-snapshot";
import { partLabels } from "./part-labels";
import { permitsLockSelection, trialCode } from "./door-lock-policy";

export type ModelKind = "accessory" | "auxiliary";
export type RateKind = "sheet" | "coating" | "packaging" | "freight";
export type PriceKind = ModelKind | RateKind;
export const priceKinds: PriceKind[] = ["accessory", "auxiliary", "sheet", "coating", "packaging", "freight"];
export const priceLabels: Record<PriceKind, string> = {
  accessory: partLabels.accessory + "库",
  auxiliary: partLabels.auxiliary + "库",
  sheet: "板料价格",
  coating: "喷涂价格",
  packaging: "包装价格",
  freight: "运费单价",
};
export const modelKinds: ModelKind[] = ["accessory", "auxiliary"];
export const isModelKind = (kind: string): kind is ModelKind => kind === "accessory" || kind === "auxiliary";
export type ModelContext = { quote?: string; line?: string; model?: string; series?: string };
export type CabinetTarget = { code: string; name: string; displayCode: string; parent: string; active: boolean; aliases: string[] };
export type MaterialCatalog = {
  structure?: { revision:number; order:string[]; defaults:string[] };
  canRetire?: boolean;
  preferenceKey?: string;
  relations?:Record<string,Record<string,{name:string;direction:"child"|"parent";models:string[]}>>;
  families: (CabinetTarget & { models: CabinetTarget[] })[];
  strict: string[];
  cabinetIndex: Record<string, CabinetTarget>;
  categories: { name: string; scope: ModelKind | "both" }[];
};
export type PriceBasis = "参考价" | "业务价" | "试算参考价";

export type CostBinding = { rule: number; material?: string; cabinet?: Record<string, number> };
export type CostStep = { label: string; expression: string; unit: string; tokens: (number | string)[] };
export type CostRule = {
  id: number; name: string; group: string; series: string; unit: string;
  references?: { model: string; dims: Record<string, number>; sale: string; unit: string; row: number }[];
  dimensions: string[]; defaults: Record<string, number>; steps: CostStep[];
};
export type CostLibrary = {
  referenceMaterial?: string;
  materials: { code: string; density?: number; price?: number; spray: number; rateIssue?: string }[];
  rules: CostRule[];
};
export type FacePrice = {
  rule: number; ruleVersion: string; material: string; dims: Record<string, number>;
  unit: string; sale: string; revision: number; actor: string; created: string;
};
export type FacePriceEntry = Omit<FacePrice, "actor" | "created"> & { id: string; faceRevision: number };

export type FreightMode = "auto" | "include" | "exempt" | "pending";
type FreightEdit = { freightMode: FreightMode; freightUnitKg?: string };
export type PriceRecord = {
  section?:string; sectionGroup?:string; sectionRank?:number;
  kitId?: string;
  kitRole?: "hinge" | "lock" | "top" | "bottom";
  kitName?: string;
  kitPartName?: string;
  freightMode?: FreightMode;
  freightUnitKg?: number;
  costRule?: CostBinding;
  firstCategory?: string | null;
  costRuleVersion?: string;
  facePriceIssue?: string;
  facePrices?: FacePrice[];
  aePick?:boolean; assemblyCount?:number|null;
  id: string;
  kind: PriceKind;
  code: string;
  name: string;
  specification: string;
  category: string;
  purpose?: string;
  fitting?: import("./fitting-layout").Definition;
  confirmedMounts?: Record<string,number>;
  unit: string;
  measure: string;
  salesPrice?: string | null;
  price: string | null;
  basis: PriceBasis;
  note: string;
  revision: number;
  version: number | null;
  effectiveFrom: string;
  modelCode: string;
  previewAsset?: string;
  previewKind?: "post03" | "post0301" | "plate" | "jk" | "gd60" | "gd100";
  modelNote?: string;
  material?: string;
  customModel?:boolean;
  modelFormat?:string;
  modelHistory?:{version:number;format:string;revision:number;fitting?:import("./fitting-layout").Definition}[];
  pricing?: import("./standard-config").Pricing;
  pieceUnit?: string;
  standard?: import("./standard-config").Standard;
  modelStatus: string;
  meshUrl: string | null;
  imageUrl: string | null;
  image2x: string | null;
  editable: boolean;
  selectable?: boolean;
  priceHidden?: boolean;
  targets?: string[];
  cabinetGroup?: string;
  managementVersion?: number;
  aeRule?: boolean;
  applicable?: boolean;
  density?: number;
  supplyCondition?: string;
};

export type DisplayDefault = {
  id:string;dims:Record<string,number>|null;ruleVersion:string;unit:string;
  specification:string;material:string;generation:number;
};

export type PriceList = {
  displayDefaults?:Record<string,DisplayDefault>;
  canChooseDisplay?:boolean;
  costLibrary?: CostLibrary;
  canMaintainFaces?: boolean;
  items: PriceRecord[];
  configured: boolean;
  canMaintain: boolean;
  canManage?: boolean;
  canInspect?: boolean;
  picking?: { model: string; series: string; strict: boolean };
  materialCatalog?: MaterialCatalog;
  canReadHistory: boolean;
};

export const recentPriceViewsEvent = "nodo-recent-price-views";

export type PriceChange = {
  price: string;
  basis: PriceBasis;
  note: string;
  details: Partial<Pick<PriceRecord,
    "specification" | "name" | "code" | "category" | "unit" | "effectiveFrom" | "density" | "supplyCondition" | "salesPrice">>;
};

export type QuoteUse = {
  code: string;
  quoteId: string | null;
  lineId: string;
  updated: string;
  status: string;
  price: string | null;
  perUnit: number;
  unit: string;
};

export type PricePart = Pick<PriceRecord,
  "id" | "code" | "name" | "unit" | "measure" | "specification" | "version" | "price" | "basis" | "note" | "revision"
> & { perUnit: number };
export type QuoteParts = Partial<Record<ModelKind, PricePart[]>>;

const base = workspaceApiOrigin + "/api/price-library";
export const viewerUrl = base + "/viewer.js";
export const assetUrl = (url: string) => workspaceApiOrigin + url;

export class PriceRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function read<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if([401,403,409].includes(response.status))clearWorkspaceSnapshots();
    throw new PriceRequestError(data.error || "价格资料暂不可用，请重试。", response.status);
  }
  if(init.method==="PUT"||init.method==="POST"&&
     !/\/(view|simulate|check|preview|mount-trial|mount-features|model-convert|mount-drawings)$/.test(url))clearWorkspaceSnapshots();
  return data;
}

export function loadPrices(kind: PriceKind, context?: ModelContext, signal?: AbortSignal) {
  const query = new URLSearchParams({ kind });
  if (context) {
    query.set("picking", "1");
    for (const [key, value] of Object.entries(context)) if (value) query.set(key, value);
  }
  const fetchList=(signal?:AbortSignal)=>read<PriceList>(base+"?"+query,{signal});
  return context?fetchList(signal):refreshSnapshot("price:"+kind,fetchList,signal);
}

// Assembly also needs linked components omitted by the picker. Never share
// this snapshot with the maintenance catalogue, which contains trial models.
export async function loadAssemblyPrices(kind:ModelKind,signal:AbortSignal,installed:string[]=[],context?:ModelContext){
  const query=new URLSearchParams({kind,assembly:"1"});
  const result=context?await loadPrices(kind,context,signal):await refreshSnapshot("price:assembly:"+kind,
    request=>read<PriceList>(base+"?"+query,{signal:request}),signal);
  const items=result.items.filter(permitsLockSelection);
  // An old project can still resolve its own pinned geometry. This record
  // cannot become a new selection or a replacement.
  if(kind==="auxiliary"&&installed.length){
    const pinned=new URLSearchParams({kind});
    if(context?.quote&&context.line){
      pinned.set("quote",context.quote);
      pinned.set("line",context.line);
    }
    for(const id of new Set(installed))pinned.append("assemblyItem",id);
    const history=await read<PriceList>(base+"?"+pinned,{signal});
    items.push(...history.items.filter(p=>installed.includes(p.id)&&trialCode(p.code)));
  }
  return {...result,items};
}

function write<T>(url: string, method: "PUT" | "POST", body: object, keepalive = false) {
  return read<T>(url, {
    method, keepalive,
    headers: { "Content-Type": "application/json", "X-NODO-Request": "prices" },
    body: JSON.stringify(body),
  });
}

export function materialRequest<T>(action: string, body?: object, signal?: AbortSignal) {
  const url = base + "/materials/" + action;
  return body === undefined ? read<T>(url, { signal }) : read<T>(url, {
    method: "POST", signal, headers: { "Content-Type": "application/json", "X-NODO-Request": "prices" },
    body: JSON.stringify(body),
  });
}

const recordUrl = (id: string) => base + "/" + encodeURIComponent(id);

export async function recordPriceView(id: string, version: number | null) {
  await write<{ id: string }>(recordUrl(id) + "/view", "POST", { version }, true);
  window.dispatchEvent(new Event(recentPriceViewsEvent));
}

export function savePrice(kind: PriceKind, change: PriceChange | (Pick<PriceChange, "details"> & {price?:string}) |
  { freight: FreightEdit }, record?: PriceRecord) {
  return record
    ? write<PriceRecord>(recordUrl(record.id), "PUT", { ...change, revision: record.revision })
    : write<PriceRecord>(base, "POST", { ...change, kind });
}

export function archivePrice(record: PriceRecord) {
  return write<{ id: string }>(recordUrl(record.id) + "/archive", "POST", { revision: record.revision });
}

export function loadPriceHistory(id: string, signal: AbortSignal) {
  return read<{ items: QuoteUse[] }>(recordUrl(id) + "/history", { signal });
}

export function loadFaceHistory(id: string, signal: AbortSignal) {
  return read<{ rows: FacePrice[] }>(base + "/face-prices?" + new URLSearchParams({ id }), { signal });
}

export function chooseDisplay(record:PriceRecord,anchor:string,generation:number,dims?:Record<string,number>,faceRevision=0){
  return write<DisplayDefault>(base+"/face-display","POST",{id:record.id,revision:record.revision,anchor,
    generation,dims,ruleVersion:record.costRuleVersion||"",faceRevision});
}

export function saveFacePrices(rows: FacePriceEntry[]) {
  return write<{ count: number }>(base + "/face-prices", "POST", { rows });
}

export type CabinetFacePrice = {
  series: string; serial: string | number; material: string;
  width: number; height: number; depth: number; unitPrice: number;
};

export function loadCabinetFaces(signal: AbortSignal) {
  return read<{ rows: CabinetFacePrice[] }>(base + "/cabinet-faces", { signal });
}

const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export function amount(price: string | number | null) {
  return price === null ? "待补价" : currency.format(Number(price));
}

export const modelStatus: Record<string, string> = {
  pending: "待工程核对",
  unlinked: "待关联模型",
  unmatched: "待匹配模型",
  retired: "模型已停用",
  no_mesh: "暂无三维",
  restricted: "当前岗位仅查看封面",
  available: "可预览三维",
};
