import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { exampleOrdersInRange, funnelOwners, type FunnelQuote } from "./quote-funnel-data";
import {
  beijingQuoteDayKey, formatQuotePeriod, issuedQuotesInRange, quoteActivityByOwner, quoteActivityWindows,
  type QuoteActivityPeriod, type SentQuoteRecord
} from "./recent-quote-data";
import "./home-recent-quotes.css";

interface RecentQuoteLinks {
  quoteDetailsHref: (from: string, through: string) => string;
  orderDetailsHref: (from: string, through: string) => string;
  salesperson: string;
}

interface ActivitySlot {
  from: string;
  through: string;
  quotes: SentQuoteRecord[];
  orders: FunnelQuote[];
}

const activityPeriods = [
  { value: "week", label: "近7天" },
  { value: "month", label: "本月" },
  { value: "six-months", label: "近6个月（按月）" }
] as const;
const dateLabel = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", timeZone: "UTC" });
const weekdayLabel = new Intl.DateTimeFormat("zh-CN", { weekday: "short", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", timeZone: "UTC" });
const contentHeight = 100;
const baseline = 88;

function profileCurve(points: { x: number; y: number }[]) {
  return points.map((point, index) => {
    const previous = points[index - 1];
    if (!previous) return `M ${point.x} ${point.y}`;
    const middle = (point.x + previous.x) / 2;
    return `C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`;
  }).join(" ");
}

function ActivityProfile({ slots, geometry, selected }: {
  slots: ActivitySlot[];
  geometry: { width: number; columns: { left: number; width: number }[] };
  selected: number;
}) {
  const id = useId();
  const { width, columns } = geometry;
  if (!width || columns.length !== slots.length) return null;
  const maximum = Math.max(1, ...slots.flatMap(slot => [slot.quotes.length, slot.orders.length]));
  const active = columns[selected];
  const series = [
    { name: "quote", values: slots.map(slot => slot.quotes.length) },
    { name: "order", values: slots.map(slot => slot.orders.length) }
  ];

  return <svg className="quote-activity-profile" viewBox={`0 0 ${width} ${contentHeight}`} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <clipPath id={`${id}-selected`}><rect x={active.left} y="0" width={active.width} height={contentHeight} /></clipPath>
      {series.map(({ name }) => <linearGradient key={name} id={`${id}-${name}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" className={`quote-activity-fill-${name}`} stopOpacity=".22" />
        <stop offset="100%" className={`quote-activity-fill-${name}`} stopOpacity=".025" />
      </linearGradient>)}
    </defs>
    <path className="quote-activity-baseline" d={`M 0 ${baseline} H ${width}`} />
    {series.map(({ name, values }) => {
      const points = columns.map((column, index) => ({
        x: column.left + column.width / 2, y: baseline - values[index] / maximum * 72
      }));
      const line = profileCurve([{ x: 0, y: points[0].y }, ...points, { x: width, y: points.at(-1)!.y }]);
      return <g key={name} data-series={name}>
        <path d={`${line} L ${width} ${contentHeight} H 0 Z`} fill={`url(#${id}-${name})`} />
        <path className="quote-activity-line" d={line} />
        <path className="quote-activity-active-line" d={line} clipPath={`url(#${id}-selected)`} />
        {points.map(({ x, y }, index) => <circle key={slots[index].from} cx={x} cy={y} r={index === selected ? 3.4 : 2}
          className="quote-activity-point" data-active={index === selected || undefined} />)}
      </g>;
    })}
  </svg>;
}

function HomeRecentQuotes({ quotes, quoteDetailsHref, orderDetailsHref, salesperson }: { quotes: SentQuoteRecord[] } & RecentQuoteLinks) {
  const [today, setToday] = useState(() => beijingQuoteDayKey(Date.now()));
  const [period, setPeriod] = useState<QuoteActivityPeriod>("week");
  const [selectedDate, setSelectedDate] = useState("");
  const [geometry, setGeometry] = useState({ width: 0, columns: [] as { left: number; width: number }[] });
  const stageRef = useRef<HTMLDivElement>(null);
  const previousRange = useRef("");
  const reducedMotion = useReducedMotion();
  const ownerDescriptionId = useId();
  const byMonth = period === "six-months";

  useEffect(() => {
    const refresh = () => setToday(beijingQuoteDayKey(Date.now()));
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const slots = useMemo<ActivitySlot[]>(() => {
    const windows = quoteActivityWindows(today, period);
    const rangeStart = windows[0].from;
    const sent = issuedQuotesInRange(quotes, rangeStart, today).map(quote => ({
      quote, day: beijingQuoteDayKey(Date.parse(quote.issuedAt))
    }));
    const orders = exampleOrdersInRange(rangeStart, today);
    return windows.map(window => ({
      ...window,
      quotes: sent.filter(({ day }) => day >= window.from && day <= window.through).map(({ quote }) => quote),
      orders: orders.filter(order => order.confirmed >= window.from && order.confirmed <= window.through)
    }));
  }, [quotes, today, period]);
  const selectedIndex = slots.findIndex(slot => slot.from === selectedDate);
  const index = selectedIndex >= 0 ? selectedIndex : slots.length - 1;
  const selected = slots[index];
  const ownerRows = quoteActivityByOwner([salesperson, ...funnelOwners.slice(1)], selected.quotes, selected.orders);
  const totalQuotes = slots.reduce((sum, slot) => sum + slot.quotes.length, 0);
  const totalOrders = slots.reduce((sum, slot) => sum + slot.orders.length, 0);

  function fullLabel(slot: ActivitySlot) {
    const date = new Date(`${slot.from}T00:00:00Z`);
    return byMonth ? monthLabel.format(date) : dateLabel.format(date);
  }

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const buttons = Array.from(stage.querySelectorAll("button"));
    const measure = () => {
      const bounds = stage.getBoundingClientRect();
      const columns = buttons.map(button => {
        const column = button.getBoundingClientRect();
        return { left: column.left - bounds.left, width: column.width };
      });
      setGeometry(previous => previous.width === bounds.width && previous.columns.length === columns.length &&
        columns.every((column, i) => column.left === previous.columns[i].left && column.width === previous.columns[i].width)
        ? previous : { width: bounds.width, columns });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    for (const button of buttons) observer.observe(button);
    return () => observer.disconnect();
  }, [slots]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const viewport = stage?.parentElement;
    const detail = stage?.querySelector('[aria-pressed="true"] .quote-activity-expanded');
    if (!stage || !viewport || !detail) return;
    const width = detail.getBoundingClientRect().width;
    const left = (stage.getBoundingClientRect().width - width) * index / Math.max(1, slots.length - 1);
    const end = left + width - viewport.clientWidth;
    const target = Math.min(left, Math.max(viewport.scrollLeft, end));
    const range = `${period}:${today}`;
    const behavior = !reducedMotion && previousRange.current === range && Math.abs(viewport.scrollLeft - target) > 1
      ? "smooth" : "instant";
    viewport.scrollTo({ left: target, behavior });
    previousRange.current = range;
  }, [index, period, today, slots.length, reducedMotion]);

  function navigateDate(event: KeyboardEvent<HTMLButtonElement>, slotIndex: number) {
    let next: number;
    switch (event.key) {
      case "ArrowLeft": next = Math.max(0, slotIndex - 1); break;
      case "ArrowRight": next = Math.min(slots.length - 1, slotIndex + 1); break;
      case "Home": next = 0; break;
      case "End": next = slots.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setSelectedDate(slots[next].from);
    stageRef.current?.querySelectorAll("button")[next]?.focus({ preventScroll: true });
  }

  return <section className="home-recent-quotes" aria-labelledby="recent-quotes-title">
    <header className="recent-quotes-heading">
      <h2 id="recent-quotes-title" tabIndex={-1}>报价与订单动态</h2>
      <select className="quote-activity-period" aria-label="业务动态统计时间" value={period} onChange={event => {
        setPeriod(event.target.value as QuoteActivityPeriod);
        setSelectedDate("");
      }}>
        {activityPeriods.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </header>
    <div className="quote-activity-body">
      <div className="quote-activity-overview">
        <dl className="quote-activity-totals">
          <div data-series="quote"><dt>报价</dt><dd><strong className="tabular">{totalQuotes}</strong><span>份已正式发送</span></dd></div>
          <div data-series="order"><dt>订单</dt><dd><strong className="tabular">{totalOrders}</strong><span>单已确认（示例）</span></dd></div>
        </dl>
        <span className="quote-activity-range tabular">{formatQuotePeriod(slots[0].from, today)}</span>
      </div>
      <div className="quote-activity-viewport">
        <div className="quote-activity-stage" ref={stageRef} style={{ "--activity-slots": slots.length } as CSSProperties}>
          <div className="quote-activity-dates" role="group" aria-label={byMonth ? "按月查看报价和订单" : "按日期查看报价和订单"}>
            {slots.map((slot, slotIndex) => {
              const active = slotIndex === index;
              const label = byMonth ? `${Number(slot.from.slice(5, 7))}月` : slot.from === today ? "今天" : slot.from.slice(8);
              return <button key={slot.from} className="quote-activity-date" type="button" aria-pressed={active}
                aria-label={`${fullLabel(slot)}，${slot.quotes.length} 份报价，${slot.orders.length} 单订单`}
                aria-describedby={active ? ownerDescriptionId : undefined}
                tabIndex={active ? 0 : -1} onClick={() => setSelectedDate(slot.from)} onKeyDown={event => navigateDate(event, slotIndex)}>
                <span className="quote-activity-compact" aria-hidden="true">
                  <span className="quote-activity-day">{label}</span>
                  <span className="quote-activity-pair">
                    <span data-series="quote"><strong className="tabular">{slot.quotes.length}</strong><small>报</small></span>
                    <span data-series="order"><strong className="tabular">{slot.orders.length}</strong><small>订</small></span>
                  </span>
                </span>
                <AnimatePresence initial={false} mode="popLayout">
                  {active && <motion.span className="quote-activity-expanded" key="detail" aria-hidden="true"
                    initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0, transition: { duration: reducedMotion ? 0 : .17, delay: reducedMotion ? 0 : .07 } }}
                    exit={{ opacity: 0, y: reducedMotion ? 0 : -3, transition: { duration: reducedMotion ? 0 : .12 } }}>
                    <span className="quote-activity-day">{fullLabel(slot)}
                      {!byMonth && <small>{weekdayLabel.format(new Date(`${slot.from}T00:00:00Z`))}</small>}</span>
                    <span className="quote-activity-selected-totals">
                      <span data-series="quote"><span>报价</span><strong className="tabular">{slot.quotes.length}<small>份</small></strong></span>
                      <span data-series="order"><span>订单</span><strong className="tabular">{slot.orders.length}<small>单</small></strong></span>
                    </span>
                    <span className="quote-activity-owners">
                      {ownerRows.map(({ owner, quoteCount, orderCount }) => <span className="quote-activity-owner" key={owner}>
                        <span className="quote-activity-owner-name">{owner}</span>
                        <span className="quote-activity-owner-counts">
                          <span>报价 <strong className="tabular" data-series="quote">{quoteCount}</strong></span>
                          <span>订单 <strong className="tabular" data-series="order">{orderCount}</strong></span>
                        </span>
                      </span>)}
                    </span>
                  </motion.span>}
                </AnimatePresence>
              </button>;
            })}
          </div>
          <ActivityProfile slots={slots} geometry={geometry} selected={index} />
        </div>
      </div>
      <span id={ownerDescriptionId} className="sr-only">{ownerRows.map(({ owner, quoteCount, orderCount }) =>
        `${owner}，报价 ${quoteCount} 份，订单 ${orderCount} 单`).join("。")}</span>
      <footer className="recent-quotes-footer">
        <span aria-live="polite"><strong>{fullLabel(selected)}</strong> · {selected.quotes.length} 份报价 / {selected.orders.length} 单订单</span>
        <div className="quote-activity-links">
          <a className="recent-quotes-details" href={quoteDetailsHref(selected.from, selected.through)}>查看报价 <ChevronRight size={14} aria-hidden="true" /></a>
          <a className="recent-quotes-details" href={orderDetailsHref(selected.from, selected.through)}>查看订单 <ChevronRight size={14} aria-hidden="true" /></a>
        </div>
      </footer>
    </div>
  </section>;
}

export function mountHomeRecentQuotes(host: HTMLElement, links: RecentQuoteLinks) {
  const root = createRoot(host);
  return (quotes: SentQuoteRecord[]) => root.render(<HomeRecentQuotes quotes={quotes} {...links} />);
}
