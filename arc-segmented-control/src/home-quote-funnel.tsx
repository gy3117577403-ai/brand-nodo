import { ChevronRight } from "lucide-react";
import { beijingQuoteDayKey, issuedQuotesInRange, quoteDayMs, type SentQuoteRecord } from "./recent-quote-data";
import "./home-quote-funnel.css";

const stages = [
  { id: "sent", label: "已发出" },
  { id: "confirmed", label: "客户确认" },
  { id: "contract", label: "合同" },
  { id: "ordered", label: "订单" }
];
const bandWidths = [168, 140, 112, 83, 57];

export function HomeQuoteFunnel({ quotes, now, unavailable, detailsHref }: {
  quotes: SentQuoteRecord[];
  now: number;
  unavailable: boolean;
  detailsHref: (from: string, through: string) => string;
}) {
  const from = beijingQuoteDayKey(now - 29 * quoteDayMs);
  const through = beijingQuoteDayKey(now);
  const sentCount = issuedQuotesInRange(quotes, from, through).length;

  return <section className="home-quote-card home-quote-funnel" aria-labelledby="home-quote-funnel-title">
    <header className="home-funnel-heading">
      <h2 id="home-quote-funnel-title">报价转化漏斗</h2><span>近 30 天</span>
    </header>
    <svg className="home-funnel-chart" viewBox="0 0 370 132" aria-hidden="true">
      {stages.map((stage, index) => {
        const top = index * 32 + 6;
        const bottom = top + 26;
        const topWidth = bandWidths[index];
        const bottomWidth = bandWidths[index + 1];
        return <path key={stage.id} data-known={index === 0 && !unavailable && sentCount > 0 || undefined}
          d={`M ${185 - topWidth} ${top} H ${185 + topWidth}
          Q ${184 + topWidth} ${top + 9} ${185 + bottomWidth} ${bottom}
          H ${185 - bottomWidth} Q ${186 - topWidth} ${top + 9} ${185 - topWidth} ${top} Z`} />;
      })}
    </svg>
    <ol className="home-funnel-stages" aria-label="转化阶段">
      {stages.map(({ id, label }, index) => <li key={id}>
        <span>{label}</span><strong className="tabular">{index === 0 && !unavailable ? sentCount : "—"}</strong>
      </li>)}
    </ol>
    <footer className="home-funnel-footer">
      <span>客户确认、合同和订单待接入</span>
      <a className="recent-quotes-details" href={detailsHref(from, through)}>发出明细 <ChevronRight size={13} aria-hidden="true" /></a>
    </footer>
  </section>;
}
