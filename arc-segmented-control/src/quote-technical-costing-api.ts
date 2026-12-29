import type { Original } from "./selection-api";
import { trialPrefix } from "./trial-route";

export type CostingRequestSummary = {
  id: string; code: string; customer: string; assignee: string;
  state: "pending" | "working" | "done" | "superseded";
  assignedToMe: boolean; canAssign: boolean; canEdit: boolean;
};
export type CostingEntry = { id: string; name: string; kind: "柜体" | "附件"; specification: string;
  material: string; quantity: number | string; unit: string; perCabinet?: boolean };
export type CostingProduct = { id: string; name: string; quantity: string; unit: string; revisionLabel: string;
  files: Original[]; entries: CostingEntry[] };
export type CostingResults = Record<string, Record<number, string>>;
type Designer = { id: string; name: string };
export type CostingRequest = CostingRequestSummary & { products: CostingProduct[]; fields: string[]; results: CostingResults;
  revision: number; assigneeId?: string | null; designers: Designer[] };
type SalesCosting = { request: CostingRequest | null; products: CostingProduct[]; designers: Designer[] };

const base = trialPrefix + "/api/quote-technical-costing";
export const costingStatus = { pending: "待技术分配", working: "技术核算中", done: "技术核算完成", superseded: "已换版" };
export const costingDrawingUrl = (task: string, file: string) => base + "/" + encodeURIComponent(task) + "/files/" + encodeURIComponent(file);

export function costingEntryLabel(entry: CostingEntry) {
  const named = entry.name !== entry.kind && !/^\d+$/.test(entry.name.trim());
  return named ? entry.kind + " · " + entry.name : entry.kind;
}

export function costingFieldUnit(label: string) {
  const key = label.normalize("NFKC").trim().toLowerCase();
  if (key === "重量" || key === "重量(kg)") return "kg";
  if (["板厚", "厚度", "板厚(mm)", "厚度(mm)"].includes(key)) return "mm";
  return "";
}

async function request<T>(suffix: string, body?: object): Promise<T> {
  const result = await fetch(base + suffix, body && { method: "POST",
    headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
    body: JSON.stringify(body),
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data) throw new Error(data?.error ?? "技术核算暂不可用，请重试。");
  return data;
}

export const quoteCostingRequest = (quoteId: string) =>
  request<SalesCosting>("?quote=" + encodeURIComponent(quoteId));
export const requestQuoteCosting = (quoteId: string, fields: string[], person: string) =>
  request<SalesCosting>("", { quoteId, fields, person });
export const getCostingTask = (id: string) => request<CostingRequest>("/" + encodeURIComponent(id));
export const updateCostingTask = (task: CostingRequest, values: {
  action: "assign" | "save" | "complete"; person?: string; results?: CostingResults
}) => request<CostingRequest>("/" + encodeURIComponent(task.id), { ...values, revision: task.revision });
