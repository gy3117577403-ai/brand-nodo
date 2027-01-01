import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Drawer from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { AlertCircle, ArrowRight, BellRing, Check, ChevronLeft, ChevronRight,
  Clock3, Copy, Plus, RefreshCw, SlidersHorizontal, UserRound, X } from "lucide-react";
import { SearchField } from "./arc/search-field/search-field";
import { Select } from "./arc/select/select";
import { contractCode } from "./contract-code";
import { copyCodes } from "./home-quote-batch";
import { parseTodoInstant } from "./sales-home-presentation";
import type { SortState } from "./arc/sortable-data-table/sortable-data-table";
import type { WorkbenchTask as Task } from "./home-workbench";

export type SalesDesk = {
  createHref?: string;
  loading: boolean;
  failed: boolean;
  retry: () => Promise<boolean | undefined>;
};
export type DeskLine = { name: string; drawings: string[]; state: string; confirmed: boolean };
export const recent: SortState = { key: "updatedAt", direction: "desc" };
const presets: { label: string; sort: SortState }[] = [
  { label: "最近更新", sort: recent },
  { label: "优先处理", sort: { key: "deskRank", direction: "asc" } },
  { label: "等待最久", sort: { key: "waitingSince", direction: "desc" } }
];
type Preferences = { compact: boolean; width: number; mine: boolean; warnings: boolean; sort: SortState };
const defaults: Preferences = { compact: false, width: 412, mine: false, warnings: false, sort: recent };
const clampWidth = (value: number) => Math.min(440, Math.max(380, value));
export function useDeskPreferences(owner: string, enabled: boolean) {
  const key = "nodo:sales-desk:v1:" + owner;
  const [state, setState] = useState<Preferences>(() => {
    if (!enabled) return defaults;
    try {
      const input = JSON.parse(localStorage.getItem(key) || "null");
      if (!input) return defaults;
      return { compact: input.compact === true, mine: input.mine === true, warnings: input.warnings === true,
        width: Number.isFinite(input.width) ? clampWidth(input.width) : defaults.width,
        sort: typeof input.sort?.key === "string" && /^(asc|desc)$/.test(input.sort.direction) ?
          { key: input.sort.key === "deskWait" ? "waitingSince" : input.sort.key, direction: input.sort.direction } : recent };
    } catch { return defaults; }
  });
  useEffect(() => {
    if (enabled) try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* tab only */ }
  }, [enabled, key, state]);
  return { state, update: (changes: Partial<Preferences>) => setState(old => ({ ...old, ...changes })),
    reset: () => setState(defaults) };
}

// Ordered by handling urgency only when the user requests it. Ties preserve the latest activity.
export function deskRank(task: Task, owner: string) {
  const priority = task.activity === "revision" ? 0 : task.alert?.bucket === "overdue" ? 1 :
    task.alert?.bucket === "near" ? 2 : task.assignee === owner && !task.previewOnly ? 3 : 4;
  return priority * 1e14 - (task.updatedAt || 0);
}
export function stageForDesk(task: Task) {
  if (!task.salesRecord || task.approvalStep || task.quoteEngineeringChange) return;
  if (task.activity === "selection" || task.activity === "costing") {
    if (task.emptyQuote) return "待添加产品";
    if (task.label === "待选型" || task.label === "待选型配置") {
      return task.deskLines?.some(line => line.confirmed) && task.deskLines.some(line => !line.confirmed)
        ? "选型中" : "待选型";
    }
    return task.label;
  }
}
export function deskAction(task: Task) {
  switch (stageForDesk(task)) {
    case "待添加产品": return "添加产品";
    case "待选型": case "待选型配置": return "开始选型";
    case "选型中": return "继续选型";
    case "待补件": return "补充资料";
    case "待核算": return "查看进度";
    case "待调价": return "调整价格";
    case "待核对报价单": return "核对报价";
    default: return task.activity === "revision" ? "修改报价" : "查看详情";
  }
}
export function stageTone(task: Task, status: string) {
  if (task.activity === "revision" || /退回|驳回/.test(status)) return "red";
  if (/输单|搁置|暂停/.test(status)) return "muted";
  if (/审核|审批|评审/.test(status)) return "violet";
  if (/协同|核算|等待|出图/.test(status)) return "blue";
  if (/完成|赢单|已签|已转|已发/.test(status)) return "green";
  if (/待添加|待选型/.test(status)) return "muted";
  if (/选型中|进行中|办理中/.test(status)) return "active";
  return task.tone || "amber";
}

