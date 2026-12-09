import { ArrowUpRight, CalendarClock, Clock3, History, Scale, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { createRoot } from "react-dom/client";
import Accordion from "./arc/accordion/accordion";
import ActionButton from "./arc/action-button/action-button";
import FloatingButtonGroup from "./arc/floating-button-group/floating-button-group";
import type { FloatingButtonGroupItem } from "./arc/floating-button-group/floating-button-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { HomeNextFollowup } from "./home-next-followup";
import { HomeQuoteFunnel } from "./home-quote-funnel";
import type { WorkbenchContract, WorkbenchOrder } from "./home-order-data";
import { sentQuoteAmountCents, type SentQuoteRecord } from "./recent-quote-data";
import type { QuoteFollowup } from "./quote-flow-api";
import "./home-quote-followup.css";

export interface SentQuote extends SentQuoteRecord {
  versionId?: string;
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
  detailsHref: (from: string, through: string) => string;
  salesperson?: string | { id: string; name: string };
  team?: boolean;
}

const reminderDays = 3;
const reminderWindow = `未来 ${reminderDays * 24} 小时内到期`;
const dayMs = 86_400_000;
const chinaDay = (timestamp: number) => Math.floor((timestamp + 8 * 3_600_000) / dayMs);
const expiryTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const materialCost = new Intl.NumberFormat("zh-CN", {
  style: "currency", currency: "CNY"
});
const kg = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 });
const reference = (quote: SentQuote) => quote.id + (quote.version ? " / " + quote.version : "");

function expiringQuotes(quotes: SentQuote[], now: number) {
  return quotes.flatMap(quote => {
    const validUntil = quote.validUntil;
    const timestamp = Date.parse(validUntil ?? "");
    if (!validUntil || !(timestamp > now && timestamp <= now + reminderDays * dayMs)) return [];
    const days = chinaDay(timestamp) - chinaDay(now);
    const relative = days === 0 ? "今天到期" : days === 1 ? "明天到期" : "剩 " + days + " 天";
    return [{ quote, validUntil, timestamp, relative, urgent: days <= 1 }];
  }).sort((a, b) => a.timestamp - b.timestamp);
}

function QuoteReminder({
  quote, validUntil, timestamp, urgent, quoteHref, formatAmount
}: ReturnType<typeof expiringQuotes>[number] & QuoteLinks) {
  const [copyFailed, setCopyFailed] = useState(false);
  const expiry = expiryTime.format(timestamp);
  const message = "您好，" + quote.subject + "的报价 " + reference(quote) + " 有效至 " + expiry +
    "。请问目前是否需要补充资料，或者方便告知预计确认时间？";

  return <div className="quote-reminder">
    <div className="quote-reminder-overview">
      <dl className="quote-reminder-facts">
        <div className="quote-reminder-deadline" data-urgent={urgent || undefined}>
          <dt className="sr-only">报价截止</dt>
          <dd><time dateTime={validUntil} className="tabular">{expiry}</time></dd>
        </div>
        <div>
          <dt className="sr-only">报价金额</dt>
          <dd className="tabular">{formatAmount(sentQuoteAmountCents(quote) / 100)}</dd>
        </div>
      </dl>
      <div className="quote-reminder-actions">
        <ActionButton
          className="quote-reminder-copy"
          label="复制话术"
          title="复制催单话术"
          pendingLabel="复制中"
          successLabel="已复制"
          onAction={async () => {
            await navigator.clipboard.writeText(message);
            setCopyFailed(false);
          }}
          onActionError={() => setCopyFailed(true)}
        />
        <a href={quoteHref(quote)} className="quote-reminder-link" aria-label={"查看原报价 " + reference(quote)}>
          原报价 <span className="quote-reminder-reference tabular">{reference(quote)}</span>
          <ArrowUpRight size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
    {copyFailed && <div className="quote-copy-fallback">
      <p role="alert">复制失败，可选中下方话术手动复制。</p>
      <textarea aria-label="催单话术" className="quote-tool-input" readOnly value={message} rows={3} />
    </div>}
  </div>;
}

