import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { sentQuoteAmountCents, type SentQuoteRecord } from "./recent-quote-data";
import type { QuoteFollowup } from "./quote-flow-api";
import "./home-quote-followup.css";

export interface SentQuote extends SentQuoteRecord {
  versionId?: string;
  approved?: { lineCount?: number; firstLine?: { name: string; specification?: string; unit?: string; quantity?: number } };
  requestId?: string;
  unit?: string;
  subject: string;
  specification: string;
  material?: string;
  process?: string;
  validUntil?: string | null;
  nextFollowup?: QuoteFollowup | null;
  customerOutcome?: "won" | "lost" | null;
  ownerId?: string;
}

interface QuoteLinks {
  quoteHref: (quote: SentQuote, followup?: boolean) => string;
  formatAmount: (amount: number) => string;
}

const reference = (quote: SentQuote) => quote.id + (quote.version ? " / " + quote.version : "");

export type QuoteHistoryProps = Pick<QuoteLinks, "quoteHref" | "formatAmount"> & {
  quotes: SentQuote[];
  pending?: boolean;
  unavailable?: boolean;
};

export function QuoteHistory({ quotes, quoteHref, formatAmount, pending, unavailable }: QuoteHistoryProps) {
  const [query, setQuery] = useState("");
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = quotes.filter(quote => {
    const text = [quote.material, quote.process, quote.specification, quote.subject, quote.customer, quote.id].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const emptyMessage = pending ? "正在读取报价…" : unavailable ? "暂时无法读取已发出报价"
    : query.trim() ? "没有匹配的报价" : "暂无已发出报价";
  return <div className="form-body">
    <label className="field">
      <span>搜索已发出报价</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索材质、工艺、型号、客户或单号" />
    </label>
    {matches.length > 0 ? <ul className="quote-history-results" aria-label="历史报价">
      {matches.map(quote => <li key={quote.versionId ?? quote.id}>
        <a href={quoteHref(quote)} className="quote-history-row">
          <div><strong>{quote.subject}</strong><span>{[reference(quote), quote.material, quote.process].filter(Boolean).join(" · ")}</span></div>
          <span className="quote-history-price tabular">
            {quote.unitPrice === null ? formatAmount(sentQuoteAmountCents(quote) / 100)
              : formatAmount(quote.unitPrice) + " / " + (quote.unit || "件")}
          </span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </li>)}
    </ul> : <p className="quote-tool-description" role="status">{emptyMessage}</p>}
  </div>;
}