const normalise = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
export function matchesDesk(task: Task, owner: string, state: Preferences, query: string) {
  if (state.mine && task.assignee !== owner) return false;
  if (state.warnings && !task.alert?.bucket) return false;
  if (!query.trim()) return true;
  const related = task.relatedFields;
  const data = [task.docCode || task.id, contractCode(task.docCode || task.id), task.version, task.customer,
    task.project, task.deskSubject, task.lineName, task.drawingName, ...(task.productNames || []), related?.quoteNumber,
    related?.contractNumber, related?.customerContractNumber, related?.orderNumber,
    ...(task.deskLines?.flatMap(item => [item.name, ...item.drawings]) || [])];
  const text = data.filter(Boolean).map(value => normalise(String(value))).join("\n");
  return query.trim().split(/\s+/).every(token => text.includes(normalise(token)));
}

const officeTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
function stamp(value?: string | number) {
  const time = parseTodoInstant(value);
  return Number.isFinite(time) ? officeTime.format(time) : "";
}
// Same clock as the waiting column. No per-row timers or formatter construction.
export const officeDay = (time: number) => Math.floor((time + 8 * 3600_000) / 86400_000);
export const DeskUpdated = memo(function DeskUpdated({ updated, created, today }: {
  updated?: string | number; created?: string; today: number;
}) {
  const time = parseTodoInstant(updated);
  if (!Number.isFinite(time) || time <= 0) return null;
  const full = stamp(time);
  const days = today - officeDay(time);
  const display = days === 0 ? full.slice(-5) : days === 1 ? "昨天 " + full.slice(-5)
    : full.slice(0, 4) === stamp(today * 86400_000).slice(0, 4) ? full.slice(5) : full;
  const start = stamp(created);
  const title = (start ? "创建 " + start + " · " : "") + "更新 " + full;
  return <time className="desk-updated" title={title} aria-label={title} dateTime={new Date(time).toISOString()}>{display}</time>;
});

export function SelectionProgress({ items }: { items?: DeskLine[] }) {
  if (!items?.length) return null;
  const done = items.reduce((count, item) => count + Number(item.confirmed), 0);
  if (!done || done === items.length) return null;
  return <span className="desk-progress" title={"已选型 " + done + " / " + items.length + " 项"}>
    <span>{done}/{items.length}</span>
    <progress max={items.length} value={done} aria-label="已选型产品项数" />
  </span>;
}

function deskProducts(task: Task): DeskLine[] {
  if (task.emptyQuote) return [];
  if (task.deskLines) return task.deskLines;
  return (task.productNames?.length ? task.productNames : task.lineName ? [task.lineName] : [])
    .map(name => ({ name, drawings: [], state: "", confirmed: false }));
}

export function CopyValue({ text, label, children }: { text: string; label: string; children?: ReactNode }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return <span className="desk-copy">
    <span title={text}>{children || text}</span>
    {!!text && text !== "—" && <button type="button" data-copied={feedback || undefined} title={feedback || "复制" + label}
      aria-label={feedback || "复制" + label + " " + text}
      onClick={async () => setFeedback(await copyCodes(text) ? "已复制" : "复制失败，请手动选择")}>
      {feedback === "已复制" ? <Check size={14} /> : feedback ? <AlertCircle size={14} /> : <Copy size={13} />}
      <span role="status" className="sr-only">{feedback}</span>
    </button>}
  </span>;
}

