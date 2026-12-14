import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import type { SentQuote } from "./home-quote-followup";
import "./home-next-followup.css";

const previewLimit = 2;
const workbenchDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" });
const dateTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const time = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

export function scheduledFollowups(quotes: SentQuote[], now: number) {
  const today = workbenchDay.format(now);
  return quotes.flatMap(quote => {
    const next = quote.nextFollowup?.nextAt;
    if (!next) return [];
    const at = Date.parse(next);
    if (!Number.isFinite(at)) return [];
    return [{ quote, next, at, overdue: at < now, today: workbenchDay.format(at) === today }];
  }).sort((a, b) => a.at - b.at);
}

export function HomeNextFollowup({ items, quoteHref }: {
  items: ReturnType<typeof scheduledFollowups>;
  quoteHref: (quote: SentQuote, followup?: boolean) => string;
}) {
  const [showAll, setShowAll] = useState(false);
  const overdueCount = items.filter(item => item.overdue).length;
  const todayCount = items.filter(item => !item.overdue && item.today).length;
  const visibleItems = showAll ? items : items.slice(0, previewLimit);

  return <section className="home-next-followup" aria-label="下次跟进">
    {(todayCount > 0 || overdueCount > 0 || items.length > previewLimit) &&
      <div className="quote-followup-controls arc-workbench-theme">
        {overdueCount > 0 && <Badge className="quote-followup-count" tone="warning" size="sm">逾期 {overdueCount}</Badge>}
        {todayCount > 0 && <Badge className="quote-followup-count" tone="success" size="sm">今日 {todayCount}</Badge>}
        {items.length > previewLimit && <Button
          variant="ghost" size="sm" aria-expanded={showAll} aria-controls="home-next-followup-list"
          onClick={() => setShowAll(open => !open)}
        >{showAll ? "收起" : "查看全部"}</Button>}
      </div>}
    {visibleItems.length > 0 && <ul id="home-next-followup-list" className="quote-followup-list" role="list">
      {visibleItems.map(({ quote, next, at, overdue, today: dueToday }) => <li key={quote.versionId ?? quote.id}>
        <a className="quote-followup-original" href={quoteHref(quote, true)}
          aria-label={`查看原报价 ${quote.id} ${quote.version ?? ""}，${quote.customer}，${quote.subject}`}>
          <div className="quote-followup-identity">
            <strong title={quote.customer}>{quote.customer}</strong>
            <span className="quote-followup-reference">
              <span className="tabular">{quote.id}{quote.version && " / " + quote.version}</span>
              <span title={quote.subject}>{quote.subject}</span>
            </span>
          </div>
          <span className="quote-followup-when tabular" data-overdue={overdue || undefined} data-today={dueToday || undefined}>
            {overdue && <strong>逾期</strong>}
            <time dateTime={next}>{dueToday && !overdue ? "今天 " + time.format(at) : dateTime.format(at)}</time>
          </span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </li>)}
    </ul>}
  </section>;
}
