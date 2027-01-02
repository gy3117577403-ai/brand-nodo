import { workspaceApiOrigin } from "./selection-api";
import type { SelectionLine } from "./selection-api";
import type { WorkbenchOrder } from "./home-order-data";

const base = workspaceApiOrigin + "/api/quote-flow";

export const sentQuoteFilterStatuses = {
  waiting: "等待客户反馈",
  drawing_change: "要求改图",
  negotiating: "议价中",
} as const;

export const quoteChannelLabels = { email: "邮件", wechat: "微信", wecom: "企业微信", platform: "客户平台", other: "其他" };
export const quoteOutcomeLabels = {
  received: "客户已收到",
  negotiating: "议价中",
  drawing_change: "要求改图",
  price_change: "要求改价",
  won: "中标",
  lost: "失标",
  hold: "搁置",
  resume: "恢复跟进",
  reopen: "恢复跟进",
  other: "其他反馈",
};

export interface ApprovedLine {
  productKind?: string;
  lineId: string;
  name: string;
  specification: string;
  note?: string;
  quantity: number;
  unit: string;
  unitPriceCents: number;
  amountCents: number;
  drawing: string;
  revision: string;
  fileId: string | null;
}

export interface QuoteDispatch {
  occurredAt: string;
  channel: keyof typeof quoteChannelLabels;
  recipient: string;
}

export interface QuoteFollowup {
  id: string;
  lineId: string | null;
  outcome: keyof typeof quoteOutcomeLabels;
  note: string;
  nextAt: string | null;
  recordedAt: string;
}

export interface QuoteVersionSummary {
  quoteFamily?: import("./selection-api").QuoteFamily;
  relatedQuotes?: import("./selection-api").RelatedQuote[];
  id: string;
  quoteId: string;
  number: number;
  code: string;
  version: string;
  customer: string;
  customerId?: string;
  subject: string;
  owner: string;
  ownerId?: string;
  approvalRequired?: boolean;
  salesOrderId?: string;
  isExample?: boolean;
  amountCents: number;
  freightCents?: number;
  productFreightCents?: Record<string, number>;
  productDiscountFactors?: Record<string, number>;
  discountFactor?: number;
  validUntil: string | null;
  approvedAt: string;
  approvedBy: string;
  approvalRef: string;
  material: string;
  process: string;
  dispatch: QuoteDispatch | null;
  nextFollowup: QuoteFollowup | null;
  customerOutcome?: "won" | "lost" | null;
  versionOutcome?: "won" | "lost" | null;
  contractId?: string | null;
  simulation?: boolean;
  customerOutcomeNote?: string | null;
  customerHold?: { note: string; recordedAt: string } | null;
  customerRecovery?: { note: string; recordedAt: string } | null;
  bidResult?: string | null;
  firstFeedbackAt?: string | null;
  firstLine: ApprovedLine;
  lineCount: number;
}

export type PriceRevision = {
  version: string; round: number; reason: string; pending: boolean; token?: string;
  sheet?: {
    round: number; freightCents: number; productFreightCents: Record<string, number>;
    productDiscountFactors: Record<string, number>; amountCents: number;
    lines: { key: string; name: string; specification: string; unit: string; quantity: number;
      unitPriceCents: number; amountCents: number }[];
  };
};
export const revisePrices = (id: string, data: object) =>
  request<PriceRevision>("/versions/" + encodeURIComponent(id) + "/reprice", data);

export interface QuoteVersion extends QuoteVersionSummary {
  isQuoteOwner?: boolean;
  canFollowup?: boolean;
  priceAudit?: Record<string, import("./quote-project-cost").ProjectAudit & import("./selection-api").AccessoryPriceAudit & { factor?: number; discountable?: boolean }>;
  priceRevision?: PriceRevision;
  lines: ApprovedLine[];
  followups: QuoteFollowup[];
  simulationAttachment?: string;
  selection?: Pick<SelectionLine, "key" | "fields" | "files" | "revisionLabel">[];
}

export function quoteConfirmedForOrder(version?: QuoteVersionSummary | null) {
  return Boolean(version?.dispatch && version.versionOutcome === "won" && !version.customerHold &&
    version.customerOutcome !== "lost" && !version.simulation && !version.isExample);
}

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base + path, {
      cache: "no-store", signal,
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-NODO-Request": "quote-flow" },
        body: JSON.stringify(body),
      }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("暂时无法连接报价服务，请恢复连接后重试。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error ?? "暂时无法读取报价服务。"), { status: response.status });
  return data;
}

export const listSalesOrders = (signal?: AbortSignal) => request<{ orders: WorkbenchOrder[] | null }>("/orders", undefined, signal);
export const importSalesOrders = (manifest: object) => request<{ count: number }>("/orders", manifest);
export const listQuoteVersions = () => request<QuoteVersionSummary[]>("/versions");
export const readQuoteVersion = (id: string, signal?: AbortSignal) =>
  request<QuoteVersion>("/versions/" + encodeURIComponent(id), undefined, signal);
export const registerQuoteDispatch = (id: string, body: QuoteDispatch) =>
  request<QuoteVersion>("/versions/" + encodeURIComponent(id) + "/dispatch", body);
export const saveQuoteFollowup = (id: string, body: Omit<QuoteFollowup, "recordedAt"> & {
  previousId: string | null; actualDispatch?: QuoteDispatch;
}) =>
  request<QuoteVersion>("/versions/" + encodeURIComponent(id) + "/followups", body);
export type ContractTemplateInput = { template: "company" }
  | { template: "customer"; customerTemplate: { name: string; content: string } }
  | { template: "customer"; customerTemplateId: string };
export const generateQuoteContract = (id: string, body: ContractTemplateInput) =>
  request<QuoteVersion>("/versions/" + encodeURIComponent(id) + "/contract", body);
export const convertQuoteToSalesOrder = (id: string, body: {
  confirmedOn: string; due: string; quantities: Record<string, number>;
}) => request<{ id: string }>("/versions/" + encodeURIComponent(id) + "/order", body);

const beijingOffset = 8 * 60 * 60 * 1000;
const timestampFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatQuoteTime(value: string) {
  return timestampFormat.format(new Date(value));
}

export function quoteTimeInput(value: number | string, length = 16) {
  return new Date(new Date(value).getTime() + beijingOffset).toISOString().slice(0, length);
}

export const quoteInputTime = (value: string) => value + "+08:00";
