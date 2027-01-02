import { ChevronDown, ArrowRight } from "lucide-react";
import type { WorkbenchTask } from "./home-workbench";
import type { RelatedQuote } from "./selection-api";
import { batchLink } from "./quote-batch";

// A project is a view of permitted batches. It is never a quotation, review or bulk-action target.
export function projectKey(task: WorkbenchTask) {
  if (task.category !== "报价" || !task.quoteFamily?.id || !task.requestId || task.quoteEngineeringChange ||
      !task.relatedQuotes?.some(row => row.id === task.requestId)) return;
  return task.quoteFamily.id;
}

export function projectCount(rows: WorkbenchTask[]) {
  return new Set(rows.map(task => projectKey(task) ?? "task:" + task.id)).size;
}

function batchState(row: RelatedQuote) {
  switch (row.state) {
    case "待报价": case "待选型": return "待报";
    case "已批准": return "待发出";
    case "已发出": return "已报价";
    case "客户已确认": return "待签约";
    case "已转订单": return "已成交";
    default: return row.state;
  }
}

export function projectTotals(batches: RelatedQuote[]) {
  const totals = new Map<string, number>();
  const add = (name: string, count = 0) => {
    if (count > 0) totals.set(name, (totals.get(name) ?? 0) + count);
  };
  let total = 0;
  for (const row of batches) {
    total += row.count;
    add(batchState(row), row.count - (row.deferred ?? 0) - (row.cancelled ?? 0));
    add("暂缓", row.deferred);
    add("已取消", row.cancelled);
  }
  return { total, totals };
}

const price = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });

export function BatchSize({ task, grouped }: { task: WorkbenchTask; grouped: boolean }) {
  const batch = task.relatedQuotes?.find(row => row.id === task.requestId);
  if (!batch) return null;
  const amount = batch.amountCents;
  return <span className="desk-batch-size">
    {!grouped && task.quoteFamily && <span title="原询价">{task.quoteFamily.code}</span>}
    <span>{batch.count} 项</span>
    {amount != null && (!batch.version || !task.version || batch.version === task.version) &&
      <b title="本批含运费">{price.format(amount / 100)}</b>}</span>;
}

type Group = { key: string; header?: React.ReactNode; rows: WorkbenchTask[] };
type Continue = (task: WorkbenchTask) => string | undefined;

function ProjectHeader({ tasks, expanded, toggle, resume, showHistory }: {
  tasks: WorkbenchTask[]; expanded: boolean; toggle: () => void; resume: Continue; showHistory: boolean;
}) {
  const first = tasks[0]!;
  const batches = first.relatedQuotes!;
  const { total, totals } = projectTotals(batches);
  const pending = tasks.find(task => resume(task) && batches.some(row =>
    row.id === task.requestId && batchState(row) === "待报"));
  const previous = expanded && showHistory
    ? batches.filter(row => !tasks.some(task => task.requestId === row.id)) : [];
  return <div className="desk-project">
    <div className="desk-project-bar">
      <button type="button" aria-expanded={expanded} onClick={toggle} className="desk-project-toggle">
        <ChevronDown size={16} aria-hidden="true"/>
        <strong>{first.quoteFamily!.code}</strong>
        <span className="desk-project-customer" title={first.customer}>{first.customer}</span>
        <span className="desk-project-stats">
          <span>共 <b>{total}</b> 项</span>
          {Array.from(totals, ([name, count]) => <span data-state={name} key={name}>{name} <b>{count}</b></span>)}
        </span>
      </button>
      {pending && <a className="desk-project-resume" data-task-id={pending.id} href={resume(pending)}>
        继续报价<ArrowRight size={15} aria-hidden="true"/></a>}
    </div>
    {previous.map(row => <a key={row.id} className="desk-project-history" href={batchLink(row)}>
      <b>第 {row.number} 批</b><span>{row.code} {row.version}</span><span>{row.count} 项</span>
      <span>{row.state}</span>{row.amountCents != null && <b>{price.format(row.amountCents / 100)}</b>}<span>查看报价</span>
    </a>)}
  </div>;
}

export function groupProjects(sorted: WorkbenchTask[], open: Set<string>, toggle: (key: string) => void,
    resume: Continue, showHistory: boolean): Group[] {
  const groups = new Map<string, Group>();
  for (const row of sorted) {
    const key = projectKey(row) ?? "task:" + row.id;
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  return Array.from(groups.values(), group => {
    const { key, rows } = group;
    if (!projectKey(rows[0]!)) return group;
    const expanded = open.has(key);
    rows.sort((a, b) => a.quoteFamily!.number - b.quoteFamily!.number);
    return { key, header: <ProjectHeader tasks={rows} expanded={expanded} toggle={() => toggle(key)}
      resume={resume} showHistory={showHistory}/>, rows: expanded ? rows : [] };
  });
}
