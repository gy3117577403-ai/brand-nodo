import { Check } from "lucide-react";
import { useEffect, useRef, useState, type AnchorHTMLAttributes } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import { Progress } from "./arc/progress/progress";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { currentProductionStep, type PipelineSource, type ProductionOrder } from "./home-pipeline-data";
import { OpportunityBoard, type OpportunityData } from "./opportunity-board";
import type { QuoteOpportunity } from "./quote-intake-store";
import { HomeOrderFlow, plannedDateKey, PlannedDeliveryFilter, type PlannedDeliveryRange } from "./home-order-flow";
import type { BoardOrder } from "./production-board-data";
import { SettlementWorkspace, settlementSections,
  type SettlementAction, type SettlementOrder, type SettlementSection } from "./home-settlement";
import { TrackingControls, SalesSync, type Sync, type Tracking, type Change } from "./sales-tracking";
import { SearchField } from "./arc/search-field/search-field";
import "./home-pipeline.css";

interface PipelineInput {
  tracking?: Tracking;
  orderSync?: Sync;
  settlementTarget?: string;
  settlementSection?: string;
  dueFrom?: string;
  dueThrough?: string;
  opportunities?: OpportunityData;
  opportunityError?: boolean;
  opportunityId?: string;
  opportunityCreateRequest?: number;
  orders: readonly ProductionOrder[] | null;
  salesOrders?: readonly BoardOrder[] | null;
  orderQueue?: string;
  settlementOrders?: SettlementOrder[] | null;
  prepaymentHref?: string;
  orderId: string | null;
  selectedTab?: string;
  complaintQueue?: boolean;
  visible?: boolean;
}

interface PipelineLinks {
  retryOrders?: () => void;
  changeTracking?: Change;
  leaveTarget?: () => void;
  originalHref: (source: PipelineSource, id: string) => string;
  formatAmount: (amount: number | null) => string;
  closeOrder: () => void;
  orderHref?: (id: string) => string;
  invoiceHref?: (id: string, issued: boolean) => string;
  settlementAction?: (id: string, action: SettlementAction, note: string, ref?: string) => Promise<void>;
  registerInvoice?: (id: string) => void;
  technical?: boolean;
  mountLedger?: (host: HTMLDivElement | null) => void;
  mountTodos?: (host: HTMLDivElement | null) => void;
  mountTodoHeading?: (host: HTMLDivElement | null) => void;
  selectTab?: (tab: string) => void;
  selectDue?: (from: string, through: string) => void;
  refreshOpportunities?: () => Promise<unknown>;
  createOpportunityQuote?: (customer: string, opportunity: QuoteOpportunity) => void;
  closeOpportunity?: () => void;
  focusOpportunityCreateEntry?: () => void;
}

type OriginalLinkProps = Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "aria-haspopup" | "onClick">;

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
      <div><dt>交货日期</dt><dd className="tabular">{order.due}</dd></div>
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