export function BusinessSummary({ task, preview, expanded }: { task: Task; preview: () => void; expanded: boolean }) {
  const items = deskProducts(task);
  const first = task.emptyQuote ? "" : items[0]?.name || items[0]?.drawings[0] || task.drawingName?.trim();
  const title = typeof task.project === "string" ? task.project.trim() : "";
  const project = title === task.customer?.trim() ? "" : title;
  const name = project || first || (task.emptyQuote ? "" : task.relatedFields?.orderNumber || task.relatedFields?.contractNumber);
  const detail = project && first && first !== project ? first : "";
  return <div className="desk-main">
    {name ? <CopyValue text={String(name)} label={project ? "项目" : "产品"} /> : <span className="desk-muted">—</span>}
    {items.length > 1 && <Tooltip.Root delayDuration={250}>
      <Tooltip.Trigger type="button" aria-label={"预览全部 " + items.length + " 项产品"}
        aria-haspopup="dialog" aria-expanded={expanded} onClick={preview}>
        共 {items.length} 项
      </Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content side="bottom" align="end" collisionPadding={10} sideOffset={6} className="desk-products-tip">
        {items.slice(0, 8).map((item, index) => <span key={index}>{item.name || item.drawings[0] || "—"}<small>{item.state}</small></span>)}
        {items.length > 8 && <small>另有 {items.length - 8} 项，点击查看全部</small>}
      </Tooltip.Content></Tooltip.Portal>
    </Tooltip.Root>}
    {detail && <div className="desk-sub"><CopyValue text={detail} label="产品" /></div>}
  </div>;
}

export function WaitLabel({ task, label, title, stage, owner }: {
  task: Task; label: string; title: string; stage: string; owner: string;
}) {
  const level = task.alert?.bucket;
  const cue = level === "overdue" ? "已逾期" : level === "near" ? "临期提醒" : "";
  const reason = [stage, title, cue, task.alert?.label, task.deadlineAt && "截止 " + stamp(task.deadlineAt)].filter(Boolean).join(" · ");
  return <span className="home-todo-wait tabular" data-alert={level || undefined}
    data-other={task.assignee !== owner || undefined} title={reason} aria-label={reason}>
    {level === "overdue" ? <AlertCircle size={14} /> : level === "near" ? <Clock3 size={13} /> : null}
    <span className="sr-only">{cue}</span>{label}
  </span>;
}

export function DeskSearch({ desk, value, onChange }: {
  desk?: SalesDesk; value: string; onChange: (value: string) => void;
}) {
  return <div className="desk-primary">
    <SearchField label="搜索业务" clearLabel="清空搜索" autoComplete="off" placeholder="单号、客户、产品或图号"
      title="搜索单号、客户、产品、图号、项目、合同或订单" value={value} onValueChange={onChange} />
    {desk?.createHref && <a className="desk-create" href={desk.createHref}><Plus size={16} />新建报价</a>}
  </div>;
}

