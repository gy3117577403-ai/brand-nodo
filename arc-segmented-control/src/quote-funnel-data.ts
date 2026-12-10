import { linksToQuote, type QuoteReference, type WorkbenchContract, type WorkbenchOrder } from "./home-order-data";
import type { SentQuote } from "./home-quote-followup";
import { beijingQuoteDayKey, quoteDayMs, sentQuoteAmountCents } from "./recent-quote-data";

export const funnelStages = [
  { id: "sent", label: "已发送" },
  { id: "won", label: "已中标" },
  { id: "signed", label: "已签合同" },
  { id: "converted", label: "已转订单" },
] as const;
export type FunnelStage = typeof funnelStages[number]["id"];
export type FunnelRate = "conversion" | "win";

export interface FunnelSourceQuote extends SentQuote {
  customerFeedback?: string;
}

export interface FunnelQuote {
  quote: FunnelSourceQuote;
  id: string;
  customer: string;
  owner: string;
  ownerId: string;
  sent: string;
  feedback: "won" | "lost" | "pending";
  signed: string;
  order: string;
  amount: number;
}

export interface FunnelCohort {
  id: string;
  owner: string;
  byStage: Record<FunnelStage, FunnelQuote[]>;
  reviewed: number;
}

export type FunnelPerson = { id: string; name: string };

export function quoteFunnelCohorts(quotes: FunnelSourceQuote[], orders: readonly WorkbenchOrder[] | null,
  contracts: readonly WorkbenchContract[] | null, now: number, salespeople: readonly FunnelPerson[], team: boolean) {
  const salesperson = salespeople[0] ?? { id: "", name: "本人" };
  const owners = new Map(salespeople.map(person => [person.id, person.name]));
  const firstIssues = new Map<string, FunnelSourceQuote>();
  for (const quote of quotes) {
    if (!Number.isFinite(Date.parse(quote.issuedAt))) continue;
    const key = quote.requestId ?? JSON.stringify([quote.ownerId ?? quote.owner, quote.id]);
    const prior = firstIssues.get(key);
    if (!prior || Date.parse(quote.issuedAt) < Date.parse(prior.issuedAt)) firstIssues.set(key, quote);
  }
  const from = beijingQuoteDayKey(now - 29 * quoteDayMs);
  const through = beijingQuoteDayKey(now);
  const sent = [...firstIssues.values()].filter(quote => {
    const day = beijingQuoteDayKey(Date.parse(quote.issuedAt));
    return day >= from && day <= through;
  });
  const rows: FunnelQuote[] = sent.map(quote => {
    const reference: QuoteReference = { quoteId: quote.requestId, code: quote.id, version: quote.version ?? undefined, versionId: quote.versionId };
    const order = orders?.find(order => (!quote.ownerId || order.owner === quote.ownerId) && linksToQuote(order.sourceQuote, reference));
    const signed = contracts?.find(contract => linksToQuote(contract.sourceQuote, reference) && contract.signedOn)?.signedOn
      ?? order?.contract?.signedOn ?? "";
    const outcome = quote.customerOutcome ?? quote.customerFeedback ?? quote.nextFollowup?.outcome;
    const feedback = outcome === "lost" || outcome === "won" ? outcome : "pending";
    return {
      quote, id: [quote.id, quote.version].filter(Boolean).join(" / "), customer: quote.customer,
      owner: quote.owner?.trim() || salesperson.name, ownerId: quote.ownerId ?? salesperson.id,
      sent: beijingQuoteDayKey(Date.parse(quote.issuedAt)),
      feedback, signed, order: order?.id ?? "", amount: sentQuoteAmountCents(quote) / 100,
    };
  });
  if (!team) return [summarizeFunnel(salesperson, rows)];
  for (const row of rows) if (!owners.has(row.ownerId)) owners.set(row.ownerId, row.owner);
  return [
    summarizeFunnel({ id: "team", name: "团队" }, rows),
    ...[...owners].map(([id, name]) => summarizeFunnel({ id, name }, rows.filter(row => row.ownerId === id))),
  ];
}

function summarizeFunnel(person: FunnelPerson, sent: FunnelQuote[]): FunnelCohort {
  return { id: person.id, owner: person.name, byStage: {
    sent,
    won: sent.filter(quote => quote.feedback === "won"),
    signed: sent.filter(quote => quote.signed),
    converted: sent.filter(quote => quote.order),
  }, reviewed: sent.filter(quote => quote.feedback !== "pending").length };
}

export const funnelPercent = (numerator: number, denominator: number) =>
  denominator ? `${(100 * numerator / denominator).toFixed(1)}%` : "—";
export const funnelRateLabels = { conversion: "报价转订单率", win: "报价中标率" } as const;

export function funnelRate(cohort: FunnelCohort, rate: FunnelRate) {
  return rate === "win"
    ? { numerator: cohort.byStage.won.length, denominator: cohort.reviewed, basis: "已登记中标或失标" }
    : { numerator: cohort.byStage.converted.length, denominator: cohort.byStage.sent.length, basis: "已发送" };
}
