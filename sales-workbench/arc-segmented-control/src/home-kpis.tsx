import { ChevronLeft, ChevronRight, Clock3, ClipboardList, FileCheck2, Send, Timer } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Badge, type BadgeTone } from "./arc/badge/badge";
import { Card } from "./arc/card/card";
import { Gauge } from "./arc/gauge/gauge";
import { Progress } from "./arc/progress/progress";
import { beijingQuoteDayKey, issuedQuotesInRange, sentQuoteAmountCents, type SentQuoteRecord } from "./recent-quote-data";
import { confirmedOrderDay, type WorkbenchOrder } from "./home-order-data";
import "./home-kpis.css";

interface MetricRow {
  id: string;
  title: string;
  description: string;
  value: string;
  tone?: BadgeTone;
  href?: string;
}

interface HomeMetric {
  id: string;
  title: string;
  value: string;
  currency?: string;
  unit: string;
  note: string;
  context?: string;
  detailLabel: string;
  rows: MetricRow[];
  exampleRows?: MetricRow[];
  badge?: { text: string; tone: BadgeTone; dot?: boolean };
  progress?: { value: number; target: number };
  emptyMessage?: string;
}

function MetricSummary({ metric }: { metric: HomeMetric }) {
  const { badge, progress } = metric;
  const exampleCount = metric.exampleRows?.length ?? 0;
  return <div className="home-kpi-summary" data-goal={progress ? "" : undefined}>
    <div className="home-kpi-value tabular">
      {metric.currency && <span className="home-kpi-currency">{metric.currency}</span>}
      <span>{metric.value}</span>
      {metric.unit && <span className="home-kpi-unit">{metric.unit}</span>}
    </div>
    <div className="home-kpi-context">
      {badge && <Badge size="sm" tone={badge.tone} dot={badge.dot}>{badge.text}</Badge>}
      {metric.id === "engineering" && metric.note && <Clock3 size={13} aria-hidden="true" />}
      {metric.note && <span className="home-kpi-note tabular">{metric.note}</span>}
      {exampleCount > 0 && <span>含 {exampleCount} 条本地演示</span>}
    </div>
    {progress && <>
      <div className="home-kpi-gauge"><Gauge label="达成率" value={progress.value} max={progress.target} tone="success" /></div>
      <Progress className="home-kpi-progress" label={metric.note} value={progress.value} max={progress.target} showValue />
    </>}
  </div>;
}

function styleQuickLook(content: HTMLElement | null) {
  const dialog = content?.closest('[role="dialog"]');
  if (!dialog) return;
  // Arc portals the quick look to body, outside the card's scoped workbench theme.
  dialog.classList.add("arc-workbench-theme", "home-kpi-dialog");
  dialog.querySelector('button[aria-label="Close quick look"]')?.setAttribute("aria-label", "关闭明细");
}

function MetricDetails({ metric, onNavigate }: { metric: HomeMetric; onNavigate: (event: MouseEvent) => void }) {
  const rows = [...metric.rows, ...(metric.exampleRows ?? [])];
  return <div ref={styleQuickLook}>
    {rows.length === 0 ? <p className="home-kpi-empty">{metric.emptyMessage ?? "暂无业务记录"}</p>
      : metric.note && <p className="home-kpi-empty">{metric.note}</p>}
    {rows.length > 0 &&
      <ul className="home-kpi-details" aria-label={metric.detailLabel}>
        {rows.map(row => {
          const content = <>
            <span className="home-kpi-row-text">
              <strong>{row.title}</strong>
              <span>{row.description}</span>
            </span>
            {row.tone
              ? <Badge size="sm" tone={row.tone}>{row.value}</Badge>
              : <span className="home-kpi-row-value tabular">{row.value}</span>}
          </>;
          return <li key={row.id}>
            {row.href
              ? <a className="home-kpi-detail-row" href={row.href} onClick={event => onNavigate(event.nativeEvent)}>
                  {content}<ChevronRight size={14} aria-hidden="true" />
                </a>
              : <div className="home-kpi-detail-row">{content}</div>}
          </li>;
        })}
      </ul>}
  </div>;
}