function ToolDialog({ id, title, dialogRef, children }: {
  id: string;
  title: string;
  dialogRef: RefObject<HTMLDialogElement | null>;
  children: ReactNode;
}) {
  return <dialog ref={dialogRef} className="quote-tool-dialog" aria-labelledby={id + "-title"}>
    <header className="form-heading">
      <h2 id={id + "-title"}>{title}</h2>
      <button type="button" className="button ghost icon-button" aria-label={"关闭" + title} onClick={() => dialogRef.current?.close()}>
        <X size={17} aria-hidden="true" />
      </button>
    </header>
    {children}
  </dialog>;
}

function EstimateForm() {
  const [result, setResult] = useState<{ weight: number; cost: number | null } | null>(null);
  const [invalid, setInvalid] = useState(false);

  function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const weight = Number(fields.get("length")) * Number(fields.get("width")) *
      Number(fields.get("thickness")) * Number(fields.get("density")) / 1_000_000_000;
    const price = fields.get("price");
    const cost = price === "" ? null : weight * Number(price);
    if (!Number.isFinite(weight) || weight <= 0 || (cost !== null && !Number.isFinite(cost))) {
      setResult(null);
      setInvalid(true);
      return;
    }
    setResult({ weight, cost });
  }

  return <form onSubmit={calculate} onInput={() => { setResult(null); setInvalid(false); }}>
    <div className="form-body">
      <p className="quote-tool-description">按矩形毛坯估算理论单重，加工损耗另计。</p>
      <div className="quote-estimate-dimensions">
        <label className="field"><span>长度（mm）</span><input name="length" type="number" min="0.001" step="any" placeholder="1000" required /></label>
        <label className="field"><span>宽度（mm）</span><input name="width" type="number" min="0.001" step="any" placeholder="500" required /></label>
        <label className="field"><span>厚度（mm）</span><input name="thickness" type="number" min="0.001" step="any" placeholder="2" required /></label>
      </div>
      <div className="form-grid">
        <label className="field"><span>密度（kg/m³）</span><input name="density" type="number" min="0.001" step="any" defaultValue="7850" required /></label>
        <label className="field"><span>材料单价（元/kg）</span><input name="price" type="number" min="0" step="any" placeholder="可选" /></label>
      </div>
      {invalid && <p role="alert" className="quote-tool-description">请核对输入范围和单位。</p>}
      {result && <dl className="quote-estimate-result" aria-live="polite">
        <div><dt>理论单重</dt><dd className="tabular">{result.weight < .001 ? "< 0.001" : kg.format(result.weight)} kg</dd></div>
        <div><dt>材料费 / 件</dt><dd className="tabular">{result.cost === null ? "—" : materialCost.format(result.cost)}</dd></div>
      </dl>}
    </div>
    <div className="form-actions"><button type="submit" className="button primary">计算</button></div>
  </form>;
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

const salesToolActions: FloatingButtonGroupItem[] = [
  { id: "estimate", label: "估重算料", icon: <Scale aria-hidden="true" /> },
  { type: "separator" },
  { id: "history", label: "同款查价", icon: <History aria-hidden="true" /> }
];

