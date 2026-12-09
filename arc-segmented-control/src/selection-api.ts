import type { SalesDraft } from "./quote-intake-store";
import type { QuoteParts } from "./price-library-api";
import type { CabinetStock, EngineeringSummary } from "./engineering-api";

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
  | "width"
  | "depth"
  | "height"
  | "requirements"
  | "drawingNo"
  | "baseHeight"
  | "doorHinge"
  | "structure";
export type Specs = Record<SpecKey, string> & {
  extras: { name: string; perUnit: number }[];
  evidence: Partial<Record<SpecKey, Point>>;
  catalogParts?: QuoteParts;
  sheetStock?: CabinetStock;
};
export type LineStatus = "draft" | "confirmed" | "missing" | "submitted";
export interface SelectionLine {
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
  files: Original[];
  revision: number;
  status: LineStatus;
  updated: string;
  reason: string;
  receipt: string | null;
  engineering?: EngineeringSummary;
  engineeringHistory?: EngineeringSummary[];
}
export interface SelectionDoc {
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
}
export interface Receipt extends Omit<SelectionDoc, "lines"> {
  line: SelectionLine;
  receipt: string;
  received: string;
  receiver: string;
  standardParts?: { name: string; perUnit: number }[];
  technicalReview?: Pick<EngineeringSummary, "id" | "drawingRevision" | "assignee" | "conclusion">;
}
export const statusNames: Record<LineStatus, string> = {
  draft: "待选型",
  confirmed: "已确认",
  missing: "待补件",
  submitted: "已交核算",
};
export const kindNames: Record<string, string> = { cabinet: "成套柜体", sheet: "钣金件", other: "其他产品" };
export const workspaceApiOrigin = location.origin === "http://127.0.0.1:53251" ? "http://127.0.0.1:53252" : location.origin;
const origin = workspaceApiOrigin;
const base = origin + "/api/selection";
export const pdfAssets = base + "/pdf-assets/";
export const selectionFileUrl = (id: string) => base + "/files/" + encodeURIComponent(id);
export const costingUrl = (id?: string | null) =>
  origin + "/costing" + (id ? "?receipt=" + encodeURIComponent(id) : "");
class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (method !== "GET") {
    headers["X-NODO-Request"] = "selection";
    if (body instanceof FormData) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  try {
    res = await fetch(base + path, { method, headers, body: payload, cache: "no-store" });
  } catch {
    throw new Error("未连接到选型服务。请恢复连接后重试。");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "选型服务暂时不可用。", res.status);
  return data;
}
export const selectionQuotes = () => request<SelectionDoc[]>("/quotes");
export const getSelection = (id: string) => request<SelectionDoc>("/quotes/" + id);
export const costingReceipts = () => request<Receipt[]>("/inbox");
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
export function saveSelection(
  id: string,
  line: SelectionLine,
  fields: Specs,
  status: Exclude<LineStatus, "submitted">,
  reason: string,
  revision = line.revision,
) {
  return request<SelectionDoc>("/quotes/" + id + "/lines/" + line.key, "PUT", {
    revision,
    fields,
    status,
    reason,
  });
}
export function sendToCosting(id: string, lines: SelectionLine[]) {
  return request<SelectionDoc>("/quotes/" + id + "/submit", "POST", {
    lines: lines.map(({ key, revision }) => ({ key, revision })),
  });
}
export function supplement(id: string, line: SelectionLine, files: File[], revisionLabel: string) {
  const form = new FormData();
  const manifest = files.map((file, i) => {
    const part = "f" + i;
    form.append(part, file, file.name);
    return { part, name: file.name };
  });
  form.append("quote", JSON.stringify({ revision: line.revision, revisionLabel, files: manifest }));
  return request<SelectionDoc>("/quotes/" + id + "/lines/" + line.key + "/files", "POST", form);
}
export const explain = (e: unknown) => (e instanceof Error ? e.message : "无法完成操作，请重试。");
