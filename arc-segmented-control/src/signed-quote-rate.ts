import { beijingQuoteDayKey } from "./recent-quote-data";

type Quote = {
  key: string;
  firstSentAt?: string | null;
  sentAt?: string | null;
  signedAt?: string | null;
  status?: string;
  stage?: string;
};

const withdrawn = new Set(["撤回", "已撤回", "撤单", "已撤单", "撤销", "已撤销", "作废", "已作废", "void", "withdrawn"]);
const day = (value?: string | null) => {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? beijingQuoteDayKey(time) : "";
};

export function signedQuoteCounts(quotes: readonly Quote[], start: string, end: string) {
  const issued = new Map<string, string>();
  const signatures = new Map<string, Set<string>>();
  for (const quote of quotes) {
    if (withdrawn.has(quote.status ?? quote.stage ?? "")) continue;
    const sent = day(quote.firstSentAt ?? quote.sentAt);
    const signed = day(quote.signedAt);
    const first = issued.get(quote.key);
    if (sent && (!first || sent < first)) issued.set(quote.key, sent);
    if (signed && signed <= end) {
      const days = signatures.get(quote.key) ?? new Set<string>();
      days.add(signed);
      signatures.set(quote.key, days);
    }
  }
  let sent = 0;
  let won = 0;
  for (const [key, firstSent] of issued) {
    if (firstSent < start || firstSent > end) continue;
    sent++;
    if ([...(signatures.get(key) ?? [])].some(signed => signed >= firstSent)) won++;
  }
  return { sent, won };
}

export const signedQuoteFormula = "签章成交率＝截至统计期末已完成双方签章的报价单数 ÷ 同批有效已发报价单数";
