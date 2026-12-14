import { ArrowUpRight, CalendarClock, Clock3, History, Scale, X } from "lucide-react";
import { useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import Accordion from "./arc/accordion/accordion";
import ActionButton from "./arc/action-button/action-button";
import FloatingButtonGroup from "./arc/floating-button-group/floating-button-group";
import type { FloatingButtonGroupItem } from "./arc/floating-button-group/floating-button-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { HomeNextFollowup, scheduledFollowups } from "./home-next-followup";
import { SalesFunnel } from "./sales-funnel/sales-funnel";
import type { WorkbenchContract, WorkbenchOrder } from "./home-order-data";
import { sentQuoteAmountCents, type SentQuoteRecord } from "./recent-quote-data";
import type { QuoteFollowup } from "./quote-flow-api";
import { expiryLabel, quoteOrderLink } from "./sales-home-presentation";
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
  detailsHref: (from: string, through: string) => string;
  salesperson?: string | { id: string; name: string };
  team?: boolean;
  orderHref?: (id: string) => string;
}

interface SalesDeliveryAlerts {
  available: boolean;
  rows: { id: string; title: string; description: string; value: string; urgent?: boolean; href?: string }[];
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
    const relative = expiryLabel(days, timestamp, expiryTime.format(timestamp));
    return [{ quote, validUntil, timestamp, relative, urgent: days <= 1 }];
  }).sort((a, b) => a.timestamp - b.timestamp);
}