function HomeQuoteFollowup({ quotes, unavailable, orders, contracts, sellers, ...links }: {
  quotes: SentQuote[]; unavailable: boolean;
  orders: readonly WorkbenchOrder[] | null; contracts: readonly WorkbenchContract[] | null;
  sellers: readonly { id: string; name: string }[];
} & QuoteLinks) {
  const [now, setNow] = useState(Date.now);
  const [activeTab, setActiveTab] = useState("business");
  const estimateDialog = useRef<HTMLDialogElement>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const expiring = expiringQuotes(quotes, now);
  const planned = quotes.filter(quote => quote.nextFollowup?.nextAt).length;
  const person = typeof links.salesperson === "object" ? links.salesperson :
    { id: quotes[0]?.ownerId ?? "", name: links.salesperson || quotes[0]?.owner || "本人" };

  useEffect(() => {
    const syncTime = () => setNow(Date.now());
    const timer = window.setInterval(syncTime, 60_000);
    document.addEventListener("visibilitychange", syncTime);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncTime);
    };
  }, []);

  function openTool(id: string) {
    const dialog = id === "estimate" ? estimateDialog.current : historyDialog.current;
    dialog?.showModal();
    dialog?.querySelector("input")?.focus();
  }

  return <>
    <div className="home-quote-stack">
      <section className="home-quote-card home-quote-alerts" aria-label="工作台预警">
        <Tabs className="home-quote-tabs arc-workbench-theme" value={activeTab} onValueChange={setActiveTab}>
          <div className="home-quote-tab-heading">
            <TabsList aria-label="预警类型" variant="workbench">
              <TabsTrigger value="business">业务预警</TabsTrigger>
              <TabsTrigger value="customer">客户预警</TabsTrigger>
            </TabsList>
            <span className="home-quote-count tabular" aria-live="polite">
              {unavailable ? "—" : (activeTab === "business" ? expiring.length : planned) + " 项"}
            </span>
          </div>
          <TabsContent className="home-quote-tab-panel" value="business">
            <section className="home-quote-reminders" aria-label="报价到期提醒" aria-describedby="home-quote-window">
              <div className="home-quote-alert-label">
                <span><Clock3 size={14} aria-hidden="true" />报价到期</span><small id="home-quote-window">{reminderWindow}</small>
              </div>
              {unavailable ? <p className="home-quote-empty" role="status">暂时无法读取报价到期提醒</p>
              : expiring.length > 0 ? <Accordion
                key={expiring.map(({ quote }) => reference(quote)).join(",")}
                defaultOpen={0}
                items={expiring.map(item => ({
                  title: [item.relative, item.quote.customer, item.quote.subject].join(" · "),
                  content: <QuoteReminder {...item} {...links} />
                }))}
              /> : <p className="home-quote-empty">暂无即将到期的报价</p>}
            </section>
          </TabsContent>
          <TabsContent className="home-quote-tab-panel" value="customer">
            <div className="home-quote-alert-label"><span><CalendarClock size={14} aria-hidden="true" />下次跟进</span></div>
            <HomeNextFollowup quotes={quotes} now={now} quoteHref={links.quoteHref} unavailable={unavailable} />
          </TabsContent>
        </Tabs>
      </section>
      <HomeQuoteFunnel quotes={quotes} orders={orders} contracts={contracts} now={now} unavailable={unavailable}
        salespeople={links.team ? sellers : [person]} team={Boolean(links.team)} formatAmount={links.formatAmount} quoteHref={links.quoteHref} />
      <section className="home-quote-card home-quote-tools" aria-labelledby="home-quote-tools-title">
        <h2 id="home-quote-tools-title">快捷入口</h2>
        <FloatingButtonGroup
          className="home-quote-tool-group arc-workbench-theme"
          items={salesToolActions}
          label="销售快捷工具"
          variant="muted"
          size="md"
          onAction={openTool}
        />
      </section>
    </div>
    <ToolDialog id="home-quote-estimate" title="估重算料" dialogRef={estimateDialog}><EstimateForm /></ToolDialog>
    <ToolDialog id="home-quote-history" title="同款查价" dialogRef={historyDialog}><QuoteHistory quotes={quotes} {...links} /></ToolDialog>
  </>;
}

export function mountHomeQuoteFollowup(host: HTMLElement, links: QuoteLinks) {
  const root = createRoot(host);
  return (quotes: SentQuote[], unavailable = false, orders: readonly WorkbenchOrder[] | null = null,
    contracts: readonly WorkbenchContract[] | null = null, sellers: readonly { id: string; name: string }[] = []) =>
    root.render(<HomeQuoteFollowup quotes={quotes} unavailable={unavailable} orders={orders} contracts={contracts} sellers={sellers} {...links} />);
}
