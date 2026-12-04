import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Badge, type BadgeTone } from "./arc/badge/badge";
import { Card } from "./arc/card/card";
import { exampleOrdersThisMonth, funnelExamples, funnelFeedbackRate, funnelPercent } from "./quote-funnel-data";
import { beijingQuoteDayKey, issuedQuotesThisMonth, type SentQuoteRecord } from "./recent-quote-data";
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
  detailLabel: string;
  rows: MetricRow[];
  detailsNote?: string;
  emptyMessage?: string;
}

interface HomeKpiQuote extends SentQuoteRecord {
  subject: string;
}

interface HomeKpiLinks {
  quoteHref: (id: string) => string;
  formatAmount: (amount: number) => string;
}

function homeSalesMetrics(quotes: HomeKpiQuote[], today: string, links: HomeKpiLinks): HomeMetric[] {
  const orders = exampleOrdersThisMonth(today);
  const issued = issuedQuotesThisMonth(quotes, today);
  const feedback = (["won", "lost"] as const).map((result): HomeMetric => {
    const label = result === "won" ? "中标" : "失标";
    const { rows, numerator, denominator } = funnelFeedbackRate(funnelExamples[0], result);
    return {
      id: `quote-${result}`, title: `报价${label}率`, value: funnelPercent(numerator, denominator), unit: "",
      note: `近30天示例 · ${numerator} / ${denominator} 已反馈`,
      detailLabel: `示例${label}报价`,
      rows: rows.map(quote => ({
        id: quote.id, title: quote.id, description: `${quote.customer} · ${quote.sent} 发出`,
        tone: result === "won" ? "success" : "danger", value: label
      })),
      emptyMessage: `本批次暂无${label}报价。`
    };
  });

  return [
    {
      id: "monthly-orders", title: "本月订单数量", value: orders ? String(orders.length) : "—", unit: orders ? "单" : "",
      note: orders ? "示例 · 按订单确认日" : "订单数据待接入",
      detailLabel: "本月示例确认订单",
      emptyMessage: orders ? "本月暂无已确认的示例订单。" : "本月暂无可用的订单确认记录。",
      rows: (orders ?? []).map(quote => ({
        id: quote.order, title: quote.order, description: `${quote.customer} · ${quote.confirmed} 确认`,
        value: links.formatAmount(quote.amount)
      }))
    },
    {
      id: "monthly-quotes", title: "本月报价数量", value: String(issued.length), unit: "份", note: "按正式发出日期",
      detailLabel: "本月正式发出报价",
      emptyMessage: "本月暂无正式发出的报价。",
      rows: issued.map(quote => ({
        id: JSON.stringify([quote.id, quote.version]), title: quote.subject,
        description: [quote.id, quote.version, quote.customer, beijingQuoteDayKey(Date.parse(quote.issuedAt))].filter(Boolean).join(" · "),
        value: links.formatAmount(quote.unitPrice * quote.quantity), href: links.quoteHref(quote.id)
      }))
    },
    ...feedback
  ];
}

function MetricSummary({ metric }: { metric: HomeMetric }) {
  return <div className="home-kpi-summary">
    <div className="home-kpi-value tabular">
      {metric.currency && <span className="home-kpi-currency">{metric.currency}</span>}
      <span>{metric.value}</span>
      {metric.unit && <span className="home-kpi-unit">{metric.unit}</span>}
    </div>
    <div className="home-kpi-context">
      {metric.note && <span className="home-kpi-note tabular">{metric.note}</span>}
    </div>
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
  return <div ref={styleQuickLook}>
    {metric.detailsNote && <p className="home-kpi-empty">{metric.detailsNote}</p>}
    {metric.rows.length === 0 ? <p className="home-kpi-empty">{metric.emptyMessage}</p> :
      <ul className="home-kpi-details" aria-label={metric.detailLabel}>
        {metric.rows.map(row => {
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

function HomeKpis({ metrics, quotes, links, onNavigate }: {
  metrics: HomeMetric[]; quotes: HomeKpiQuote[]; links: HomeKpiLinks; onNavigate: (event: MouseEvent) => void;
}) {
  const [today, setToday] = useState(() => beijingQuoteDayKey(Date.now()));
  useEffect(() => {
    const refresh = () => setToday(beijingQuoteDayKey(Date.now()));
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return <HomeKpiStrip metrics={[...homeSalesMetrics(quotes, today, links), ...metrics]} onNavigate={onNavigate} />;
}

export function mountHomeKpis(host: HTMLElement, metrics: HomeMetric[], links: HomeKpiLinks, onNavigate: (event: MouseEvent) => void) {
  const root = createRoot(host);
  return (visible: boolean, quotes: HomeKpiQuote[]) => {
    root.render(visible ? <HomeKpis metrics={metrics} quotes={quotes} links={links} onNavigate={onNavigate} /> : null);
  };
}
