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
import "./home-pipeline.css";
import { filterOrdersByDue, HomeOrderFlow, PlannedDeliveryFilter, type PlannedDeliveryRange } from "./home-order-flow";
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

interface OrderRow extends ProductionOrder, Record<string, unknown> {
  step: string;
  progress: number;
}

type OriginalLinkProps = Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "aria-haspopup" | "onClick">;

const productionViews = [{ value: "table", label: "表格" }, { value: "board", label: "看板" }];
const emptyProductionOrders: readonly ProductionOrder[] = [];

function CustomerProject({ customer, subject }: { customer?: string; subject: string }) {
  return <span className="pipeline-project" title={customer ? `${customer} · ${subject}` : subject}>
    {customer && <><span className="pipeline-customer">{customer}</span>{" · "}</>}
    {subject}
  </span>;
}

function OrderProgress({
  order, label = `已完成 ${order.completed}/${order.steps.length} 道`
}: { order: ProductionOrder; label?: string }) {
  return <Progress className="pipeline-progress" label={label} value={order.completed} max={order.steps.length} showValue />;
}

function ProductionStepWindow({ order }: { order: OrderRow }) {
  const previous = order.steps[order.completed - 1];
  const next = order.steps[order.completed + 1];
  return <ol className="pipeline-neighbor-steps" aria-label="相邻工序" role="list">
    {previous && <li><span className="sr-only">上一道 </span>{previous}</li>}
    <li aria-current="step">
      {previous && <ChevronRight size={13} aria-hidden="true" />}
      <Badge className="pipeline-step" size="sm" tone="info">{order.step}</Badge>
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
  const [view, setView] = useState("production");
  const [productionView, setProductionView] = useState("board");
  const [dueRange, setDueRange] = useState<PlannedDeliveryRange>();
  const [stage, setStage] = useState<PipelineStage | null>(null);
  const stageCards = useRef<HTMLDivElement>(null);
  const orderLink = useRef<HTMLAnchorElement | null>(null);
  const scrollBoundary = useRef<HTMLSpanElement>(null);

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

  const { rows, counts, total, openOrders } = useMemo(() => collectPipeline(projects, quotes, orders), [projects, quotes, orders]);
  const activeStage = pipelineStages.find(item => item.value === stage);
  const visible = stage ? rows.filter(row => row.stage === stage) : rows;
  const filteredOrders = filterOrdersByDue(openOrders, dueRange);
  const orderRows: OrderRow[] = filteredOrders.map(item => ({
    ...item, step: currentProductionStep(item), progress: item.completed / item.steps.length
  }));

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
    { key: "id", label: "生产单 / 项目", width: "26%", render: (_, row) =>
      <div className="pipeline-order-identity">
        {originalLink(row.id, "production")}
        <CustomerProject {...row} />
      </div> },
    { key: "step", label: "工序", width: "29%", sortable: false, render: (_, row) => <ProductionStepWindow order={row} /> },
    { key: "due", label: "计划交期", width: "13%", render: (_, row) =>
      <time dateTime={row.due} className="pipeline-due tabular">{row.due}</time> },
    { key: "amount", label: "订单金额", width: "14%", numeric: true, render: (_, row) =>
      <span className="pipeline-money">{formatAmount(row.amount)}</span> },
    { key: "progress", label: "完成进度", width: "18%", render: (_, row) =>
      <OrderProgress order={row} /> }
  ];

  function clearStage() {
    stageCards.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    setStage(null);
  }

  return <section className="home-pipeline arc-workbench-theme" aria-label={technical ? "技术订单流转" : "订单流转与商机管线"}>
    <span ref={scrollBoundary} className="pipeline-scroll-boundary" aria-hidden="true" />
    <Tabs className="pipeline-tabs" value={view} onValueChange={setView}>
      <header className="pipeline-heading">
        <TabsList variant="workbench" aria-label="管线视图">
          <TabsTrigger value="production">
            <span className="pipeline-tab-caption">{technical ? "技术订单流转" : "订单流转"}</span>
          </TabsTrigger>
          {!technical && <TabsTrigger value="pipeline">商机管线</TabsTrigger>}
        </TabsList>
        {view === "pipeline" && <p className="pipeline-summary">
          <span>总管线额</span><strong>{formatAmount(total)}</strong>
        </p>}
        {!technical && view === "production" && <div className="pipeline-production-tools">
          {productionView === "table" && <PlannedDeliveryFilter range={dueRange} onChange={setDueRange} />}
          <SegmentedControl variant="workbench" label="在制订单视图"
            options={productionViews} value={productionView} onValueChange={setProductionView} />
        </div>}
      </header>
      <TabsContent value="pipeline" className="pipeline-content pipeline-content-opportunity">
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
        <div className="pipeline-table">
          <SortableDataTable rows={visible} rowKey="id" columns={pipelineColumns}
            caption="商机明细" emptyMessage={activeStage ? "此阶段暂无单据" : "暂无商机记录"} />
        </div>
      </TabsContent>
      <TabsContent value="production" className="pipeline-content pipeline-content-production" data-order-view={productionView}>
        {productionView === "board"
          ? <HomeOrderFlow sales={salesOrders ?? null} production={production} dueRange={dueRange} onDueChange={setDueRange}
            orderHref={orderHref ?? (id => originalHref("project", id))}
            productionLink={id => originalLinkProps(id, "production")} formatAmount={formatAmount} technical={technical} />
          : <div className="pipeline-table">
            <SortableDataTable rows={orderRows} rowKey="id" columns={orderColumns}
              caption="在制订单明细" emptyMessage={production ? dueRange ? "这段交期内暂无在制订单" : "暂无在制订单" : "生产记录待接入"} />
          </div>}
      </TabsContent>
    </Tabs>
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
  </section>;
}

export function mountHomePipeline(host: HTMLElement, links: PipelineLinks) {
  const root = createRoot(host);
  return (input: PipelineInput) => root.render(<HomePipeline {...input} {...links} />);
}