export function DeskFilters({ state, update, count, active, warnings, clear, fields }: {
  state: Preferences; update: (changes: Partial<Preferences>) => void; count: number; active: number; warnings: number;
  clear: () => void; fields: { name: string; options: string[]; value: string; change: (value: string) => void }[];
}) {
  const selected = presets.find(({ sort }) => sort.key === state.sort.key && sort.direction === state.sort.direction);
  return <>
    <button className="desk-tool" type="button" aria-pressed={state.mine}
      onClick={() => update({ mine: !state.mine })}><UserRound size={15} />仅看我的</button>
    <button className="desk-tool" type="button" aria-pressed={state.warnings} title="只看临期和逾期"
      onClick={() => update({ warnings: !state.warnings })}><BellRing size={15} />预警
      {warnings > 0 && <b data-urgent>{warnings}</b>}
    </button>
    <div className="desk-sort">
      <Select label="业务排序" hideLabel align="end" className="desk-tool" popupClassName="desk-options"
        value={selected?.sort.key ?? ""} placeholder={state.sort.key === "waitingSince" ? "等待最短" : "按列排序"}
        options={presets.map(({ label, sort }) => ({ label, value: sort.key }))}
        onValueChange={value => {
          const preset = presets.find(item => item.sort.key === value);
          if (preset) update({ sort: preset.sort });
        }} />
    </div>
    <Popover.Root>
      <Popover.Trigger className="desk-tool" aria-label={active ? "业务筛选，已选 " + active + " 项" : "业务筛选"} data-filtered={active > 0 || undefined}>
        <SlidersHorizontal size={15} />筛选{active > 0 && <b>{active}</b>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={10} aria-label="组合筛选" className="arc-workbench-theme desk-filter-panel">
          <header>业务筛选<Popover.Close aria-label="关闭筛选"><X size={16} /></Popover.Close></header>
          {fields.map(field => <DeskChoice key={field.name} {...field} />)}
          <footer><button type="button" disabled={!active} onClick={clear}>清除筛选</button><Popover.Close>查看 {count} 项</Popover.Close></footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </>;
}

// Mount option lists only inside the open popover. The empty value is reserved by Arc.
function DeskChoice({ name, value, change, options }: {
  name: string; value: string; change: (next: string) => void; options: string[];
}) {
  return <Select label={name} className="desk-choice" popupClassName="desk-options"
    value={value ? "item:" + value : "all"} onValueChange={next => change(next === "all" ? "" : next.slice(5))}
    options={[{ value: "all", label: "全部" }, ...options.map(option => ({ value: "item:" + option, label: option }))]} />;
}

export function DeskFeedback({ desk, hasRows, filtered, clear }: {
  desk: SalesDesk; hasRows: boolean; filtered: boolean; clear: () => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [failure, setFailure] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    setFailure(false);
    if (!desk.loading) return;
    const timer = window.setTimeout(() => setFailure(true), 12000);
    return () => window.clearTimeout(timer);
  }, [desk.loading, desk.failed]);
  useEffect(() => () => { ++request.current; }, []);
  async function retry() {
    if (retrying) return;
    const id = ++request.current;
    setRetrying(true);
    setFailure(false);
    const timeout = window.setTimeout(() => {
      if (id !== request.current) return;
      ++request.current;
      setRetrying(false);
      setFailure(true);
    }, 12000);
    try {
      const ok = await desk.retry();
      if (id === request.current) setFailure(ok === false);
    } catch {
      if (id === request.current) setFailure(true);
    } finally {
      window.clearTimeout(timeout);
      if (id === request.current) setRetrying(false);
    }
  }
  const failed = failure || desk.failed;
  if (retrying || (desk.loading && !failed)) {
    return hasRows ? <div className="desk-message" role="status">正在更新业务…</div> :
      <div className="desk-skeleton" role="status"><span className="sr-only">正在读取业务</span>
        <i /><i /><i /><i /></div>;
  }
  if (!failed && !filtered) return null;
  return <div className="desk-message" role="status">
    {failed && <><AlertCircle size={14} />{hasRows ? "部分数据未更新" : "业务读取未完成"}
      <button type="button" onClick={retry}><RefreshCw size={13} />重新读取</button></>}
    {filtered && <button type="button" onClick={clear}>清除筛选</button>}
  </div>;
}

