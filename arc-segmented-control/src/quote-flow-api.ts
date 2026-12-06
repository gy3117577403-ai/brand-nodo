import { workspaceApiOrigin } from "./selection-api";

const base = workspaceApiOrigin + "/api/quote-flow/versions";
export const quoteChannelLabels = { email: "邮件", wechat: "微信", platform: "客户平台", other: "其他" };
export const quoteOutcomeLabels = {
  received: "客户已收到",
  negotiating: "议价中",
  drawing_change: "要求改图",
  price_change: "要求改价",
  other: "其他反馈",
};

export interface ApprovedLine {
  lineId: string;
  name: string;
  specification: string;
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
  id: string;
  quoteId: string;
  number: number;
  code: string;
  version: string;
  customer: string;
  subject: string;
  owner: string;
  amountCents: number;
  validUntil: string | null;
  approvedAt: string;
  approvedBy: string;
  approvalRef: string;
  material: string;
  process: string;
  dispatch: QuoteDispatch | null;
  nextFollowup: QuoteFollowup | null;
  firstLine: ApprovedLine;
  lineCount: number;
}

export interface QuoteVersion extends QuoteVersionSummary {
  lines: ApprovedLine[];
  followups: QuoteFollowup[];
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
  if (!response.ok || !data) throw new Error(data?.error ?? "暂时无法读取报价服务。");
  return data;
}

export const listQuoteVersions = () => request<QuoteVersionSummary[]>("");
export const readQuoteVersion = (id: string, signal?: AbortSignal) =>
  request<QuoteVersion>("/" + encodeURIComponent(id), undefined, signal);
export const registerQuoteDispatch = (id: string, body: QuoteDispatch) =>
  request<QuoteVersion>("/" + encodeURIComponent(id) + "/dispatch", body);
export const saveQuoteFollowup = (id: string, body: Omit<QuoteFollowup, "recordedAt"> & { previousId: string | null }) =>
  request<QuoteVersion>("/" + encodeURIComponent(id) + "/followups", body);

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