function HomePipeline({ tracking, changeTracking, orderSync, retryOrders, settlementTarget, settlementSection: routeSection, leaveTarget,
  orders: production, salesOrders, orderQueue, settlementOrders = null, prepaymentHref, orderId, originalHref, orderHref, invoiceHref, settlementAction, registerInvoice, formatAmount, closeOrder,
  technical = false, selectedTab, complaintQueue = false, visible = true, mountLedger, mountTodos, mountTodoHeading, selectTab, dueFrom, dueThrough, selectDue,
  opportunities, opportunityError, opportunityId, opportunityCreateRequest, refreshOpportunities, createOpportunityQuote,
  closeOpportunity, focusOpportunityCreateEntry }: PipelineInput & PipelineLinks) {
  const [settlementSection, setSettlementSection] = useState<SettlementSection>("invoice");
  const [paymentSearch, searchPayments] = useState("");
  useEffect(() => {
    if (!routeSection) return;
    setSettlementSection(settlementSections.find(([id])=>id === routeSection)?.[0] || "invoice");
    searchPayments("");
  }, [routeSection, settlementTarget]);
  const orders = production ?? emptyProductionOrders;
  const order = orders.find(item => item.id === orderId);
  const [technicalRange, setTechnicalRange] = useState<PlannedDeliveryRange>();
  const dueRange = dueFrom && dueThrough
    ? { start: new Date(dueFrom + "T00:00:00"), end: new Date(dueThrough + "T00:00:00") } : undefined;
  function changeDueRange(range?: PlannedDeliveryRange) {
    selectDue?.(range ? plannedDateKey(range.start) : "", range ? plannedDateKey(range.end) : "");
  }
  const orderLink = useRef<HTMLAnchorElement | null>(null);
  const scrollBoundary = useRef<HTMLSpanElement>(null);

  const unified = !technical && Boolean(mountTodos);
  const view = !technical && selectedTab === "opportunities" ? "pipeline"
    : !technical && invoiceHref && selectedTab === "settlement" ? "settlement"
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

  const getOrderHref = orderHref ?? (id => originalHref("project", id));

  return <>
    <section className="home-pipeline arc-workbench-theme" data-view={view} data-workbench-tabs={unified || undefined}
      data-business-view={unified && view === "todo" && !complaintQueue || undefined}
      aria-label={technical ? "技术订单流转" : "销售工作台内容"}>
      <span ref={scrollBoundary} className="pipeline-scroll-boundary" aria-hidden="true" />
      <Tabs className="pipeline-tabs" value={view} onValueChange={selectTab}>
        <header className="pipeline-heading">
          {!complaintQueue && <TabsList variant="workbench" aria-label={technical ? "管线视图" : "工作台视图"}>
            {unified && <TabsTrigger value="todo" onClick={() => { if (view === "todo") selectTab?.("todo"); }}>业务</TabsTrigger>}
            <TabsTrigger value="production" onClick={() => { if (orderQueue) selectTab?.("production"); }}>
              <span className="pipeline-tab-caption">{technical ? "技术订单流转" : "订单进度"}</span>
            </TabsTrigger>
            {!technical && invoiceHref && <TabsTrigger value="settlement">开票与回款</TabsTrigger>}
          </TabsList>}
          {view === "settlement" && <div className="desk-primary flow-payment-search">
            <SearchField label="搜索开票与回款" autoComplete="off" clearLabel="清空搜索" value={paymentSearch}
              onValueChange={searchPayments} placeholder="订单、合同、客户、发票或凭证号"/>
          </div>}
          {unified && mountTodoHeading && <div ref={mountTodoHeading} className="pipeline-todo-heading"
            hidden={view !== "todo"} />}
          {!technical && <div className="pipeline-production-tools" hidden={view !== "production"}>
            <div id="home-order-tools" hidden={Boolean(orderQueue)} />
            {!orderQueue && <PlannedDeliveryFilter hideLabel range={dueRange} from={dueFrom} through={dueThrough} onChange={changeDueRange} />}
          </div>}
          {unified && !complaintQueue && (view !== "production" || orderSync?.failed) && orderSync && retryOrders &&
            <SalesSync sync={orderSync} retry={retryOrders}/>}
        </header>
        {unified && <TabsContent value="todo" forceMount hidden={view !== "todo"} className="pipeline-todos"
          {...(complaintQueue ? { "aria-labelledby": "home-todo-title", role: "region" } : {})}>
          <div ref={!orderQueue ? mountTodos : undefined} />
        </TabsContent>}
        {technical ? <TabsContent value="production" className="pipeline-content pipeline-content-production">
          <HomeOrderFlow sales={salesOrders ?? null} production={production} dueRange={technicalRange}
            onDueChange={setTechnicalRange} orderHref={getOrderHref}
            productionLink={id => originalLinkProps(id, "production")} formatAmount={formatAmount} technical />
        </TabsContent> : <TabsContent value="production" forceMount hidden={view !== "production"}
          className="pipeline-ledger" data-order-view={orderQueue ? undefined : "table"}>
          {tracking && !orderQueue && changeTracking &&
            <TrackingControls data={visible && view === "production" ? tracking : {...tracking,open:""}} change={changeTracking}/>}
          <div id="home-order-slot" ref={mountLedger} hidden={Boolean(orderQueue)} />
          {orderQueue && <div className="pipeline-todos" ref={mountTodos} />}
        </TabsContent>}
        {!technical && invoiceHref && settlementAction && registerInvoice &&
          <TabsContent value="settlement" className="pipeline-settlement">
          {view === "settlement" && <div className="pipeline-settlement-switcher">
            {settlementSection === "receipts" && prepaymentHref && <a className="button" href={prepaymentHref}>合同预付款</a>}
            <SegmentedControl variant="workbench" label="开票与回款分类" value={settlementSection}
              options={settlementSections.map(([value, label]) => ({ value, label }))}
              onValueChange={value => {
                const section = settlementSections.find(([id]) => id === value)?.[0];
                if (section) setSettlementSection(section);
              }} />
          </div>}
            <SettlementWorkspace orders={settlementOrders} target={settlementTarget} leaveTarget={leaveTarget}
              stale={orderSync?.failed} search={paymentSearch} section={settlementSection} {...{ invoiceHref, settlementAction, registerInvoice }} />
          </TabsContent>}
        {!technical && <section aria-label="商机线索" hidden={view !== "pipeline"}
          className="pipeline-content pipeline-content-opportunity">
          {refreshOpportunities && createOpportunityQuote && closeOpportunity &&
            <OpportunityBoard data={opportunities} failed={opportunityError} selectedId={opportunityId}
              visible={visible && view === "pipeline"} createRequest={opportunityCreateRequest} focusCreateEntry={focusOpportunityCreateEntry}
              format={formatAmount} reload={refreshOpportunities} createQuote={createOpportunityQuote} clearSelection={closeOpportunity} />}
        </section>}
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
