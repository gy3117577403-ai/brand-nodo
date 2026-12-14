import { Check, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import { Progress } from "./arc/progress/progress";
import { RadioCards } from "./arc/radio-cards/radio-cards";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import {
  collectPipeline, currentProductionStep, pipelineStages,
  type PipelineProject, type PipelineQuote, type PipelineRow, type PipelineSource, type PipelineStage, type ProductionOrder
} from "./home-pipeline-data";
import { missingDueLabel, orderTableRow } from "./sales-home-presentation";
import "./home-pipeline.css";
import { buildOrderFlowCards, filterOrdersByDue, HomeOrderFlow, PlannedDue, PlannedDeliveryFilter, type PlannedDeliveryRange } from "./home-order-flow";
import type { WorkbenchOrder } from "./home-order-data";

interface PipelineInput {
  projects: PipelineProject[];
  quotes: PipelineQuote[];
  orders: readonly ProductionOrder[] | null;
  salesOrders?: readonly WorkbenchOrder[] | null;
  orderId: string | null;
}

interface PipelineLinks {
  originalHref: (source: PipelineSource, id: string) => string;
  formatAmount: (amount: number | null) => string;
  closeOrder: () => void;
  orderHref?: (id: string) => string;
  technical?: boolean;
}

type OrderRow = ReturnType<typeof buildOrderFlowCards>[number] & {
  step: string;
  progress: number | null;
};

type OriginalLinkProps = Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "aria-haspopup" | "onClick">;

const productionViews = [{ value: "table", label: "表格" }, { value: "board", label: "看板" }];
const emptyProductionOrders: readonly ProductionOrder[] = [];

function CustomerProject({ customer, subject }: { customer?: string; subject: string }) {
  const projectLabel = subject?.trim();
  const customerLabel = customer?.trim();
  const showCustomer = customerLabel && customerLabel !== projectLabel;
  const description = [showCustomer && customerLabel, projectLabel].filter(Boolean).join(" · ");
  return <span className="pipeline-project" title={description}>
    {showCustomer && <><span className="pipeline-customer">{customerLabel}</span>{projectLabel && " · "}</>}
    {projectLabel}
  </span>;
}

function OrderProgress({
  order, label = `已完成 ${order.completed}/${order.steps.length} 道`
}: { order: ProductionOrder; label?: string }) {
  return <Progress className="pipeline-progress" label={label} value={order.completed} max={order.steps.length} showValue />;
}

function ProductionStepWindow({ order }: { order: ProductionOrder }) {
  const previous = order.steps[order.completed - 1];
  const next = order.steps[order.completed + 1];
  return <ol className="pipeline-neighbor-steps" aria-label="相邻工序" role="list">
    {previous && <li><span className="sr-only">上一道 </span>{previous}</li>}
    <li aria-current="step">
      {previous && <ChevronRight size={13} aria-hidden="true" />}
      <Badge className="pipeline-step" size="sm" tone="info">{currentProductionStep(order)}</Badge>
    </li>
    {next && <li>
      <ChevronRight size={13} aria-hidden="true" />
      <span className="sr-only">下一道 </span>{next}
    </li>}
  </ol>;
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

function HomePipeline({ projects, quotes, orders: production, salesOrders, orderId, originalHref, orderHref, formatAmount, closeOrder,
  technical = false }: PipelineInput & PipelineLinks) {
  const orders = production ?? emptyProductionOrders;
  const order = orders.find(item => item.id === orderId);
  const [requestedView, setView] = useState("production");
  const [productionView, setProductionView] = useState("board");
  const [dueRange, setDueRange] = useState<PlannedDeliveryRange>();
  const [stage, setStage] = useState<PipelineStage | null>(null);
  const stageCards = useRef<HTMLDivElement>(null);
  const orderLink = useRef<HTMLAnchorElement | null>(null);
  const scrollBoundary = useRef<HTMLSpanElement>(null);

  const { rows, counts, total, openOrders } = useMemo(() => collectPipeline(projects, quotes, orders), [projects, quotes, orders]);
  const flowCards = useMemo(() => buildOrderFlowCards(salesOrders ?? [], orders), [salesOrders, orders]);
  const hasOrderFlow = flowCards.length > 0;
  const showProduction = technical || hasOrderFlow || openOrders.length > 0;
  const showOpportunity = !technical && rows.length > 0;
  const hasViews = showProduction || showOpportunity;
  const useTabs = technical || (showProduction && showOpportunity);
  const view = showOpportunity && (!showProduction || requestedView === "pipeline") ? "pipeline" : "production";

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
  }, [hasViews]);

  const activeStage = pipelineStages.find(item => item.value === stage);
  const visible = stage ? rows.filter(row => row.stage === stage) : rows;
  // Share the same deduplicated orders and date range between both views.
  const filteredOrders = filterOrdersByDue(flowCards, dueRange);
  const orderRows: OrderRow[] = filteredOrders.map(orderTableRow);

  function originalLinkProps(id: string, source: PipelineSource): OriginalLinkProps {
    const opensOrder = source === "production";
    return {
      href: originalHref(source, id),
      "aria-haspopup": opensOrder ? "dialog" : undefined,
      onClick: opensOrder ? event => { orderLink.current = event.currentTarget; } : undefined
    };
  }

  function originalLink(id: string, source: PipelineSource) {
    return <a className="pipeline-source" {...originalLinkProps(id, source)}>
      {id}<ExternalLink size={12} aria-hidden="true" />
    </a>;
  }

  const pipelineColumns: DataColumn<PipelineRow>[] = [
    { key: "id", label: "单号 / 项目", width: "33%", render: (_, row) =>
      <div className="pipeline-order-identity">
        {originalLink(row.id, row.source)}
        <CustomerProject {...row} />
      </div> },
    { key: "status", label: "当前阶段", width: "22%", sortable: false, render: (_, row) => {
      const group = stage === null ? pipelineStages.find(item => item.value === row.stage)?.label : undefined;
      return <div className="pipeline-row-stage">
        <Badge className={row.source === "production" ? "pipeline-step" : "pipeline-state-badge"} size="sm" tone={row.tone}>{row.status}</Badge>
        {group && group !== row.status && <span className="pipeline-stage-context">{group}</span>}
      </div>;
    } },
    { key: "process", label: "核心工艺", width: "25%", sortable: false, render: (_, row) =>
      <span className="pipeline-process" title={row.process === "—" ? undefined : row.process}>{row.process}</span> },
    { key: "amount", label: "预估金额", width: "20%", numeric: true, render: (_, row) =>
      <span className="pipeline-money" data-missing={row.amount === null || undefined}>{formatAmount(row.amount)}</span> }
  ];
  const orderColumns: DataColumn<OrderRow>[] = [
    { key: "id", label: "订单 / 项目", width: "26%", render: (_, row) =>
      <div className="pipeline-order-identity">
        {row.kind === "production" ? originalLink(row.id, "production") :
          <a className="pipeline-source" href={orderHref?.(row.id) ?? originalHref("project", row.id)}>
            {row.id}<ExternalLink size={12} aria-hidden="true" />
          </a>}
        <CustomerProject {...row} />
        {row.kind === "sales" && row.production && originalLink(row.production.id, "production")}
      </div> },
    { key: "step", label: "阶段 / 工序", width: "29%", sortable: false, render: (_, row) =>
        row.production ? <ProductionStepWindow order={row.production} /> :
          <Badge className="pipeline-step" size="sm" tone="info">{row.step}</Badge> },
    { key: "due", label: "计划交期", width: "13%", render: (_, row) =>
      row.due ? <PlannedDue due={row.due} /> :
          <span className="sales-missing-value">未填写</span> },
    { key: "amount", label: "订单金额", width: "14%", numeric: true, render: (_, row) =>
      <span className="pipeline-money">{formatAmount(row.amount)}</span> },
    { key: "progress", label: "完成进度", width: "18%", render: (_, row) =>
      row.production?.steps.length ? <OrderProgress order={row.production} /> :
          <span className="sales-missing-value">暂无工序</span> }
  ];

  function clearStage() {
    stageCards.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    setStage(null);
  }

  const compact = !technical && (view === "pipeline" ? visible.length === 0 :
    productionView === "table" && orderRows.length === 0);
  const opportunityContent = <>
    <RadioCards className="pipeline-stages" aria-label="筛选商机阶段" ref={stageCards}
      style={{ "--min-column": "max(136px, calc((100% - 40px) / 5))" } as CSSProperties}
      options={pipelineStages.map(item => ({
        value: item.value,
        label: <span className="pipeline-stage-label"><span>{item.label}</span><strong className="tabular">{counts[item.value]}</strong></span>
      }))}
      value={stage} onValueChange={value => setStage(value as PipelineStage)} />
    <div className="pipeline-results">
      <span role="status">
        <span className="sr-only">{activeStage?.label ?? "全部单据"} </span>
        <span className="tabular">{visible.length}</span> 条
      </span>
      {stage && <Button variant="secondary" size="sm" onClick={clearStage}>
        <X size={13} aria-hidden="true" />清除筛选
      </Button>}
    </div>
    {visible.length > 0 && <div className="pipeline-table">
      <SortableDataTable rows={visible} rowKey="id" columns={pipelineColumns} caption="商机明细" />
    </div>}
  </>;
  const activeOrderContent = productionView === "board"
    ? <HomeOrderFlow sales={salesOrders ?? null} production={production} flowCards={flowCards}
        dueRange={dueRange} onDueChange={setDueRange} compact={!technical}
        orderHref={orderHref ?? (id => originalHref("project", id))}
        productionLink={id => originalLinkProps(id, "production")} formatAmount={formatAmount} technical={technical} />
    : orderRows.length > 0 ? <div className="pipeline-table">
        <SortableDataTable rows={orderRows} rowKey={row => row.kind + ":" + row.id} columns={orderColumns} caption="流转中订单明细" />
      </div> : <p className="sales-home-status" role="status">
        {dueRange ? "所选交期内暂无流转订单" : "暂无流转订单"}
      </p>;

  return <>
    {hasViews && <section className="home-pipeline arc-workbench-theme" data-view={view} data-filter-empty={compact || undefined}
      aria-label={technical ? "技术订单流转" : "订单流转与商机管线"}>
      <span ref={scrollBoundary} className="pipeline-scroll-boundary" aria-hidden="true" />
      <Tabs className="pipeline-tabs" value={view} onValueChange={setView}>
        <header className="pipeline-heading">
          {useTabs ? <TabsList variant="workbench" aria-label="管线视图">
            <TabsTrigger value="production">
              <span className="pipeline-tab-caption">{technical ? "技术订单流转" : "订单流转"}</span>
            </TabsTrigger>
            {showOpportunity && <TabsTrigger value="pipeline">商机管线</TabsTrigger>}
          </TabsList> : <h2>{view === "pipeline" ? "商机管线" : "订单流转"}</h2>}
          {view === "pipeline" && rows.some(row => row.amount !== null) && <p className="pipeline-summary">
            <span>总管线额</span><strong>{formatAmount(total)}</strong>
          </p>}
          {!technical && view === "production" && <div className="pipeline-production-tools">
            {productionView === "table" && <>
              <PlannedDeliveryFilter range={dueRange} onChange={setDueRange} />
              <span className="sales-home-result-count tabular">{orderRows.length} 条
                {dueRange && <span className="sales-omitted-orders">{missingDueLabel(flowCards)}</span>}
              </span>
            </>}
            <SegmentedControl variant="workbench" label="在制订单视图"
              options={productionViews} value={productionView} onValueChange={setProductionView} />
          </div>}
        </header>
        {showOpportunity && (useTabs ? <TabsContent value="pipeline" className="pipeline-content pipeline-content-opportunity">
          {opportunityContent}
        </TabsContent> : <div className="pipeline-content pipeline-content-opportunity">{opportunityContent}</div>)}
        {showProduction && (useTabs ? <TabsContent value="production" className="pipeline-content pipeline-content-production" data-order-view={productionView}>
          {activeOrderContent}
        </TabsContent> : <div className="pipeline-content pipeline-content-production" data-order-view={productionView}>{activeOrderContent}</div>)}
      </Tabs>
    </section>}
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
