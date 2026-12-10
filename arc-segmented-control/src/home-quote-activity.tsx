import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  beijingQuoteDayKey, formatQuotePeriod, issuedQuotesInRange, quoteActivityWindows, sentQuoteAmountCents,
  type QuoteActivityPeriod, type SentQuoteRecord
} from "./recent-quote-data";
import { confirmedOrderDay, type WorkbenchOrder } from "./home-order-data";
import "./home-quote-activity.css";

interface ActivitySlot {
  from: string; through: string; count: number; amountCents: number; orders: number;
  owners: Map<string, { quotes: number; orders: number }>;
}
interface QuoteActivityProps {
  quotes: SentQuoteRecord[];
  today: string;
  period: QuoteActivityPeriod;
  detailsHref: (from: string, through: string) => string;
  formatAmount: (amount: number) => string;
  available: boolean;
  orders: readonly WorkbenchOrder[] | null;
  salesperson: string;
  byOwner: boolean;
  orderDetailsHref?: (from: string, through: string) => string;
}

export const activityPeriods = [
  { value: "week", label: "近 7 天" },
  { value: "month", label: "本月" },
  { value: "six-months", label: "近 6 个月" }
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

function ActivityProfile({ slots, geometry, selected, available, ordersAvailable }: {
  slots: ActivitySlot[];
  geometry: { width: number; columns: { left: number; width: number }[] };
  selected: number;
  available: boolean;
  ordersAvailable: boolean;
}) {
  const id = useId();
  const { width, columns } = geometry;
  if (!width || columns.length !== slots.length) return null;
  const series = [
    ...(available ? [{ name: "quote", values: slots.map(slot => slot.count) }] : []),
    ...(ordersAvailable ? [{ name: "order", values: slots.map(slot => slot.orders) }] : []),
  ];
  const maximum = Math.max(1, ...series.flatMap(item => item.values));
  const active = columns[selected];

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
        x: column.left + column.width / 2, y: baseline - values[index] / maximum * 72,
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

export function QuoteActivity({ quotes, today, period, detailsHref, orderDetailsHref, formatAmount, available, orders, salesperson, byOwner }: QuoteActivityProps) {
  const [selectedDate, setSelectedDate] = useState("");
  const [geometry, setGeometry] = useState({ width: 0, columns: [] as { left: number; width: number }[] });
  const stageRef = useRef<HTMLDivElement>(null);
  const previousRange = useRef("");
  const reducedMotion = useReducedMotion();
  const ownerDescriptionId = useId();
  const byMonth = period === "six-months";
  const slots = useMemo<ActivitySlot[]>(() => {
    const windows = quoteActivityWindows(today, period);
    const periods: ActivitySlot[] = windows.map(window => ({ ...window, count: 0, amountCents: 0, orders: 0,
      owners: new Map(salesperson ? [[salesperson, { quotes: 0, orders: 0 }]] : []) }));
    const byStart = new Map(periods.map(slot => [slot.from, slot]));
    function addOwner(slot: ActivitySlot, owner: string, series: "quotes" | "orders") {
      const totals = slot.owners.get(owner) ?? { quotes: 0, orders: 0 };
      totals[series] += 1;
      slot.owners.set(owner, totals);
    }
    for (const quote of issuedQuotesInRange(quotes, windows[0].from, today)) {
      const day = beijingQuoteDayKey(Date.parse(quote.issuedAt));
      const slot = byStart.get(byMonth ? day.slice(0, 7) + "-01" : day);
      if (!slot) continue;
      slot.count += 1;
      slot.amountCents += sentQuoteAmountCents(quote);
      addOwner(slot, quote.owner?.trim() || "归属待补录", "quotes");
    }
    for (const order of orders ?? []) {
      const day = confirmedOrderDay(order);
      if (!day || day < windows[0].from || day > today) continue;
      const slot = byStart.get(byMonth ? day.slice(0, 7) + "-01" : day);
      if (!slot) continue;
      slot.orders += 1;
      addOwner(slot, order.owner?.trim() || "归属待补录", "orders");
    }
    return periods;
  }, [quotes, today, period, byMonth, orders, salesperson]);
  const selectedIndex = slots.findIndex(slot => slot.from === selectedDate);
  const index = selectedIndex >= 0 ? selectedIndex : slots.length - 1;
  const selected = slots[index];
  const totalQuotes = slots.reduce((sum, slot) => sum + slot.count, 0);
  const totalAmount = slots.reduce((sum, slot) => sum + slot.amountCents, 0);
  const totalOrders = slots.reduce((sum, slot) => sum + slot.orders, 0);
  const ordersAvailable = orders !== null;
  const displayAmount = (cents: number) => available ? formatAmount(cents / 100) : "—";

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

  return <div className="quote-activity-body">
      <div className="quote-activity-overview">
        <dl className="quote-activity-totals">
          <div data-series="quote"><dt>已发出报价</dt><dd><strong className="tabular">{available ? totalQuotes : "—"}</strong>{available && <span>份 · {displayAmount(totalAmount)}</span>}</dd></div>
          <div data-series="order"><dt>已确认订单</dt><dd><strong className="tabular">{ordersAvailable ? totalOrders : "—"}</strong><span>{ordersAvailable ? "单" : "待接入"}</span></dd></div>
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
                aria-label={`${fullLabel(slot)}，${available ? slot.count + " 份报价" : "报价记录暂不可用"}，${ordersAvailable ? slot.orders + " 单订单" : "订单记录待接入"}`}
                aria-describedby={active && byOwner ? ownerDescriptionId : undefined}
                tabIndex={active ? 0 : -1} onClick={() => setSelectedDate(slot.from)} onKeyDown={event => navigateDate(event, slotIndex)}>
                <span className="quote-activity-compact" aria-hidden="true">
                  <span className="quote-activity-day">{label}</span>
                  <span className="quote-activity-pair">
                    <span data-series="quote"><strong className="tabular">{available ? slot.count : "—"}</strong><small>报</small></span>
                    <span data-series="order"><strong className="tabular">{ordersAvailable ? slot.orders : "—"}</strong><small>订</small></span>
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
                      <span data-series="quote"><span>报价</span><strong className="tabular">{available ? slot.count : "—"}<small>份</small></strong></span>
                      <span data-series="order"><span>订单</span><strong className="tabular">{ordersAvailable ? slot.orders : "—"}<small>单</small></strong></span>
                    </span>
                    {byOwner && <span className="quote-activity-owners">
                      {[...slot.owners].map(([owner, totals]) => <span className="quote-activity-owner" key={owner}>
                        <strong>{owner}</strong>
                        <span data-series="quote">报价 <b className="tabular">{available ? totals.quotes : "—"}</b></span>
                        <span data-series="order">订单 <b className="tabular">{ordersAvailable ? totals.orders : "—"}</b></span>
                      </span>)}
                    </span>}
                  </motion.span>}
                </AnimatePresence>
              </button>;
            })}
          </div>
          {(available || ordersAvailable) && <ActivityProfile slots={slots} geometry={geometry} selected={index} available={available} ordersAvailable={ordersAvailable} />}
        </div>
      </div>
      <footer className="quote-activity-footer">
        {byOwner && <span className="sr-only" id={ownerDescriptionId}>{[...selected.owners].map(([owner, totals]) =>
          `${owner}，报价 ${available ? totals.quotes : "待接入"}，订单 ${ordersAvailable ? totals.orders : "待接入"}`).join("。")}</span>}
        <span aria-live="polite">
          <strong>{fullLabel(selected)}</strong> · {available ? `${selected.count} 份报价 · ${displayAmount(selected.amountCents)}` : "报价发出记录暂不可用"}
          {ordersAvailable && ` / ${selected.orders} 单订单`}
        </span>
        <div className="quote-activity-links">
          <a className="recent-quotes-details" href={detailsHref(selected.from, selected.through)}>查看报价 <ChevronRight size={14} aria-hidden="true" /></a>
          {orderDetailsHref && <a className="recent-quotes-details" href={orderDetailsHref(selected.from, selected.through)}>查看订单 <ChevronRight size={14} aria-hidden="true" /></a>}
        </div>
      </footer>
    </div>;
}
