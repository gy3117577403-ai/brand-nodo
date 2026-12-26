import { beijingQuoteDayKey } from "./recent-quote-data";

export type QuoteRecordFields = {
  validUntil?: string | null;
  bidOutcome?: string | null;
  lossReason?: string | null;
  holdReason?: string | null;
  recoveryReason?: string | null;
};

export function quoteRecordStatus(stage: string | undefined, sent: boolean, validUntil: string | null | undefined, now: number) {
  switch (stage) {
    case "作废": case "已作废": case "撤回": case "已撤回": return "作废";
    case "输单": case "丢单": case "lost": return "输单";
    case "搁置": case "hold": return "搁置";
    case "已转销售订单": case "已转订单": case "ordered": return "已转订单";
    case "赢单": case "已签章": return "已签章";
  }
  if (!sent && !["已报价", "已发", "已发送报价单"].includes(stage ?? "")) return "草稿";
  if (validUntil) {
    const expired = /^\d{4}-\d{2}-\d{2}$/.test(validUntil)
      ? validUntil < beijingQuoteDayKey(now)
      : Date.parse(validUntil) < now;
    if (expired) return "过期";
  }
  return "已发";
}

export function quoteBidResult(value?: string | null) {
  if (value === "won" || value === "中标") return "中标";
  if (value === "lost" || value === "失标" || value === "未中标") return "未中标";
  if (value === "弃标") return "弃标";
  return "";
}
