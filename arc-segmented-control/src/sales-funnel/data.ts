import { beijingQuoteDayKey, quoteDayMs, sentQuoteAmountCents } from "../recent-quote-data";
import { linksToQuote, type WorkbenchContract, type WorkbenchOrder } from "../home-order-data";
import type { SentQuote } from "../home-quote-followup";
import { quoteOrderLink } from "../sales-home-presentation";

type Quote = SentQuote & Parameters<typeof quoteOrderLink>[0] & { customerFeedback?: string };
export type Person = { id: string; name: string };
export type Stage = "sent" | "won" | "converted" | "signed";
export type View = Stage | "conversion" | "win";
export type Filter = "all" | "converted" | "unconverted" | "partial" | "won" | "lost" | "pending";
export type Entry = {
  key: string;
  quote: Quote;
  code: string;
  customer: string;
  owner: string;
  ownerId: string;
  day: string;
  amount: number | null;
  feedback: "won" | "lost" | "pending";
  signed: string;
  orders: { id: string; version?: string }[];
  partial: boolean;
};

export const viewTitles = {
  sent: "已发出", won: "已中标", converted: "已转订单", signed: "已签合同",
  conversion: "报价转订单率", win: "报价中标率",
};
export const filters = {
  all: "全部", converted: "已转订单", unconverted: "未转订单", partial: "部分转单",
  won: "中标", lost: "失标", pending: "待反馈",
};
export const pageSize = 10;

export function funnelPeriod(now: number) {
  return { from: beijingQuoteDayKey(now - 29 * quoteDayMs), through: beijingQuoteDayKey(now) };
}

// One quote, one first issue. Subsequent versions do not inflate the base or restart the 30 days.
// Use the same matching rules as the ledger for attribution, but require an exact
// version and known line quantities before suggesting a shortfall.
export function funnelEntries(quotes: readonly Quote[], orders: readonly WorkbenchOrder[] | null,
  contracts: readonly WorkbenchContract[] | null, now: number, fallback: Person): Entry[] {
  const { from, through } = funnelPeriod(now);
  const records = new Map<string, Quote[]>();
  for (const quote of quotes) {
    if (!Number.isFinite(Date.parse(quote.issuedAt))) continue;
    const key = quote.requestId || JSON.stringify([quote.ownerId ?? quote.owner, quote.id]);
    const versions = records.get(key);
    if (versions) versions.push(quote);
    else records.set(key, [quote]);
  }
  const rows: Entry[] = [];
  for (const [key, versions] of records) {
    const quote = versions.reduce((a, b) => Date.parse(a.issuedAt) <= Date.parse(b.issuedAt) ? a : b);
    const day = beijingQuoteDayKey(Date.parse(quote.issuedAt));
    if (day < from || day > through) continue;
    const references = versions.map(v => ({
      quoteId: v.requestId, code: v.id, versionId: v.versionId, version: v.version ?? undefined,
    }));
    const matches = (source: WorkbenchContract["sourceQuote"]) => references.some(ref => linksToQuote(source, ref));
    const linked = [...new Map((orders ?? []).filter(order =>
      (!quote.ownerId || order.owner === quote.ownerId) && matches(order.sourceQuote)
    ).map(order => [order.id, order])).values()];
    const signed = contracts?.find(c => c.signedOn && matches(c.sourceQuote))?.signedOn
      ?? linked.find(o => o.contract?.signedOn)?.contract?.signedOn ?? "";
    const outcome = quote.customerOutcome ?? quote.customerFeedback ?? quote.nextFollowup?.outcome;
    const partial = linked.length > 0 && versions.some(v =>
      v.versionId && linked.every(order => order.sourceQuote.versionId === v.versionId) &&
      quoteOrderLink(v, linked).partial
    );
    rows.push({
      key, quote, code: [quote.id, quote.version].filter(Boolean).join(" / "), customer: quote.customer,
      ownerId: quote.ownerId ?? fallback.id, owner: quote.owner?.trim() || fallback.name, day,
      amount: quote.amountCents != null || (quote.unitPrice != null && quote.quantity != null)
        ? sentQuoteAmountCents(quote) / 100 : null,
      feedback: outcome === "won" || outcome === "lost" ? outcome : "pending",
      signed, partial,
      // The first issue supplies the date and price. Show the source of an order
      // explicitly when the customer placed it against a different revision.
      orders: linked.map(({ id, sourceQuote }) => {
        const version = (sourceQuote?.versionId && versions.find(v => v.versionId === sourceQuote.versionId)?.version)
          || sourceQuote?.version;
        return version && version !== quote.version ? { id, version } : { id };
      }),
    });
  }
  return rows;
}

