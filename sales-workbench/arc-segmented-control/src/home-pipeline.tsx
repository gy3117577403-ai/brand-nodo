import { Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import { Progress } from "./arc/progress/progress";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { currentProductionStep, type PipelineSource, type ProductionOrder } from "./home-pipeline-data";
import { OpportunityBoard, type OpportunityData } from "./opportunity-board";
import { buildOrderFlowCards, HomeOrderFlow, plannedDateKey, PlannedDeliveryFilter, type PlannedDeliveryRange } from "./home-order-flow";
import "./home-pipeline.css";
import type { WorkbenchOrder } from "./home-order-data";

interface PipelineInput {
  dueFrom?: string;
  dueThrough?: string;
  opportunities?: OpportunityData;
  opportunityError?: boolean;
  opportunityId?: string;
  opportunityCreateRequest?: number;
  orders: readonly ProductionOrder[] | null;
  salesOrders?: readonly WorkbenchOrder[] | null;
  orderId: string | null;
  selectedTab?: string;
  visible?: boolean;
}

interface PipelineLinks {
  originalHref: (source: PipelineSource, id: string) => string;
  formatAmount: (amount: number | null) => string;
  closeOrder: () => void;
  orderHref?: (id: string) => string;
  technical?: boolean;
  mountLedger?: (host: HTMLDivElement | null) => void;
  mountTodos?: (host: HTMLDivElement | null) => void;
  mountTodoHeading?: (host: HTMLDivElement | null) => void;
  selectTab?: (tab: string) => void;
  selectDue?: (from: string, through: string) => void;
  refreshOpportunities?: () => Promise<unknown>;
  createOpportunityQuote?: (customer: string) => void;
  closeOpportunity?: () => void;
  focusOpportunityCreateEntry?: () => void;
}

type OriginalLinkProps = Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "aria-haspopup" | "onClick">;

const productionViews = [{ value: "table", label: "表格" }, { value: "board", label: "看板" }];
const emptyProductionOrders: readonly ProductionOrder[] = [];

function OrderProgress({
  order, label = `已完成 ${order.completed}/${order.steps.length} 道`
}: { order: ProductionOrder; label?: string }) {
  return <Progress className="pipeline-progress" label={label} value={order.completed} max={order.steps.length} showValue />;
}

function ProductionRecord({ order, formatAmount }: { order: ProductionOrder; formatAmount: PipelineLinks["formatAmount"] }) {
  return <>
    <dl className="pipeline-order-facts">
      <div><dt>当前工序</dt><dd><Badge className="pipeline-step" tone="info" size="sm">{currentProductionStep(order)}</Badge></dd></div>
      <div><dt>计划交期</dt><dd className="tabular">{order.due}</dd></div>
      <div><dt>计划数量</dt><dd className="tabular">{order.quantity} 件</dd></div>
      <div><dt>订单金额</dt><dd className="pipeline-money">{formatAmount(order.amount)}</dd></div>
      <div className="pipeline-order-wide"><dt>材料与核心工艺</dt><dd>{order.material} · {order.process}</dd></div>
    </dl>
    <div className="pipeline-order-progress">
      <OrderProgress order={order} label="工序进度" />
      <ol className="pipeline-order-steps" aria-label="工序列表">
        {order.steps.map((step, index) => <li key={step}
          data-done={index < order.completed || undefined}
          aria-current={index === order.completed ? "step" : undefined}>
          {index < order.completed ? <Check size={13} aria-hidden="true" /> : <span aria-hidden="true">{index + 1}</span>}
          <span>{step}</span>
        </li>)}
      </ol>
    </div>
    <footer className="pipeline-order-footer">
      <DialogClose asChild><Button variant="secondary" size="sm">返回列表</Button></DialogClose>
    </footer>
  </>;
}

function HomePipeline({ orders: production, salesOrders, orderId, originalHref, orderHref, formatAmount, closeOrder,
  technical = false, selectedTab, visible = true, mountLedger, mountTodos, mountTodoHeading, selectTab, dueFrom, dueThrough, selectDue,
  opportunities, opportunityError, opportunityId, opportunityCreateRequest, refreshOpportunities, createOpportunityQuote,
  closeOpportunity, focusOpportunityCreateEntry }: PipelineInput & PipelineLinks) {
  const orders = production ?? emptyProductionOrders;
  const order = orders.find(item => item.id === orderId);
  const [productionView, setProductionView] = useState("table");
  const [technicalRange, setTechnicalRange] = useState<PlannedDeliveryRange>();
  const dueRange = dueFrom && dueThrough
    ? { start: new Date(dueFrom + "T00:00:00"), end: new Date(dueThrough + "T00:00:00") } : undefined;
  function changeDueRange(range?: PlannedDeliveryRange) {
    selectDue?.(range ? plannedDateKey(range.start) : "", range ? plannedDateKey(range.end) : "");
  }
  const orderLink = useRef<HTMLAnchorElement | null>(null);
  const scrollBoundary = useRef<HTMLSpanElement>(null);

  const flowCards = useMemo(() => buildOrderFlowCards(salesOrders ?? [], orders, !technical), [salesOrders, orders, technical]);
  const unified = !technical && Boolean(mountTodos);
  const view = !technical && selectedTab === "pipeline" ? "pipeline"
    : unified && selectedTab !== "production" ? "todo" : "production";

  useEffect(() => {
    const boundary = scrollBoundary.current;
    const card = boundary?.parentElement;
    const viewport = card?.closest(".home-workbench-scroll");
    if (!boundary || !card || !viewport || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(([entry]) => {
      card.toggleAttribute("data-table-scroll-deferred", !entry.isIntersecting);
    }, { root: viewport });
    observer.observe(boundary);
    return () => observer.disconnect();
  }, []);

  function originalLinkProps(id: string, source: PipelineSource): OriginalLinkProps {
    const opensOrder = source === "production";
    return {
      href: originalHref(source, id),
      "aria-haspopup": opensOrder ? "dialog" : undefined,
      onClick: opensOrder ? event => { orderLink.current = event.currentTarget; } : undefined
    };
  }

  const board = <HomeOrderFlow sales={salesOrders ?? null} production={production} flowCards={flowCards}
    dueRange={technical ? technicalRange : undefined} onDueChange={technical ? setTechnicalRange : undefined}
    orderHref={orderHref ?? (id => originalHref("project", id))}
    productionLink={id => originalLinkProps(id, "production")} formatAmount={formatAmount} technical={technical} />;

  return <>
    <section className="home-pipeline arc-workbench-theme" data-view={view} data-workbench-tabs={unified || undefined}
      aria-label={technical ? "技术订单流转" : "销售工作台内容"}>
      <span ref={scrollBoundary} className="pipeline-scroll-boundary" aria-hidden="true" />
      <Tabs className="pipeline-tabs" value={view} onValueChange={selectTab}>
        <header className="pipeline-heading">
          <TabsList variant="workbench" aria-label={technical ? "管线视图" : "工作台视图"}>
            {unified && <TabsTrigger value="todo">我的待办</TabsTrigger>}
            <TabsTrigger value="production">
              <span className="pipeline-tab-caption">{technical ? "技术订单流转" : "订单进度"}</span>
            </TabsTrigger>
            {!technical && <TabsTrigger value="pipeline">商机线索</TabsTrigger>}
          </TabsList>
          {unified && mountTodoHeading && <div ref={mountTodoHeading} className="pipeline-todo-heading"
            hidden={view !== "todo"} />}
          {!technical && <div className="pipeline-production-tools" hidden={view !== "production"}>
            <div id="home-order-tools" />
            <PlannedDeliveryFilter range={dueRange} from={dueFrom} through={dueThrough} onChange={changeDueRange} />
            <SegmentedControl variant="workbench" label="订单进度视图"
              options={productionViews} value={productionView} onValueChange={setProductionView} />
          </div>}
        </header>
        {unified && <TabsContent value="todo" forceMount hidden={view !== "todo"} className="pipeline-todos">
          <div ref={mountTodos} />
        </TabsContent>}
        {technical ? <TabsContent value="production" className="pipeline-content pipeline-content-production">
          {board}
        </TabsContent> : <TabsContent value="production" forceMount hidden={view !== "production"}
          className="pipeline-ledger" data-order-view={productionView}>
          <div id="home-order-slot" ref={mountLedger} />
          {productionView === "board" && flowCards.length > 0 && <div className="pipeline-content-production">{board}</div>}
        </TabsContent>}
        {!technical && <TabsContent value="pipeline" forceMount hidden={view !== "pipeline"}
          className="pipeline-content pipeline-content-opportunity">
          {refreshOpportunities && createOpportunityQuote && closeOpportunity &&
            <OpportunityBoard data={opportunities} failed={opportunityError} selectedId={opportunityId}
              visible={visible && view === "pipeline"} createRequest={opportunityCreateRequest} focusCreateEntry={focusOpportunityCreateEntry}
              format={formatAmount} reload={refreshOpportunities} createQuote={createOpportunityQuote} clearSelection={closeOpportunity} />}
        </TabsContent>}
      </Tabs>
    </section>
    <Dialog open={Boolean(order)} onOpenChange={open => { if (!open) closeOrder(); }}>
      <DialogContent className="arc-workbench-theme pipeline-order-dialog"
        title={order ? "生产单 " + order.id : "生产单"}
        description={order && order.customer + " · " + order.subject}
        onCloseAutoFocus={event => {
          if (!orderLink.current?.isConnected) return;
          event.preventDefault();
          orderLink.current.focus({ preventScroll: true });
        }}>
        {order && <ProductionRecord order={order} formatAmount={formatAmount} />}
      </DialogContent>
    </Dialog>
  </>;
}

export function mountHomePipeline(host: HTMLElement, links: PipelineLinks) {
  const root = createRoot(host);
  return (input: PipelineInput) => root.render(<HomePipeline {...input} {...links} />);
}