function QuoteReminder({
  quote, validUntil, timestamp, urgent, quoteHref, formatAmount, orderHref, association
}: ReturnType<typeof expiringQuotes>[number] & QuoteLinks & { association: ReturnType<typeof quoteOrderLink> }) {
  const [copyFailed, setCopyFailed] = useState(false);
  const expiry = expiryTime.format(timestamp);
  const message = association.ids.length ? "您好，" + quote.subject + "的报价 " + reference(quote) +
    " 有效至 " + expiry + "。已确认的订单我们会继续跟进，如还有其他项目需要确认，请随时联系。" : "您好，" + quote.subject + "的报价 " + reference(quote) + " 有效至 " + expiry +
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
    {association.ids.length > 0 && <div className="sales-quote-orders">
      <span>{association.partial ? "部分转单" : "已关联订单"}</span>
      {association.ids.map(id => orderHref ? <a key={id} href={orderHref(id)}>{id}<ArrowUpRight size={12} aria-hidden="true" /></a>
        : <span key={id}>{id}</span>)}
    </div>}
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

function AlertContent({ tab, switchable, children }: { tab: string; switchable: boolean; children: ReactNode }) {
  return switchable
    ? <TabsContent className="home-quote-tab-panel" value={tab}>{children}</TabsContent>
    : <div className="home-quote-tab-panel">{children}</div>;
}

function HomeQuoteFollowup({ quotes, unavailable, loading, orders, contracts, sellers, delivery, funnelHost, ...links }: {
  quotes: SentQuote[]; unavailable: boolean; loading: boolean;
  orders: readonly WorkbenchOrder[] | null; contracts: readonly WorkbenchContract[] | null;
  sellers: readonly { id: string; name: string }[];
  delivery: SalesDeliveryAlerts;
  funnelHost: HTMLElement;
} & QuoteLinks) {
  const now = Date.now();
  const [activeTab, setActiveTab] = useState("business");
  const estimateDialog = useRef<HTMLDialogElement>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const expiring = unavailable ? [] : expiringQuotes(quotes, now);
  const showDelivery = delivery.available && delivery.rows.length > 0;
  const followups = unavailable ? [] : scheduledFollowups(quotes, now);
  const business = expiring.length > 0 || showDelivery || unavailable;
  const customer = followups.length > 0;
  const tab = customer && (!business || activeTab === "customer") ? "customer" : "business";
  const person = typeof links.salesperson === "object" ? links.salesperson :
    { id: quotes[0]?.ownerId ?? "", name: links.salesperson || quotes[0]?.owner || "本人" };

  function openTool(id: string) {
    const dialog = id === "estimate" ? estimateDialog.current : historyDialog.current;
    dialog?.showModal();
    dialog?.querySelector("input")?.focus();
  }

  return <>
    <div className="home-quote-stack">
      <section className="home-quote-card home-quote-alerts" aria-label="工作台预警">
        <Tabs className="home-quote-tabs arc-workbench-theme" value={tab} onValueChange={setActiveTab}>
          <div className="home-quote-tab-heading">
            <h2>预警</h2>
            {business && customer && <TabsList aria-label="预警类型" variant="workbench">
              <TabsTrigger value="business">业务</TabsTrigger>
              <TabsTrigger value="customer">客户</TabsTrigger>
            </TabsList>}
          </div>
          {!business && !customer && <p className="sales-home-status" role="status">
            {delivery.available ? "暂无到期、跟进或交付提醒" : "暂无报价或跟进提醒，交付数据待接入"}
          </p>}
          {business && <AlertContent tab="business" switchable={customer}>
            {unavailable && <p className="sales-home-status" role="status">{loading ? "正在读取报价与跟进…" : "报价和跟进提醒暂不可用"}</p>}
            {expiring.length > 0 && <section className="home-quote-reminders" aria-label="报价到期提醒" aria-describedby="home-quote-window">
              <div className="home-quote-alert-label">
                <span><Clock3 size={14} aria-hidden="true" />报价到期</span><small id="home-quote-window">{reminderWindow}</small>
              </div>
              <Accordion key={expiring.map(({ quote }) => reference(quote)).join(",")} defaultOpen={-1}
                items={expiring.map(item => {
                  const association = quoteOrderLink(item.quote, orders);
                  return {
                    title: [item.relative, reference(item.quote), item.quote.customer].filter(Boolean).join(" · ") +
                      (association.label ? "\n" + association.label : ""),
                    content: <QuoteReminder {...item} {...links} association={association} />
                  };
                })}
              />
            </section>}
            {showDelivery && <section className="sales-home-delivery" aria-label="临期及异常交付">
              <h3>临期及异常交付</h3>
              <ul>
                {delivery.rows.map(row => {
                  const info = <><span><strong>{row.title}</strong><small>{row.description}</small></span><b data-urgent={row.urgent ?? true}>{row.value}</b></>;
                  return <li key={row.id}>{row.href ? <a href={row.href}>{info}</a> : <div>{info}</div>}</li>;
                })}
              </ul>
            </section>}
          </AlertContent>}
          {customer && <AlertContent tab="customer" switchable={business}>
            <div className="home-quote-alert-label"><span><CalendarClock size={14} aria-hidden="true" />下次跟进</span></div>
            <HomeNextFollowup items={followups} quoteHref={links.quoteHref} />
          </AlertContent>}
        </Tabs>
      </section>
      <section className="home-quote-card home-quote-tools" aria-label="销售快捷工具">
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
    {!loading && createPortal(<SalesFunnel host={funnelHost} person={person} quotes={quotes} orders={orders} contracts={contracts} now={now} unavailable={unavailable}
      salespeople={links.team ? sellers : [person]} team={Boolean(links.team)} formatAmount={links.formatAmount}
      quoteHref={links.quoteHref} orderHref={links.orderHref} />, funnelHost)}
    <ToolDialog id="home-quote-estimate" title="估重算料" dialogRef={estimateDialog}><EstimateForm /></ToolDialog>
    <ToolDialog id="home-quote-history" title="同款查价" dialogRef={historyDialog}><QuoteHistory quotes={quotes} pending={loading} unavailable={unavailable} {...links} /></ToolDialog>
  </>;
}

export function mountHomeQuoteFollowup(host: HTMLElement, links: QuoteLinks & { funnelHost: HTMLElement }) {
  const root = createRoot(host);
  return (quotes: SentQuote[], unavailable: boolean, orders: readonly WorkbenchOrder[] | null,
    contracts: readonly WorkbenchContract[] | null, sellers: readonly { id: string; name: string }[], delivery: SalesDeliveryAlerts, loading = false) =>
    root.render(<HomeQuoteFollowup quotes={quotes} loading={loading} unavailable={unavailable} orders={orders} contracts={contracts}
      sellers={sellers} delivery={delivery} {...links} />);
}
