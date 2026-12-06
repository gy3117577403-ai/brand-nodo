import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  beijingQuoteDayKey, formatQuotePeriod, issuedQuotesInRange, quoteActivityWindows, sentQuoteAmountCents,
  type QuoteActivityPeriod, type SentQuoteRecord
} from "./recent-quote-data";
import "./home-quote-activity.css";

interface ActivitySlot { from: string; through: string; count: number; amountCents: number }
interface QuoteActivityProps {
  quotes: SentQuoteRecord[];
  today: string;
  period: QuoteActivityPeriod;
  detailsHref: (from: string, through: string) => string;
  formatAmount: (amount: number) => string;
  available: boolean;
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

function ActivityProfile({ slots, geometry, selected }: {
  slots: ActivitySlot[];
  geometry: { width: number; columns: { left: number; width: number }[] };
  selected: number;
}) {
  const id = useId();
  const { width, columns } = geometry;
  if (!width || columns.length !== slots.length) return null;
  const maximum = Math.max(1, ...slots.map(slot => slot.count));
  const active = columns[selected];
  const points = columns.map((column, index) => ({
    x: column.left + column.width / 2, y: baseline - slots[index].count / maximum * 72
  }));
  const line = profileCurve([{ x: 0, y: points[0].y }, ...points, { x: width, y: points.at(-1)!.y }]);

  return <svg className="quote-activity-profile" viewBox={`0 0 ${width} ${contentHeight}`} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <clipPath id={`${id}-selected`}><rect x={active.left} y="0" width={active.width} height={contentHeight} /></clipPath>
      <linearGradient id={`${id}-quote`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" className="quote-activity-fill-quote" stopOpacity=".22" />
        <stop offset="100%" className="quote-activity-fill-quote" stopOpacity=".025" />
      </linearGradient>
    </defs>
    <path className="quote-activity-baseline" d={`M 0 ${baseline} H ${width}`} />
    <g data-series="quote">
      <path d={`${line} L ${width} ${contentHeight} H 0 Z`} fill={`url(#${id}-quote)`} />
      <path className="quote-activity-line" d={line} />
      <path className="quote-activity-active-line" d={line} clipPath={`url(#${id}-selected)`} />
      {points.map(({ x, y }, index) => <circle key={slots[index].from} cx={x} cy={y} r={index === selected ? 3.4 : 2}
        className="quote-activity-point" data-active={index === selected || undefined} />)}
    </g>
  </svg>;
}

export function QuoteActivity({ quotes, today, period, detailsHref, formatAmount, available }: QuoteActivityProps) {
  const [selectedDate, setSelectedDate] = useState("");
  const [geometry, setGeometry] = useState({ width: 0, columns: [] as { left: number; width: number }[] });
  const stageRef = useRef<HTMLDivElement>(null);
  const previousRange = useRef("");
  const reducedMotion = useReducedMotion();
  const byMonth = period === "six-months";
  const slots = useMemo<ActivitySlot[]>(() => {
    const windows = quoteActivityWindows(today, period);
    const periods = windows.map(window => ({ ...window, count: 0, amountCents: 0 }));
    const byStart = new Map(periods.map(slot => [slot.from, slot]));
    for (const quote of issuedQuotesInRange(quotes, windows[0].from, today)) {
      const day = beijingQuoteDayKey(Date.parse(quote.issuedAt));
      const slot = byStart.get(byMonth ? day.slice(0, 7) + "-01" : day);
      if (!slot) continue;
      slot.count += 1;
      slot.amountCents += sentQuoteAmountCents(quote);
    }
    return periods;
  }, [quotes, today, period, byMonth]);
  const selectedIndex = slots.findIndex(slot => slot.from === selectedDate);
  const index = selectedIndex >= 0 ? selectedIndex : slots.length - 1;
  const selected = slots[index];
  const totalQuotes = slots.reduce((sum, slot) => sum + slot.count, 0);
  const totalAmount = slots.reduce((sum, slot) => sum + slot.amountCents, 0);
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
          <div data-series="order"><dt>已确认订单</dt><dd><strong className="tabular">—</strong><span>待接入</span></dd></div>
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
                aria-label={`${fullLabel(slot)}，${available ? slot.count + " 份报价" : "报价记录暂不可用"}`}
                tabIndex={active ? 0 : -1} onClick={() => setSelectedDate(slot.from)} onKeyDown={event => navigateDate(event, slotIndex)}>
                <span className="quote-activity-compact" aria-hidden="true">
                  <span className="quote-activity-day">{label}</span>
                  <span className="quote-activity-pair">
                    <span data-series="quote"><strong className="tabular">{available ? slot.count : "—"}</strong><small>报</small></span>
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
                      <span data-series="quote"><span>金额</span><b className="quote-activity-amount tabular">{displayAmount(slot.amountCents)}</b></span>
                    </span>
                  </motion.span>}
                </AnimatePresence>
              </button>;
            })}
          </div>
          {available && <ActivityProfile slots={slots} geometry={geometry} selected={index} />}
        </div>
      </div>
      <footer className="quote-activity-footer">
        <span aria-live="polite">
          <strong>{fullLabel(selected)}</strong> · {available ? `${selected.count} 份 · ${displayAmount(selected.amountCents)}` : "报价发出记录暂不可用"}
        </span>
        <a className="recent-quotes-details" href={detailsHref(selected.from, selected.through)}>
          {byMonth ? "查看当月明细" : "查看当天明细"} <ChevronRight size={14} aria-hidden="true" />
        </a>
      </footer>
    </div>;
}
