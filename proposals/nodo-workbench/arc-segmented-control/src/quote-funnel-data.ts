export const funnelOwners = ["团队", "李明", "章丹", "钱玉楠", "梅时敏"] as const;
export type FunnelOwner = (typeof funnelOwners)[number];
const exampleFrom = "2026-11-04";
const exampleThrough = "2026-12-03";

export const funnelStages = [
  { id: "sent", label: "已发送" },
  { id: "won", label: "已中标" },
  { id: "signed", label: "已签合同" },
  { id: "converted", label: "已转订单" }
] as const;
export type FunnelStage = (typeof funnelStages)[number]["id"];
export type FunnelRate = "conversion" | "win";

export interface FunnelQuote {
  id: string;
  customer: string;
  owner: Exclude<FunnelOwner, "团队">;
  sent: string;
  feedback: "won" | "lost" | "pending";
  signed: string;
  confirmed: string;
  order: string;
  amount: number;
}

// The design prototype's sample quotes and orders are independent of the local quote queue.
const [team, ...owners] = funnelOwners;
const exampleQuotes: FunnelQuote[] = Array.from({ length: 27 }, (_, index) => {
  const number = 301 + index;
  const fromOlderQuote = index >= 24;
  const sent = index < 6 ? `2026-11-${20 + index}` : index < 9 ? `2026-12-0${index - 5}`
    : fromOlderQuote ? `2026-10-${index - 14}` : `2026-11-${index < 15 ? index + 12 : index === 20 ? 30 : index + 7}`;
  const confirmed = index < 6 ? "2026-12-01" : index === 6 ? "2026-12-02" : index < 9 ? "2026-12-03"
    : fromOlderQuote ? `2026-12-0${index - 23}` : "";
  return {
    id: `BJ2026-${number}`,
    customer: `示例客户${String.fromCharCode(65 + index % 6)}`,
    owner: owners[index % owners.length],
    sent,
    feedback: index < 15 || fromOlderQuote ? "won" : index < 20 ? "lost" : "pending",
    signed: index === 9 ? "2026-12-03" : confirmed,
    confirmed,
    order: confirmed ? `S00${number}` : "",
    amount: 4860 + index * 1360
  };
});

export function exampleOrdersThisMonth(today: string) {
  const month = today.slice(0, 7);
  if (month !== exampleThrough.slice(0, 7)) return null;
  return exampleOrdersInRange(`${month}-01`, today);
}

export function exampleOrdersInRange(from: string, through: string) {
  return exampleQuotes.filter(quote => quote.order && quote.confirmed >= from && quote.confirmed <= through)
    .sort((a, b) => b.confirmed.localeCompare(a.confirmed));
}

export function summarizeFunnel(quotes: FunnelQuote[]) {
  const byStage = {
    sent: quotes,
    won: quotes.filter(quote => quote.feedback === "won"),
    signed: quotes.filter(quote => quote.signed),
    converted: quotes.filter(quote => quote.order)
  };
  return { byStage, reviewed: quotes.filter(quote => quote.feedback !== "pending").length };
}

const exampleCohort = exampleQuotes.filter(quote => quote.sent >= exampleFrom && quote.sent <= exampleThrough);
export const funnelExamples = funnelOwners.map(owner => ({
  owner,
  ...summarizeFunnel(owner === team ? exampleCohort : exampleCohort.filter(quote => quote.owner === owner))
}));
export type FunnelExample = (typeof funnelExamples)[number];

export const funnelPercent = (numerator: number, denominator: number) => denominator
  ? `${(100 * numerator / denominator).toFixed(1)}%` : "—";

export const funnelRateLabels = { conversion: "报价转订单率", win: "报价中标率" } as const;
export function funnelFeedbackRate(example: FunnelExample, result: "won" | "lost") {
  const rows = result === "won" ? example.byStage.won : example.byStage.sent.filter(quote => quote.feedback === "lost");
  return { rows, numerator: rows.length, denominator: example.reviewed };
}

export function funnelRate(example: FunnelExample, rate: FunnelRate) {
  if (rate === "win") {
    const { numerator, denominator } = funnelFeedbackRate(example, "won");
    return { numerator, denominator, basis: "已反馈" };
  }
  return { numerator: example.byStage.converted.length, denominator: example.byStage.sent.length, basis: "已发送" };
}