export function summarize(rows: Entry[]) {
  const won = rows.filter(row => row.feedback === "won");
  const converted = rows.filter(row => row.orders.length > 0);
  return {
    sent: rows, won, converted, partial: converted.filter(row => row.partial), signed: rows.filter(row => row.signed),
    reviewed: won.length + rows.filter(row => row.feedback === "lost").length,
  };
}

export type Totals = ReturnType<typeof summarize>;
export function stats(totals: Totals, view: View) {
  const numerator = totals[view === "conversion" ? "converted" : view === "win" ? "won" : view].length;
  const denominator = view === "win" ? totals.reviewed : totals.sent.length;
  const ratio = denominator ? numerator / denominator : null;
  const percent = ratio === null ? "—" : Number((ratio * 100).toFixed(1)) + "%";
  return { numerator, denominator, ratio, percent };
}

export function detailFilters(view: View, rows: Entry[]): Filter[] {
  if (view === "win") return ["all", "won", "lost", "pending"];
  const extra: Filter[] = rows.some(row => row.partial) ? ["partial"] : [];
  if (view === "conversion") return ["all", "converted", "unconverted", ...extra];
  if (view === "converted" && extra.length) return ["all", ...extra];
  return ["all"];
}

export function matchingRows(rows: Entry[], filter: Filter, search: string) {
  const terms = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    switch (filter) {
      case "all": break;
      case "converted": if (!row.orders.length) return false; break;
      case "unconverted": if (row.orders.length) return false; break;
      case "partial": if (!row.partial) return false; break;
      default: if (row.feedback !== filter) return false;
    }
    if (!terms.length) return true;
    const text = [row.code, row.customer, row.owner, ...row.orders.flatMap(o => [o.id, o.version])].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

const collate = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function pageRows(rows: Entry[], sort: { key: string; direction: "asc" | "desc" }, page: number) {
  const ordered = [...rows].sort((a, b) => {
    if (sort.key === "amount" && (a.amount == null || b.amount == null)) {
      return Number(a.amount == null) - Number(b.amount == null);
    }
    const delta = sort.key === "amount" ? a.amount! - b.amount! :
      sort.key === "code" ? collate.compare(a.code, b.code) : a.day.localeCompare(b.day);
    return (sort.direction === "asc" ? delta : -delta) || collate.compare(a.code, b.code);
  });
  const pages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const current = Math.max(1, Math.min(page, pages));
  return { current, pages, items: ordered.slice((current - 1) * pageSize, current * pageSize) };
}

// Only connect adjacent, measurable bands. The centre of each band is its
// exact share of first issues. Equal counts have parallel edges.
export function bandPath(before: number | null, share: number, after: number | null) {
  const half = 98 * share;
  const top = before ? 49 * (share + before) : half;
  const bottom = after ? 49 * (share + after) : half;
  const radius = Math.min(4, top, bottom, half);
  // Keep the centre width exact. Match the slope at the centre and ease it to
  // zero at a local maximum, minimum or end so small bands never bulge.
  const slope = (bottom - half) * (half - top) > 0
    ? Math.sign(bottom - top) * Math.min(Math.abs(half - top), Math.abs(bottom - half)) / 3 : 0;
  const upper = top + (half - top) / 3;
  const lower = bottom + (half - bottom) / 3;
  return [
    "M", 100 - top + radius, 1, "H", 100 + top - radius,
    "Q", 100 + top, 1, 100 + top, 1 + radius,
    "C", 100 + upper, 10, 100 + half - slope, 14, 100 + half, 20,
    "C", 100 + half + slope, 26, 100 + lower, 30, 100 + bottom, 39 - radius,
    "Q", 100 + bottom, 39, 100 + bottom - radius, 39,
    "H", 100 - bottom + radius,
    "Q", 100 - bottom, 39, 100 - bottom, 39 - radius,
    "C", 100 - lower, 30, 100 - half - slope, 26, 100 - half, 20,
    "C", 100 - half + slope, 14, 100 - upper, 10, 100 - top, 1 + radius,
    "Q", 100 - top, 1, 100 - top + radius, 1, "Z",
  ].join(" ");
}
