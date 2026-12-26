import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type CSSProperties } from "react";
import Badge from "./arc/badge/badge";
import { Calendar } from "./arc/calendar/calendar";
import { Progress } from "./arc/progress/progress";
import type { WorkbenchOrder } from "./home-order-data";
import { currentProductionStep, type ProductionOrder } from "./home-pipeline-data";
import { productionStepLane, productionSteps as productionFlow } from "./production-board-data";
import { missingDueLabel, deliveryLabel } from "./sales-home-presentation";
import "./home-order-flow.css";

const productionIntake = "待生产接收";
const unclassifiedStep = "工序未归类";
type Workshop = typeof productionFlow[number] | typeof productionIntake | typeof unclassifiedStep;
type Lane = "sales" | "technical" | "quality" | "delivery" | "closed" | Workshop;
const qualitySteps = new Set(["质检", "终检", "质量"]);

export type PlannedDeliveryRange = { start: Date; end: Date };

export function plannedDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

export function filterOrdersByDue<T extends { due?: string }>(orders: T[], range?: PlannedDeliveryRange) {
  if (!range) return orders;
  const start = plannedDateKey(range.start);
  const end = plannedDateKey(range.end);
  return orders.filter(({ due }) => due && start <= due && due <= end);
}

export function PlannedDeliveryFilter({ range, from, through, hideLabel, onChange }: {
  from?: string; through?: string; hideLabel?: boolean;
  range?: PlannedDeliveryRange; onChange: (range?: PlannedDeliveryRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<Date>();
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const valueId = useId();
  const rangeStart = range && plannedDateKey(range.start);
  const rangeEnd = range && plannedDateKey(range.end);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) setStart(undefined);
  }

  function applyRange(next?: PlannedDeliveryRange) {
    onChange(next);
    changeOpen(false);
  }

  function pickDay(date: Date) {
    if (!start) {
      setStart(date);
      return;
    }
    applyRange(start <= date ? { start, end: date } : { start: date, end: start });
  }

  return <div className="order-flow-due-filter">
    <span id={labelId} className={hideLabel ? "sr-only" : undefined}>交货日期</span>
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger ref={trigger} className="order-flow-due-trigger" aria-labelledby={`${labelId} ${valueId}`}>
        <span id={valueId} className="tabular">{rangeStart && rangeEnd
          ? <><time dateTime={rangeStart}>{rangeStart}</time> 至 <time dateTime={rangeEnd}>{rangeEnd}</time></>
          : from ? from + " 起" : through ? through + " 前" : "全部交货日期"}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="order-flow-due-calendar arc-workbench-theme" aria-label="选择交货日期"
          align="end" sideOffset={6} collisionPadding={12}>
          <p className="order-flow-due-hint" role="status">{start
            ? <>开始日期 <time dateTime={plannedDateKey(start)}>{plannedDateKey(start)}</time>，请选择结束日期</>
            : "请选择开始日期"}</p>
          <Calendar value={start ?? range?.start} range={start ? undefined : range} onChange={pickDay} locale="zh-CN" />
          <div className="order-flow-due-calendar-footer">
            <button type="button" className="button ghost" onClick={() => applyRange()}>全部交货日期</button>
            {start && <button type="button" className="button ghost" onClick={() => applyRange({ start, end: start })}>仅此一天</button>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {(range || from || through) && <button type="button" className="order-flow-due-clear" aria-label="清除交货日期" title="清除交货日期"
      onClick={() => { trigger.current?.focus({ preventScroll: true }); applyRange(); }}>
      <X size={15} aria-hidden="true" />
    </button>}
  </div>;
}

type LinkProps = Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "aria-haspopup" | "onClick">;
type LedgerFacts = {
  quote: string; actor: string; delivery: string; deadline: { text: string; tone: string };
};
type FlowCard = {
  facts?: LedgerFacts;
  id: string; label: string; customer?: string; subject: string; lane: Lane; amount: number | null;
  due: string; production?: ProductionOrder; kind: "sales" | "production";
};

function productionLane(step: string): Lane {
  const name = step.trim().replace(/中$/, "");
  if (name === productionIntake) return productionIntake;
  if (qualitySteps.has(name)) return "quality";
  return productionStepLane(name) ?? unclassifiedStep;
}

export function buildOrderFlowCards(sales: readonly (WorkbenchOrder & { ledgerFacts?: LedgerFacts })[], production: readonly ProductionOrder[], ledger = false): FlowCard[] {
  const byOrder = new Map(production.map(order => [order.salesOrderId ?? order.id, order]));
  const cards: FlowCard[] = [];
  for (const order of sales) {
    const stage = order.stage;
    if (stage !== "sales" && stage !== "technical" && stage !== "production" && stage !== "quality"
        && !(ledger && (stage === "delivery" || stage === "closed"))) continue;
    const work = stage === "production" ? byOrder.get(order.id) : undefined;
    const current = order.currentNode ?? "";
    const step = work && productionLane(current) === unclassifiedStep ? currentProductionStep(work) : current;
    cards.push({
      id: order.id, label: step, customer: order.customer, subject: order.name,
      lane: stage === "production" ? productionLane(step) : stage,
      amount: order.amount ?? null, due: order.due ?? (ledger ? "" : work?.due ?? ""),
      production: work, kind: "sales", facts: order.ledgerFacts,
    });
  }
  // The ledger already supplies the visible, sorted sales orders. Linked production only describes their steps.
  if (ledger) return cards;
  const salesIds = new Set(sales.map(order => order.id));
  for (const order of production) {
    if (salesIds.has(order.salesOrderId ?? order.id) || order.completed >= order.steps.length) continue;
    const step = currentProductionStep(order);
    cards.push({ ...order, label: step, lane: productionLane(step), production: order, kind: "production" });
  }
  return cards.sort((a, b) => Number(!a.due) - Number(!b.due) || a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
}

export function PlannedDue({ due }: { due: string }) {
  const label = deliveryLabel(due);
  return <time className="pipeline-due tabular" dateTime={due}>{due}
    {label && <small data-overdue={label === "已逾期"}>{label}</small>}
  </time>;
}

function OrderLane({ items, label, orderHref, productionLink, formatAmount, technical }: {
  items: FlowCard[]; label?: string; orderHref: (id: string) => string;
  productionLink: (id: string) => LinkProps; formatAmount: (amount: number | null) => string;
  technical: boolean;
}) {
  return <div className="order-flow-lane">
    {label && <header className="order-flow-step-heading"><h4>{label}</h4><span className="tabular">{items.length}</span></header>}
    {items.length ? <ul className="order-flow-cards">
      {items.map(order => <li key={order.kind + ":" + order.id}>
        <a className="order-flow-card" data-order-id={order.id} {...(order.kind === "production" ? productionLink(order.id) : { href: orderHref(order.id) })}>
          <span className="order-flow-card-top"><span className="pipeline-source tabular">{order.id}</span><ExternalLink size={12} aria-hidden="true" /></span>
          <strong className="order-flow-subject">{order.subject}</strong>
          {order.customer && <span className="order-flow-customer">{order.customer}</span>}
          {order.label && <span className="order-flow-card-status"><Badge className="order-flow-card-activity" tone="info" size="sm">{order.label}</Badge></span>}
          <span className="order-flow-card-facts">
            {order.facts ? <>
              {order.facts.quote && <span>来源报价 {order.facts.quote}</span>}
              <span>当前负责人 {order.facts.actor}</span>
              <span>交货日期 {order.due && <time dateTime={order.due}>{order.due}</time>}
                <span className="order-flow-deadline" data-tone={order.facts.deadline.tone}>{order.facts.deadline.text}</span>
                {!order.due && !order.facts.deadline.text && "未记录"}
              </span>
              <span>交付进度 {order.facts.delivery}</span>
            </> : <span>交货日期 {!order.due ? "未填写" : technical ? <time dateTime={order.due}>{order.due}</time> : <PlannedDue due={order.due} />}</span>}
            {!technical && <span className="pipeline-money">{formatAmount(order.amount)}</span>}
          </span>
          {order.production?.steps.length ? <Progress className="pipeline-progress" value={order.production.completed}
            max={order.production.steps.length} label="生产进度" showValue /> : null}
        </a>
      </li>)}
    </ul> : <p className="order-flow-empty">暂无订单</p>}
  </div>;
}

export function HomeOrderFlow({ sales, production, flowCards, orderHref, productionLink, formatAmount, dueRange, onDueChange,
  technical = false, compact = false, scrollButtons = true }: {
  sales: readonly WorkbenchOrder[] | null; production: readonly ProductionOrder[] | null; flowCards?: FlowCard[];
  orderHref: (id: string) => string; productionLink: (id: string) => LinkProps; formatAmount: (amount: number | null) => string;
  dueRange?: PlannedDeliveryRange; onDueChange?: (range?: PlannedDeliveryRange) => void;
  technical?: boolean;
  compact?: boolean;
  scrollButtons?: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ back: false, forward: false });
  const cards = useMemo(() => flowCards ?? buildOrderFlowCards(sales ?? [], production ?? []), [flowCards, sales, production]);
  const visible = filterOrdersByDue(cards, dueRange);
  const workshops = [
    ...(cards.some(order => order.lane === productionIntake) ? [productionIntake] : []),
    ...productionFlow,
    ...(cards.some(order => order.lane === unclassifiedStep) ? [unclassifiedStep] : []),
  ];
  const productionCount = visible.filter(order => workshops.some(lane => lane === order.lane)).length;

  useLayoutEffect(() => {
    const scroll = viewport.current;
    if (!scroll) return;
    const firstLane = dueRange ? board.current?.querySelector(".order-flow-lane:has(.order-flow-card)") : null;
    const left = firstLane ? firstLane.getBoundingClientRect().left - scroll.getBoundingClientRect().left + scroll.scrollLeft : 0;
    scroll.scrollTo({ left, behavior: "instant" });
  }, [dueRange]);

  useEffect(() => {
    if (!scrollButtons) return;
    const scroll = viewport.current;
    const content = board.current;
    if (!scroll || !content) return;
    const sync = () => {
      const back = scroll.scrollLeft > 1;
      const forward = scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 1;
      setEdges(previous => previous.back === back && previous.forward === forward ? previous : { back, forward });
    };
    const observer = new ResizeObserver(sync);
    observer.observe(scroll);
    observer.observe(content);
    scroll.addEventListener("scroll", sync, { passive: true });
    sync();
    return () => { observer.disconnect(); scroll.removeEventListener("scroll", sync); };
  }, [scrollButtons]);

  function shiftBoard(direction: number) {
    const scroll = viewport.current;
    if (scroll) scroll.scrollBy({ left: direction * Math.round(scroll.clientWidth * .8) });
  }

  const laneProps = { orderHref, productionLink, formatAmount, technical };
  const showShipping = !technical || visible.some(order => order.lane === "delivery");
  const closed = visible.some(order => order.lane === "closed");
  function department(lane: Exclude<Lane, Workshop>, label: string) {
    const items = visible.filter(order => order.lane === lane);
    return <section className="order-flow-department" data-department={lane} aria-labelledby={`order-flow-${lane}`}>
      <header className="order-flow-department-heading">
        <h3 id={`order-flow-${lane}`}>{label}</h3><Badge size="sm" tone="neutral">{items.length}</Badge>
      </header>
      <OrderLane items={items} {...laneProps} />
    </section>;
  }

  const showArrows = scrollButtons && (edges.back || edges.forward);
  return <>
    {(onDueChange || showArrows) && <div className="order-flow-tools" data-filter-empty={compact && visible.length === 0 || undefined}>
      {onDueChange && <span className="home-order-flow-count" aria-live="polite">
        {compact && !visible.length ? (dueRange ? "所选交货日期内暂无流转订单" : "暂无流转订单") :
          sales === null && production === null ? (technical ? "暂无可用技术订单" : "订单与生产记录待接入") : `${visible.length} 条流转中订单`}
        {compact && dueRange && <span className="sales-omitted-orders">{missingDueLabel(cards)}</span>}
      </span>}
      {onDueChange && <PlannedDeliveryFilter range={dueRange} onChange={onDueChange} />}
      {showArrows && <div className="order-flow-arrows">
        <button type="button" aria-label="向左查看订单环节" disabled={!edges.back} onClick={() => shiftBoard(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
        <button type="button" aria-label="向右查看订单环节" disabled={!edges.forward} onClick={() => shiftBoard(1)}><ChevronRight size={16} aria-hidden="true" /></button>
      </div>}
    </div>}
    <div ref={viewport} className="order-flow-viewport" role="region" aria-label="订单流转看板" tabIndex={0}
      hidden={compact && visible.length === 0}>
      <div ref={board} className="order-flow-board" style={{ "--workshop-lanes": workshops.length, "--extra-lanes": Number(showShipping) + Number(closed) } as CSSProperties}>
        {department("sales", technical ? "已转单" : "销售")}
        {department("technical", "技术")}
        <section className="order-flow-department" data-department="production" aria-labelledby="order-flow-production">
          <header className="order-flow-department-heading">
            <h3 id="order-flow-production">生产</h3><Badge size="sm" tone="neutral">{productionCount}</Badge>
          </header>
          {workshops.map(label => <OrderLane key={label} label={label} items={visible.filter(order => order.lane === label)} {...laneProps} />)}
        </section>
        {department("quality", "质量")}
        {showShipping && department("delivery", "发货")}
        {closed && department("closed", "已完成")}
      </div>
    </div>
  </>;
}
