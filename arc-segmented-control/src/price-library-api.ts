import { workspaceApiOrigin } from "./selection-api";

export type ModelKind = "accessory" | "auxiliary";
export type PriceKind = ModelKind | "sheet" | "coating" | "packaging";
export const priceKinds: PriceKind[] = ["accessory", "auxiliary", "sheet", "coating", "packaging"];
export const priceLabels: Record<PriceKind, string> = {
  accessory: "附件库",
  auxiliary: "辅料库",
  sheet: "板料价格",
  coating: "喷涂价格",
  packaging: "包装价格",
};
export const modelKinds: ModelKind[] = ["accessory", "auxiliary"];
export type ModelContext = { quote: string; line: string };
export type PriceBasis = "参考价" | "业务价" | "试算参考价";

export type PriceRecord = {
  id: string;
  kind: PriceKind;
  code: string;
  name: string;
  specification: string;
  category: string;
  unit: string;
  measure: string;
  price: string | null;
  basis: PriceBasis;
  note: string;
  revision: number;
  version: number | null;
  effectiveFrom: string;
  modelCode: string;
  modelStatus: string;
  meshUrl: string | null;
  imageUrl: string | null;
  image2x: string | null;
  editable: boolean;
};

export type PricePart = Pick<PriceRecord,
  "id" | "code" | "name" | "unit" | "measure" | "specification" | "version" | "price" | "basis" | "note" | "revision"
> & { perUnit: number };
export type QuoteParts = Partial<Record<ModelKind, PricePart[]>>;

const base = workspaceApiOrigin + "/api/price-library";
export const viewerUrl = base + "/viewer.js";
export const assetUrl = (url: string) => workspaceApiOrigin + url;

async function read<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "价格资料暂不可用，请重试。");
  return data;
}

export function loadPrices(kind: PriceKind, context?: ModelContext, signal?: AbortSignal) {
  const query = new URLSearchParams({ kind, ...context });
  return read<{ items: PriceRecord[]; configured: boolean }>(base + "?" + query, { signal });
}

export function savePrice(record: PriceRecord, price: string, basis: PriceBasis, note: string) {
  return read<PriceRecord>(base + "/" + encodeURIComponent(record.id), {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-NODO-Request": "prices" },
    body: JSON.stringify({ revision: record.revision, price, basis, note }),
  });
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
