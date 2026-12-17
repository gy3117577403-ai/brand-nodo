import {
  ArrowUpRight, ChartColumn, ClipboardList, FileText, Headset, ScrollText, Truck, Users,
} from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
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

interface ShortcutOptions {
  customers: string;
  allOrders?: string;
  contracts: string;
  delivery: string;
  finance: string;
  complaints: string;
  reports: string;
}

function HomeShortcuts({ options }: { options: ShortcutOptions }) {
  return <>
    <header className="home-quote-tab-heading"><h2 id="home-shortcuts-title">快捷入口</h2></header>
    <div className="home-shortcuts">
      <a href={options.customers} data-tone="blue"><span><Users /></span>客户档案</a>
      {options.allOrders && <a href={options.allOrders} data-tone="blue"><span><ClipboardList /></span>全部订单</a>}
      <a href={options.contracts}><span><FileText /></span>合同管理</a>
      <a href={options.delivery} data-tone="blue"><span><Truck /></span>交付管理</a>
      <a href={options.finance} data-tone="green"><span><ScrollText /></span>开票管理</a>
      <a href={options.complaints} data-tone="blue"><span><Headset /></span>客诉处理</a>
      <a href={options.reports}><span><ChartColumn /></span>数据报表</a>
    </div>
  </>;
}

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

export function mountHomeShortcuts(host: HTMLElement, options: ShortcutOptions) {
  const root = createRoot(host);
  root.render(<HomeShortcuts options={options} />);
}
