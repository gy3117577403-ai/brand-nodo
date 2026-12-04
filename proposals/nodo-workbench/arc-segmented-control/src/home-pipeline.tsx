import { Check, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import { Progress } from "./arc/progress/progress";
import {
  currentOrderLane, currentProductionStep, preparationExamples, productionFlow, productionOrders,
  type FlowOrder, type OrderFlowLane, type ProductionOrder
} from "./home-pipeline-data";
import "./home-pipeline.css";

interface PipelineLinks {
  originalHref: (id: string) => string;
  formatAmount: (amount: number) => string;
  closeOrder: () => void;
}

const dueFormatter = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", timeZone: "UTC" });
const orders: readonly FlowOrder[] = [...preparationExamples, ...productionOrders];
const ordersByLane = new Map<OrderFlowLane, FlowOrder[]>();
for (const order of orders) {
  const lane = currentOrderLane(order);
  if (!lane) continue;
  const list = ordersByLane.get(lane) ?? [];
  list.push(order);
  ordersByLane.set(lane, list);
}
const dueDates = [...new Set([...ordersByLane.values()].flatMap(items => items.map(order => order.due)))].sort();
const dueOptionFormatter = dueDates.some(date => date.slice(0, 4) !== dueDates[0].slice(0, 4))
  ? new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
  : dueFormatter;

function OrderProgress({ order, label }: { order: ProductionOrder; label: string }) {
  return <Progress className="pipeline-progress" label={label} value={order.completed} max={order.steps.length} showValue />;
}

function OrderRecord({ order, formatAmount }: { order: FlowOrder; formatAmount: PipelineLinks["formatAmount"] }) {
  const inFactory = "steps" in order;
  return <>
    <dl className="pipeline-order-facts">
      <div><dt>{inFactory ? "当前工序" : "当前事项"}</dt><dd><Badge className="pipeline-step" tone="info" size="sm">
        {inFactory ? currentProductionStep(order) : order.activity}
      </Badge></dd></div>
      <div><dt>计划交期</dt><dd className="tabular">{order.due}</dd></div>
      <div><dt>计划数量</dt><dd className="tabular">{order.quantity} 件</dd></div>
      <div><dt>订单金额</dt><dd className="pipeline-money">{formatAmount(order.amount)}</dd></div>
      <div className="pipeline-order-wide">
        <dt>{inFactory ? "材料与核心工艺" : "下一步"}</dt>
        <dd>{inFactory ? `${order.material} · ${order.process}` : order.next}</dd>
      </div>
    </dl>
    {inFactory && <div className="pipeline-order-progress">
      <OrderProgress order={order} label="工序进度" />
      <ol className="pipeline-order-steps" aria-label="工序列表">
        {order.steps.map((step, index) => <li key={step.label}
          data-done={index < order.completed || undefined}
          aria-current={index === order.completed ? "step" : undefined}>
          {index < order.completed ? <Check size={13} aria-hidden="true" /> : <span aria-hidden="true">{index + 1}</span>}
          <span>{step.label}</span>
        </li>)}
      </ol>
    </div>}
    <footer className="pipeline-order-footer">
      <DialogClose asChild><Button variant="secondary" size="sm">返回订单流转</Button></DialogClose>
    </footer>
  </>;
}

function OrderLane({ lane, label, laneOrders, originalHref, formatAmount, onOpen }: {
  lane: OrderFlowLane;
  label?: string;
  laneOrders: FlowOrder[];
  originalHref: PipelineLinks["originalHref"];
  formatAmount: PipelineLinks["formatAmount"];
  onOpen: (link: HTMLAnchorElement) => void;
}) {
  return <div className="order-flow-lane" data-lane={lane} aria-labelledby={label ? `order-flow-${lane}` : undefined}>
    {label && <div className="order-flow-step-heading">
      <h4 id={`order-flow-${lane}`}>{label}</h4><span className="tabular">{laneOrders.length}</span>
    </div>}
    {laneOrders.length ? <ul className="order-flow-cards" role="list">
      {laneOrders.map(order => {
        const inFactory = "steps" in order;
        return <li key={order.id}>
          <a className="order-flow-card" href={originalHref(order.id)} aria-haspopup="dialog"
            onClick={event => onOpen(event.currentTarget)}>
            <span className="order-flow-card-top">
              <span className="pipeline-source">{order.id}</span><ExternalLink size={13} aria-hidden="true" />
            </span>
            <strong className="order-flow-subject">{order.subject}</strong>
            <span className="order-flow-customer">{order.customer}</span>
            <span className="order-flow-card-status">
              <Badge className="order-flow-card-activity" size="sm" tone="neutral">{inFactory ? currentProductionStep(order) : order.activity}</Badge>
              {!inFactory && <small>本地示例</small>}
            </span>
            <span className="order-flow-card-facts">
              <span>计划交期 <time dateTime={order.due}>{dueFormatter.format(new Date(order.due))}</time></span>
              <strong className="pipeline-money">{formatAmount(order.amount)}</strong>
            </span>
            {inFactory && <OrderProgress order={order} label={`已完成 ${order.completed}/${order.steps.length} 道`} />}
          </a>
        </li>;
      })}
    </ul> : <p className="order-flow-empty">暂无订单</p>}
  </div>;
}

function HomePipeline({ orderId, originalHref, formatAmount, closeOrder }: { orderId: string | null } & PipelineLinks) {
  const order = orders.find(item => item.id === orderId);
  const orderLink = useRef<HTMLAnchorElement | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ back: false, forward: false });
  const [selectedDue, setSelectedDue] = useState("");
  const visibleByLane = useMemo(() => selectedDue
    ? new Map([...ordersByLane].map(([lane, items]) => [lane, items.filter(item => item.due === selectedDue)]))
    : ordersByLane, [selectedDue]);
  const visibleCount = [...visibleByLane.values()].reduce((count, items) => count + items.length, 0);

  useLayoutEffect(() => {
    const scroll = viewport.current;
    if (!scroll) return;
    const firstLane = selectedDue ? board.current?.querySelector(".order-flow-lane:has(.order-flow-card)") : null;
    const left = firstLane ? firstLane.getBoundingClientRect().left - scroll.getBoundingClientRect().left + scroll.scrollLeft : 0;
    scroll.scrollTo({ left, behavior: "instant" });
  }, [selectedDue]);

  useEffect(() => {
    const scroll = viewport.current;
    const content = board.current;
    if (!scroll || !content) return;
    const sync = () => {
      const back = scroll.scrollLeft > 1;
      const forward = scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 1;
      setEdges(previous => previous.back === back && previous.forward === forward ? previous : { back, forward });
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(scroll);
    observer.observe(content);
    scroll.addEventListener("scroll", sync, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener("scroll", sync);
    };
  }, []);

  function shiftBoard(direction: number) {
    const scroll = viewport.current;
    if (scroll) scroll.scrollBy({ left: direction * Math.round(scroll.clientWidth * .8) });
  }

  const laneProps = { originalHref, formatAmount, onOpen: (link: HTMLAnchorElement) => { orderLink.current = link; } };
  const productionCount = productionFlow.reduce((count, { lane }) => count + (visibleByLane.get(lane)?.length ?? 0), 0);
  const department = (lane: "sales" | "technical" | "quality", label: string) => {
    const laneOrders = visibleByLane.get(lane) ?? [];
    return <section className="order-flow-department" data-department={lane} aria-labelledby={`order-flow-${lane}`}>
      <header className="order-flow-department-heading">
        <h3 id={`order-flow-${lane}`}>{label}</h3><Badge size="sm" tone="neutral">{laneOrders.length}</Badge>
      </header>
      <OrderLane lane={lane} laneOrders={laneOrders} {...laneProps} />
    </section>;
  };

  return <section className="home-pipeline arc-workbench-theme" aria-labelledby="home-order-flow-title">
    <header className="pipeline-heading">
      <div className="pipeline-heading-title">
        <h2 id="home-order-flow-title">订单流转</h2>
        <Badge tone="neutral" size="sm" aria-live="polite">{visibleCount}<span className="sr-only"> 条流转中订单</span></Badge>
      </div>
      <div className="order-flow-tools">
        <label className="order-flow-due-filter">
          <span>计划交期</span>
          <select value={selectedDue} onChange={event => setSelectedDue(event.target.value)}>
            <option value="">全部交期</option>
            {dueDates.map((date, index) => <option key={date} value={date}>
              {dueOptionFormatter.format(new Date(date))}{index === 0 ? "（最近）" : ""}
            </option>)}
          </select>
        </label>
        {(edges.back || edges.forward) && <div className="order-flow-arrows">
          <button type="button" aria-label="向左查看订单环节" disabled={!edges.back} onClick={() => shiftBoard(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="向右查看订单环节" disabled={!edges.forward} onClick={() => shiftBoard(1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>}
      </div>
    </header>
    <div ref={viewport} className="order-flow-viewport" role="group" aria-label="订单流转看板" tabIndex={0}>
      <div ref={board} className="order-flow-board">
        {department("sales", "销售")}
        {department("technical", "技术")}
        <section className="order-flow-department" data-department="production" aria-labelledby="order-flow-production">
          <header className="order-flow-department-heading">
            <h3 id="order-flow-production">生产</h3><Badge size="sm" tone="neutral">{productionCount}</Badge>
          </header>
          {productionFlow.map(({ lane, label }) => <OrderLane key={lane} lane={lane} label={label} laneOrders={visibleByLane.get(lane) ?? []} {...laneProps} />)}
        </section>
        {department("quality", "质量")}
      </div>
    </div>
    <Dialog open={Boolean(order)} onOpenChange={open => { if (!open) closeOrder(); }}>
      <DialogContent className="arc-workbench-theme pipeline-order-dialog"
        title={order ? `${"steps" in order ? "生产单" : "订单"} ${order.id}` : "订单"}
        description={order && `${order.customer} · ${order.subject}${"steps" in order ? "" : " · 本地示例"}`}
        onCloseAutoFocus={event => {
          if (!orderLink.current?.isConnected) return;
          event.preventDefault();
          orderLink.current.focus({ preventScroll: true });
        }}>
        {order && <OrderRecord order={order} formatAmount={formatAmount} />}
      </DialogContent>
    </Dialog>
  </section>;
}

export function mountHomePipeline(host: HTMLElement, links: PipelineLinks) {
  const root = createRoot(host);
  return (orderId: string | null) => root.render(<HomePipeline orderId={orderId} {...links} />);
}