function HomeKpiStrip({ metrics, onNavigate }: { metrics: HomeMetric[]; onNavigate: (event: MouseEvent) => void }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ pointerId: number; x: number; left: number; dragging: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [edges, setEdges] = useState({ start: false, end: false });

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const updateEdges = () => {
      const start = track.scrollLeft > 1;
      const end = track.scrollWidth - track.clientWidth - track.scrollLeft > 1;
      setEdges(current => current.start === start && current.end === end ? current : { start, end });
    };
    updateEdges();
    track.addEventListener("scroll", updateEdges, { passive: true });
    const observer = new ResizeObserver(updateEdges);
    observer.observe(track);
    return () => {
      track.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, [metrics.length]);

  function scrollByMetric(direction: -1 | 1) {
    const track = trackRef.current;
    const cell = track?.firstElementChild;
    if (!track || !cell) return;
    track.scrollBy({ left: direction * cell.getBoundingClientRect().width });
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const track = event.currentTarget;
    switch (event.key) {
      case "ArrowLeft": scrollByMetric(-1); break;
      case "ArrowRight": scrollByMetric(1); break;
      case "Home": track.scrollTo({ left: 0 }); break;
      case "End": track.scrollTo({ left: track.scrollWidth }); break;
      default: return;
    }
    event.preventDefault();
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0 || !event.isPrimary) return;
    const track = event.currentTarget;
    if (!track.contains(event.target as Node)) return;
    suppressClick.current = false;
    if (track.scrollWidth <= track.clientWidth) return;
    gesture.current = { pointerId: event.pointerId, x: event.clientX, left: track.scrollLeft, dragging: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.buttons !== 1) {
      finishDrag(event);
      return;
    }
    const track = event.currentTarget;
    const distance = event.clientX - active.x;
    if (!active.dragging) {
      if (Math.abs(distance) < 5) return;
      active.dragging = true;
      suppressClick.current = true;
      track.setPointerCapture(event.pointerId);
      track.dataset.dragging = "";
    }
    track.scrollLeft = active.left - distance;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    gesture.current = null;
    delete event.currentTarget.dataset.dragging;
  }

  return <>
    <div id="home-kpi-track" className="home-kpi-track" ref={trackRef} role="group" aria-label="横向浏览业务指标" tabIndex={edges.start || edges.end ? 0 : -1}
      data-scroll-start={edges.start || undefined} data-scroll-end={edges.end || undefined}
      onKeyDown={handleKeys} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag}
      onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}
      onPointerLeave={event => { if (!gesture.current?.dragging) finishDrag(event); }}
      onClickCapture={event => {
        if (!suppressClick.current || event.detail === 0 || !event.currentTarget.contains(event.target as Node)) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
      {metrics.map(metric => (
        <div className="home-kpi-cell" key={metric.id}>
          <Card
            className="arc-workbench-theme home-kpi-card"
            data-metric={metric.id}
            title={metric.title}
            details={<MetricDetails metric={metric} onNavigate={onNavigate} />}
          >
            <ChevronRight className="home-kpi-open-mark" size={14} strokeWidth={1.8} aria-hidden="true" />
            <MetricSummary metric={metric} />
          </Card>
        </div>
      ))}
    </div>
    <button type="button" className="home-kpi-scroll-control" data-direction="start" aria-label="向左滑动查看指标"
      aria-controls="home-kpi-track" aria-disabled={!edges.start} tabIndex={edges.start ? 0 : -1}
      onClick={() => edges.start && scrollByMetric(-1)}>
      <ChevronLeft size={17} aria-hidden="true" />
    </button>
    <button type="button" className="home-kpi-scroll-control" data-direction="end" aria-label="向右滑动查看指标"
      aria-controls="home-kpi-track" aria-disabled={!edges.end} tabIndex={edges.end ? 0 : -1}
      onClick={() => edges.end && scrollByMetric(1)}>
      <ChevronRight size={17} aria-hidden="true" />
    </button>
  </>;
}

interface PublishedMetricQuote extends SentQuoteRecord {
  requestId?: string;
  subject: string;
  customerOutcome?: "won" | "lost" | null;
}

interface HomeKpiData {
  quotes: PublishedMetricQuote[];
  publishedAvailable: boolean;
  orders: WorkbenchOrder[] | null;
  formatAmount: (amount: number) => string;
  quoteHref: (quote: PublishedMetricQuote) => string;
  orderHref: (order: WorkbenchOrder) => string;
}

function salesMetrics({ quotes, publishedAvailable, orders, formatAmount, quoteHref, orderHref }: HomeKpiData): HomeMetric[] {
  const today = beijingQuoteDayKey(Date.now());
  const monthly = issuedQuotesInRange(quotes, today.slice(0, 7) + "-01", today);
  const confirmed = orders?.filter(order => {
    const day = confirmedOrderDay(order);
    return day.startsWith(today.slice(0, 7)) && day <= today;
  }) ?? [];
  return [
    {
      id: "monthly-quotes", title: "本月已发报价", unit: publishedAvailable ? "份" : "",
      value: publishedAvailable ? String(monthly.length) : "—", note: publishedAvailable ? "本月 1 日至今天，同一报价版本按首次正式发出计 1 份。" : "报价发出记录暂不可用",
      detailLabel: "本月正式发出报价",
      emptyMessage: publishedAvailable ? "本月暂无正式发出的报价" : "报价发出记录暂不可用",
      rows: monthly.map(quote => ({
        id: JSON.stringify([quote.id, quote.version]), title: quote.subject,
        description: [quote.id, quote.version, quote.customer, beijingQuoteDayKey(Date.parse(quote.issuedAt))].filter(Boolean).join(" · "),
        value: formatAmount(sentQuoteAmountCents(quote) / 100), href: quoteHref(quote)
      }))
    },
    {
      id: "monthly-orders", title: "本月已确认订单", value: orders ? String(confirmed.length) : "—", unit: orders ? "单" : "",
      note: orders ? "本月 1 日至今天，按订单确认日期统计。" : "订单确认记录待接入", detailLabel: "本月已确认订单",
      emptyMessage: orders ? "本月暂无已确认订单" : "订单确认记录待接入",
      rows: confirmed.map(order => ({ id: order.id, title: order.name,
        description: [order.id, order.customer, confirmedOrderDay(order)].filter(Boolean).join(" · "),
        value: order.amount == null ? "—" : formatAmount(order.amount), href: orderHref(order) }))
    }
  ];
}

const metricIcons: Record<string, typeof Clock3> = {
  pending: ClipboardList, "overdue-followup": Timer, "monthly-quotes": Send, "monthly-orders": FileCheck2,
};

function MetricIcon({ id }: { id: string }) {
  const Icon = metricIcons[id];
  return Icon ? <span className="sales-metric-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.7} /></span> : null;
}

export function mountHomeKpis(host: HTMLElement, getMetrics: () => HomeMetric[], getSalesData: (() => HomeKpiData) | null,
  onNavigate: (event: MouseEvent) => void) {
  const root = createRoot(host);
  return (visible: boolean) => {
    if (!visible) {
      root.render(null);
      return;
    }
    const metrics = getMetrics();
    if (getSalesData) {
      const cards = [...metrics, ...salesMetrics(getSalesData())];
      root.render(<div className="sales-home-metrics">
        {cards.map(metric => <Card key={metric.id} className="arc-workbench-theme home-kpi-card"
          data-metric={metric.id} data-attention={metric.id === "overdue-followup" && Number(metric.value) > 0 || undefined}
          title={metric.title} details={<MetricDetails metric={metric} onNavigate={onNavigate} />}>
          <ChevronRight className="home-kpi-open-mark" size={14} aria-hidden="true" />
          <MetricIcon id={metric.id} />
          <div className="home-kpi-value tabular">
            {metric.value === "—" ? <span role="img" aria-label="数据暂不可用">—</span> : <span>{metric.value}</span>}
            {metric.unit && <span className="home-kpi-unit">{metric.unit}</span>}
            {metric.context && <span className="sales-metric-context" title={metric.note}>{metric.context}</span>}
          </div>
        </Card>)}
      </div>);
      return;
    }
    const priority: Record<string, number> = { overdue: 0, "technical-delivery": 1 };
    metrics.sort((left, right) => (priority[left.id] ?? 2) - (priority[right.id] ?? 2));
    root.render(<HomeKpiStrip metrics={metrics} onNavigate={onNavigate} />);
  };
}