export function SalesPreview({ task, index, total, move, stage, action, handle, close, width, saveWidth }: {
  task: Task; index: number; total: number; move: (step: number) => void; stage: string;
  action: string; handle: () => void; close: () => void; width: number; saveWidth: (width: number) => void;
}) {
  const items = deskProducts(task);
  const number = contractCode(task.docCode ?? task.id);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; width: number } | null>(null);
  const dates = [
    { key: "创建报价", time: task.deskCreated },
    { key: "产生待办", time: task.waitingSince },
    { key: "最近更新", time: task.updated },
    { key: "处理完成", time: task.handledAt }
  ].filter(event => stamp(event.time)).filter((event, i, all) =>
    all.findIndex(other => stamp(other.time) === stamp(event.time)) === i)
    .sort((a, b) => parseTodoInstant(b.time) - parseTodoInstant(a.time));
  useLayoutEffect(() => {
    setOpen(true);
    if (content.current) content.current.scrollTop = 0;
  }, [task.id]);
  // Keep the current row mounted while Radix finishes its exit animation.
  return <Drawer.Root modal={false} open={open} onOpenChange={setOpen}>
    <Drawer.Portal>
      <Drawer.Content ref={root} aria-describedby={undefined} aria-label="业务预览" className="desk-drawer"
        style={{ width }} onCloseAutoFocus={event => {
          event.preventDefault();
          if (!open) close();
        }}
        onInteractOutside={event => {
          if (event.target instanceof Element && event.target.closest("[data-sales-desk] tbody tr")) event.preventDefault();
        }}>
        <div className="desk-grip" role="separator" tabIndex={0} aria-label="调整预览宽度" aria-orientation="vertical"
          aria-valuemin={380} aria-valuemax={440} aria-valuenow={width}
          onKeyDown={event => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            saveWidth(clampWidth(width + (event.key === "ArrowLeft" ? 10 : -10)));
          }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { start: event.clientX, width };
          }}
          onPointerMove={event => {
            if (drag.current && root.current) root.current.style.width =
              clampWidth(drag.current.width + drag.current.start - event.clientX) + "px";
          }}
          onLostPointerCapture={() => {
            if (drag.current && root.current) saveWidth(clampWidth(parseFloat(root.current.style.width)));
            drag.current = null;
          }} />
        <header>
          <Drawer.Title><CopyValue label="单号" text={number} />{task.version && <small>{task.version}</small>}</Drawer.Title>
          <nav aria-label="预览切换">
            <button aria-label="上一单" disabled={index <= 0} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
            <span>{index + 1} / {total}</span>
            <button aria-label="下一单" disabled={index >= total - 1} onClick={() => move(1)}><ChevronRight size={16} /></button>
            <Drawer.Close aria-label="关闭预览"><X size={17} /></Drawer.Close>
          </nav>
        </header>
        <div key={task.id} ref={content} className="desk-content">
          <div className="desk-customer">{task.customer && <CopyValue label="客户" text={task.customer} />}</div>
          {task.project && task.project !== task.customer && task.project !== items[0]?.name && <p>{task.project}</p>}
          <section><h3>业务进度 <b>{stage}</b></h3>
            {task.flow && <ol className="desk-steps">{task.flow.steps.map((step, i) =>
              <li key={i} aria-current={i === task.flow!.current ? "step" : undefined}
                data-done={i < task.flow!.completed || undefined}>{step}</li>)}</ol>}
            {task.alert?.bucket && <p className="desk-alert">{task.alert.label}</p>}
            {(task.returnReason || task.next) && <p>{task.returnReason || task.next}</p>}
          </section>
          {!!items.length && <section><h3>产品明细 <small>{items.length} 项</small></h3>
            <ul>{items.map((item, i) => <li key={i}>
              <div><CopyValue label="产品名称" text={item.name || "—"} />
                {item.drawings.map((file, j) => <small key={j}><CopyValue label="图号" text={file} /></small>)}
              </div><span data-done={item.confirmed || undefined}>{item.state}</span>
            </li>)}</ul>
          </section>}
          {!!dates.length && <section><h3>最近动态</h3>
            <ul>{dates.map(event => <li key={event.key}>{event.key}<time>{stamp(event.time)}</time></li>)}</ul>
          </section>}
        </div>
        <footer><button type="button" className="desk-create" onClick={handle}>{action}<ArrowRight size={15} /></button></footer>
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>;
}
