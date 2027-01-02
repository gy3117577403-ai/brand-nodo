import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { candidate, selectable, quoteVisit, validateFiles, type DeskLine, type Filter } from "./sales-continuation";
import { DrawingViewer } from "./selection-drawing";
import { doorOptionLabel } from "./selection-specs";
import { cabinetLabel } from "./selection-mount-material";
import { Box, ChevronDown, FileSearch, ListChecks, Search, Undo2 } from "lucide-react";
import type { WorkbenchTask as Task } from "./home-workbench";

export type SalesDesk = {
  createHref?: string;
  loading: boolean;
  failed: boolean;
  retry: () => Promise<boolean | undefined>;
  refreshQuote?: (id: string, signal: AbortSignal) => Promise<boolean>;
};
export type { DeskLine } from "./sales-continuation";
export const recent: SortState = { key: "updatedAt", direction: "desc" };
const presets: { label: string; sort: SortState }[] = [
  { label: "最近更新", sort: recent },
  { label: "优先处理", sort: { key: "deskRank", direction: "asc" } },
  { label: "等待最久", sort: { key: "waitingSince", direction: "desc" } }
];
type Scope = "all" | "mine" | "waiting" | "owned";
type Period = "all" | "today" | "7" | "30" | "custom";
type Preferences = { compact: boolean; width: number; scope: Scope; warnings: boolean; sort: SortState;
  period: Period; from: string; through: string; hours: number };
export const noLimits = { period: "all" as const, from: "", through: "", hours: 0 };
const defaults: Preferences = { compact: false, width: 440, scope: "all", warnings: false, sort: recent, ...noLimits };
const clampWidth = (value: number) => Math.min(560, Math.max(380, value));
export function useDeskPreferences(owner: string, enabled: boolean) {
  const key = "nodo:sales-desk:v1:" + owner;
  const [state, setState] = useState<Preferences>(() => {
    if (!enabled) return defaults;
    try {
      const input = JSON.parse(localStorage.getItem(key) || "null");
      if (!input) return defaults;
      return { compact: input.compact === true, scope: ["mine", "waiting", "owned"].includes(input.scope) ? input.scope : "all",
        period: ["today", "7", "30", "custom"].includes(input.period) ? input.period : "all",
        from: typeof input.from === "string" ? input.from : "", through: typeof input.through === "string" ? input.through : "",
        hours: [24, 72].includes(input.hours) ? input.hours : 0, warnings: input.warnings === true,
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
  const mine = task.assignee === owner && !task.previewOnly;
  const priority = task.activity === "revision" ? 0 : task.alert?.bucket === "overdue" ? 1 :
    task.alert?.bucket === "near" ? 2 : !mine ? 6 :
    task.quoteEngineeringChange || (task.activity === "technical-costing" && task.handledAt) || task.technicalProgress === "supplement" ||
      task.deskLines?.some(item => item.technical === "feedback" || item.status === "missing") ? 3 :
    task.deskLines?.some(item => item.state === "已暂存") ? 4 : task.activity === "costing" ? 6 : 5;
  return priority * 1e14 - (task.updatedAt || 0);
}
export function stageForDesk(task: Task) {
  if (!task.salesRecord || task.approvalStep || task.quoteEngineeringChange) return;
  if (task.activity === "selection" || task.activity === "costing") {
    if (task.emptyQuote) return "待添加产品";
    if (task.label === "待选型" || task.label === "待选型配置") {
      return task.deskLines?.some(line => line.confirmed || line.state === "已暂存") && task.deskLines.some(line => !line.confirmed)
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
export function matchesDesk(task: Task, owner: string, state: Preferences, query: string,
  actionable: boolean, waiting: boolean, today: number, duration?: number | null) {
  if (state.scope === "mine" && !actionable || state.scope === "waiting" && !waiting ||
    state.scope === "owned" && task.businessOwner !== owner) return false;
  if (state.hours && !(Number(duration) >= state.hours * 3600000)) return false;
  if (state.period !== "all") {
    const value = parseTodoInstant(task.updatedAt || task.updated || task.waitingSince);
    if (!Number.isFinite(value)) return false;
    const day = officeDay(value);
    if (state.period === "custom") {
      const date = new Date(day * 86400000).toISOString().slice(0, 10);
      if ((state.from && date < state.from) || (state.through && date > state.through)) return false;
    } else if (day > today || today - day >= (state.period === "today" ? 1 : Number(state.period))) return false;
  }
  if (state.warnings && !task.alert?.bucket) return false;
  if (!query.trim()) return true;
  const related = task.relatedFields;
  const data = [task.quoteFamily?.code, ...(task.relatedQuotes?.map(row => row.code) ?? []),
    task.docCode || task.id, contractCode(task.docCode || task.id), task.version, task.customer,
    task.project, task.deskSubject, task.lineName, task.drawingName, ...(task.productNames || []), related?.quoteNumber,
    related?.contractNumber, related?.customerContractNumber, related?.orderNumber,
    ...(task.deskLines?.flatMap(item => [item.name, item.series, item.model, ...item.drawings]) || []), ...(task.deskKeywords || [])];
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

export function SearchHit({ value, query }: { value:string; query:string }) {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return <>{value}</>;
  const input = value.toLowerCase();
  const ranges: [number,number][] = [];
  for (const token of tokens) {
    const i = input.indexOf(token);
    if (i >= 0) ranges.push([i,i+token.length]);
  }
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const [start,end] of ranges.sort((a,b)=>a[0]-b[0])) {
    if (start < offset) continue;
    parts.push(value.slice(offset,start),<mark key={start}>{value.slice(start,end)}</mark>);
    offset = end;
  }
  return <>{parts}{value.slice(offset)}</>;
}

export function BusinessSummary({ task, preview, expanded, query }: { task: Task; preview: () => void; expanded: boolean; query:string }) {
  const items = deskProducts(task);
  const first = task.emptyQuote ? "" : items[0]?.name || items[0]?.drawings[0] || task.drawingName?.trim();
  const title = typeof task.project === "string" ? task.project.trim() : "";
  const project = title === task.customer?.trim() ? "" : title;
  const name = project || first || (task.emptyQuote ? "" : task.relatedFields?.orderNumber || task.relatedFields?.contractNumber);
  const words = query.trim().split(/\s+/).filter(Boolean).map(normalise);
  const hit = words.length ? [...items.flatMap(item=>[item.name,...item.drawings,item.model,item.series]),task.drawingName]
    .find(value=>value && value!==name && words.some(word=>normalise(value).includes(word))) : undefined;
  const detail = hit || (project && first && first !== project ? first : "");
  return <div className="desk-main">
    {name ? <CopyValue text={String(name)} label={project ? "项目" : "产品"}><SearchHit value={String(name)} query={query}/></CopyValue> : <span className="desk-muted">—</span>}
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
    {detail && <div className="desk-sub"><CopyValue text={detail} label="产品"><SearchHit value={detail} query={query}/></CopyValue></div>}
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
  const host = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    function focusSearch(event:KeyboardEvent) {
      if (event.key !== "/" || event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey ||
        (event.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true],[role=dialog]") ||
        document.querySelector('[aria-modal="true"],[role="dialog"][data-state="open"]') ||
        !host.current?.getClientRects().length) return;
      event.preventDefault();
      host.current.querySelector("input")?.focus();
    }
    window.addEventListener("keydown",focusSearch);
    return ()=>window.removeEventListener("keydown",focusSearch);
  },[]);
  return <div className="desk-primary" ref={host} onKeyDown={event=>{
    if (!event.nativeEvent.isComposing && event.key==="Escape" && value) {
      event.stopPropagation(); event.preventDefault(); onChange("");
    }
  }}>
    <SearchField label="搜索业务" clearLabel="清空搜索" autoComplete="off" placeholder="单号、客户、产品、图号或项目"
      title="按 / 搜索单号、客户、产品、图号、项目、合同或订单" value={value} onValueChange={onChange} />
    {desk?.createHref && <a className="desk-create" href={desk.createHref}><Plus size={16} />新建报价</a>}
  </div>;
}

export function DeskConditions({ state, update, fields, clear, count }: {
  state: Preferences; update:(value: Partial<Preferences>)=>void;
  fields:{name:string;value:string;remove:()=>void}[]; clear:()=>void; count:number;
}) {
  const period = state.period==="custom" ? [state.from || "不限",state.through || "不限"].join(" 至 ") :
    state.period==="today" ? "今天" : "近 " + state.period + " 天";
  const active = fields.filter(field=>!!field.value);
  if (state.period!=="all") active.push({name:"更新",value:period,remove:()=>update({period:"all",from:"",through:""})});
  if (state.hours) active.push({name:"等待",value:"≥ "+state.hours+" 小时",remove:()=>update({hours:0})});
  if (!active.length) return null;
  return <div className="desk-conditions">
    {active.map(item=><button type="button" key={item.name} aria-label={"移除"+item.name+" "+item.value} onClick={item.remove}>
      {item.name} · {item.value}<X size={12}/></button>)}
    <span aria-live="polite">{count} 项</span><button type="button" onClick={clear}>清除筛选</button>
  </div>;
}

export function DeskFilters({ state, update, count, active, warnings, clear, fields }: {
  state: Preferences; update: (changes: Partial<Preferences>) => void; count: number; active: number; warnings: number;
  clear: () => void; fields: { name: string; options: string[]; value: string; change: (value: string) => void }[];
}) {
  const selected = presets.find(({ sort }) => sort.key === state.sort.key && sort.direction === state.sort.direction);
  return <>
    <div className="desk-scope" role="group" aria-label="处理范围">
      {([["mine", "待我处理"], ["waiting", "等待协作"], ["owned", "我负责的"]] as const).map(([scope, label]) =>
        <button key={scope} className="desk-tool" type="button" aria-pressed={state.scope === scope}
          title={scope === "owned" ? "我是业务负责人" : scope === "mine" ? "当前可由我办理" : "当前由其他人处理或等待接收"}
          onClick={() => update({ scope: state.scope === scope ? "all" : scope })}>
          {scope === "mine" && <UserRound size={15}/>}{label}</button>)}
    </div>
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
          <Select label="更新时间" className="desk-choice" popupClassName="desk-options"
            value={state.period} onValueChange={value => update({ period: value as Period })}
            options={[["all","全部"],["today","今天"],["7","近 7 天"],["30","近 30 天"],["custom","自定义"]].map(([value,label]) => ({ value,label }))}/>
          {state.period === "custom" && <div className="desk-dates">
            <input type="date" aria-label="更新开始日期" value={state.from} max={state.through || undefined}
              onChange={e => { const from = e.target.value; update({ from, through: state.through && from > state.through ? from : state.through }); }}/>
            至<input type="date" aria-label="更新结束日期" value={state.through} min={state.from || undefined}
              onChange={e => { const through = e.target.value; update({ through, from: through && through < state.from ? through : state.from }); }}/>
          </div>}
          <Select label="等待时长" className="desk-choice" popupClassName="desk-options"
            value={String(state.hours)} onValueChange={value => update({ hours: Number(value) })}
            options={[{value:"0",label:"全部"},{value:"24",label:"至少 24 小时"},{value:"72",label:"至少 3 天"}]}/>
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
    {filtered && <button type="button" onClick={clear}>重置查找条件</button>}
  </div>;
}

type PreviewProps = {
  task: Task; index: number; total: number; move: (step: number) => void; stage: string;
  action: string; handle: (item?: DeskLine, scene?: boolean) => void; close: () => void;
  width: number; saveWidth: (width: number) => void; owner: string; assignee: string;
  compact: boolean; actionable: boolean; refresh?: SalesDesk["refreshQuote"];
};
function matchesProduct(item: DeskLine, filter: Filter) {
  switch (filter) {
    case "todo": return selectable(item);
    case "done": return item.confirmed;
    case "waiting": return item.technical === "working" || item.status === "submitted";
    case "attention": return item.technical === "feedback" || item.technical === "change" || item.status === "missing";
    default: return true;
  }
}
const filters: [Filter, string][] = [
  ["all", "全部"], ["todo", "可办理"], ["waiting", "等待中"], ["done", "已完成"], ["attention", "需关注"]
];
function productAction(item: DeskLine) {
  if (item.technical === "feedback") return "查看反馈";
  if (item.technical || item.status === "submitted") return "查看进度";
  if (item.confirmed) return "查看选型";
  if (item.status === "missing") return "补充资料";
  return item.state === "已暂存" ? "继续选型" : "开始选型";
}
function productTone(item: DeskLine) {
  if (item.technical === "change") return "review";
  if (item.technical === "feedback") return "returned";
  if (item.status === "missing") return "missing";
  if (matchesProduct(item, "waiting")) return "waiting";
  if (item.confirmed) return "done";
  return item.state === "已暂存" ? "draft" : "idle";
}
function details(item: DeskLine) {
  const material = [cabinetLabel(item.cabinet) || item.material, item.grade].filter(Boolean);
  return [
    ["门型", item.door && doorOptionLabel(item.door, true)],
    ["材质", [...new Set(material)].join(" · ")],
    ["料厚", item.thickness && (/mm/i.test(item.thickness) ? item.thickness : item.thickness + " mm")],
    ["表面", item.finish], ["色号", item.color], ["选配", item.extras ? item.extras + " 项" : ""]
  ].filter(entry => !!entry[1]);
}
function SheetDialog({ item, visit, enter, close }: {
  item: DeskLine; visit: ReturnType<typeof quoteVisit>; enter: () => void; close: () => void;
}) {
  useLayoutEffect(() => {
    validateFiles(visit, item.key!, item.originals!);
  }, [visit, item]);
  return <Drawer.Root open onOpenChange={open => { if (!open) close(); }}>
    <Drawer.Portal>
      <Drawer.Overlay className="desk-sheet-backdrop" />
      <Drawer.Content className="desk-sheet arc-workbench-theme" aria-describedby={undefined}
        onEscapeKeyDown={event => {
          if (document.fullscreenElement || document.querySelector(".desk-sheet .drawing-exit")) event.preventDefault();
        }}>
        <header>
          <Drawer.Title>{item.name || "产品图纸"}</Drawer.Title>
          <button className="desk-create" onClick={enter}>{productAction(item)}<ArrowRight size={14}/></button>
          <Drawer.Close aria-label="关闭原图"><X size={17}/></Drawer.Close>
        </header>
        <DrawingViewer line={{ key: item.key!, revisionLabel: item.revisionLabel || "", files: item.originals! }}
          inspectOnly stagedDrawings={[]} onStagedDrawing={() => {}} onAssociate={() => {}}
          locate={null} replaceDisabled onReplace={() => {}} onUpload={() => {}}
          activeFiles={visit.activeFiles} drawingViews={visit.drawingViews} />
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>;
}
function PreviewBody({ props, dismiss }: { props: PreviewProps; dismiss: () => void }) {
  const { task, owner, assignee, action, stage, handle, compact, actionable, refresh } = props;
  const items = deskProducts(task);
  const doc = task.requestId || task.id;
  const visit = quoteVisit(owner, doc, task.version);
  const live = !!(actionable && task.deskSelection && task.requestId);
  const workflow = live && task.label !== "待调价";
  const content = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(visit.query);
  const [filter, setFilter] = useState<Filter>(visit.filter);
  const [expanded, expand] = useState(visit.expanded);
  const [focus, setFocus] = useState(visit.focus);
  const [sheet, setSheet] = useState("");
  const [more, setMore] = useState(false);
  const [progress, showProgress] = useState(false);
  const [metadata, showMetadata] = useState(false);
  const [reading, setReading] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [failed, setFailed] = useState("");
  const request = useRef<AbortController | null>(null);
  const keyRefs = useRef(new Map<string, HTMLButtonElement>());
  const previous = items.find(row => row.key && row.key === visit.last?.key && row.revision === visit.last.revision);
  const suggested = live ? candidate(items, visit.last) : undefined;
  const complete = items.filter(item => item.confirmed).length;
  const counts = filters.map(([key, label]) => ({ key, label, count: items.filter(item => matchesProduct(item, key)).length }))
    .filter(row => row.count && (row.key === "all" || live));
  const current = counts.some(row => row.key === filter) ? filter : "all";
  const words = query.trim().split(/\s+/).map(normalise);
  const rows = items.map((item, index) => ({ item, index, key: item.key || "#" + index })).filter(({ item }) => {
    if (!matchesProduct(item, current)) return false;
    if (!query.trim()) return true;
    const text = normalise([item.name, item.model, item.series, item.size, ...item.drawings].filter(Boolean).join("\n"));
    return words.every(word => text.includes(word));
  });
  const focused = rows.find(row => row.key === focus);
  const active = focused || rows.find(row => row.item === suggested) || rows[0];
  const file = live && sheet ? items.find(item => item.key === sheet && item.originals?.length) : undefined;
  const flow = task.flow;
  const dates = useMemo(() => [
    { key: "创建报价", time: task.deskCreated },
    { key: "产生待办", time: task.waitingSince },
    { key: "最近更新", time: task.updated },
    { key: "处理完成", time: task.handledAt },
    ...items.map((item, index) => ({ key: "第 " + (index + 1) + " 项 · " + item.state, time: item.updated }))
  ].filter(event => stamp(event.time)).sort((a, b) => parseTodoInstant(b.time) - parseTodoInstant(a.time))
    .filter((event, i, all) => !i || parseTodoInstant(all[i - 1].time) !== parseTodoInstant(event.time)), [task, items]);
  const attention = items.find(item => item.reason && matchesProduct(item, "attention"));
  const cue = task.returnReason || attention?.reason || (task.activity === "costing" && live && !suggested
    ? "已提交核算，等待协作结果。" : task.next);
  useLayoutEffect(() => {
    const node = content.current!;
    node.scrollTop = visit.scroll;
    return () => { request.current?.abort(); };
  }, [visit]);
  useEffect(() => {
    visit.focus = focus;
    visit.expanded = expanded;
    visit.query = query;
    visit.filter = current;
  }, [visit, focus, expanded, query, current]);
  useEffect(() => {
    if (!refreshed) return;
    const timer = window.setTimeout(() => setRefreshed(false), 1500);
    return () => clearTimeout(timer);
  }, [refreshed]);
  function locate(key: string) {
    setFocus(key);
    requestAnimationFrame(() => {
      const button = keyRefs.current.get(key);
      if (!button) return;
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest" });
    });
  }
  function reset(filter: Filter = "all", key?: string) {
    setQuery(""); setFilter(filter); expand(key || ""); setFocus(key || "");
    if (key) locate(key);
  }
  function jump(item?: DeskLine, scene?: boolean) {
    if (item && (!item.key || !live || !items.includes(item))) return;
    visit.scroll = content.current?.scrollTop || 0;
    if (item?.key) {
      visit.focus = item.key;
    }
    handle(item, scene);
  }
  async function reload() {
    if (!live || !task.requestId || request.current || !refresh) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setReading(true); setRefreshed(false); setFailed("");
    try {
      if (!await refresh(task.requestId, controller.signal)) setFailed("单据状态有变化，请重新读取。");
      else setRefreshed(true);
    } catch {
      setFailed("未能更新，已保留当前内容。");
    } finally {
      clearTimeout(timer);
      request.current = null;
      setReading(false);
    }
  }
  function primary() {
    if (!workflow || !items.length) jump();
    else if (active) jump(active.item);
  }
  const primaryText = workflow && items.length ? active ? productAction(active.item) : "无匹配产品" : action;
  const step = flow && Math.min(flow.current + 1, flow.steps.length);
  const code = (n: number) => String(n).padStart(2, "0");
  return <>
    <div className="desk-content" ref={content} data-compact={compact || undefined}
      onScroll={event => { visit.scroll = event.currentTarget.scrollTop; }}
      onKeyDown={event => {
        if (sheet || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey || !(event.target instanceof Element) ||
            !event.target.closest(".desk-item-name")) return;
        if (event.key === "Enter" && live && active) {
          event.preventDefault();
          if (!event.repeat && !reading) jump(active.item);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const to = rows.findIndex(row => row === active) + (event.key === "ArrowDown" ? 1 : -1);
          if (rows[to]) locate(rows[to].key);
        }
      }}>
      <div className="desk-customer">
        {task.customer && <CopyValue label="客户" text={task.customer}>
          {task.deskCustomerHref ? <a href={task.deskCustomerHref}>{task.customer}</a> : task.customer}
        </CopyValue>}
        {live && task.deskRefresh && refresh && <button className="desk-icon" disabled={reading} aria-label="更新本单"
          title="只更新当前报价" aria-busy={reading} onClick={reload}>
          {refreshed ? <Check size={14}/> : <RefreshCw size={14}/>}
          <span className="sr-only" role="status">{reading ? "更新中" : refreshed ? "已更新" : ""}</span>
        </button>}
      </div>
      {task.project && task.project !== task.customer && task.project !== items[0]?.name && <p>{task.project}</p>}
      {failed && <p role="alert" className="desk-alert">{failed} <button onClick={reload}>重试</button></p>}
      <button className="desk-disclosure" aria-expanded={metadata} onClick={() => showMetadata(!metadata)}>
        {assignee !== "—" && <span>处理人　{assignee}</span>}<span>{stamp(task.updated) && "更新 " + stamp(task.updated)}</span>
        <ChevronDown size={13}/>
      </button>
      {task.businessOwnerName && <div className="desk-meta">销售负责人　{task.businessOwnerName}</div>}
      {!!task.relatedDocuments?.length && <nav className="desk-links" aria-label="关联单据">
        {task.relatedDocuments.map(link => <a key={link.href} href={link.href}>{link.label}<ArrowRight size={12}/></a>)}
      </nav>}
      {metadata && <div className="desk-meta">
        {stamp(task.deskCreated) && <span>创建　{stamp(task.deskCreated)}</span>}
        {stamp(task.waitingSince) && <span>开始等待　{stamp(task.waitingSince)}</span>}
        {stamp(task.deadlineAt) && <span>截止　{stamp(task.deadlineAt)}</span>}
      </div>}
      <section>
        <h3><button className="desk-disclosure" aria-expanded={progress} disabled={!flow} onClick={() => showProgress(!progress)}>
          {flow && step ? <span>{code(step)} / {code(flow.steps.length)}</span> : null}
          {flow?.steps[flow.current] || "业务进度"} {flow && <ChevronDown size={13}/>}
        </button><b data-tone={stageTone(task, stage)}>{stage}</b></h3>
        {progress && flow && <ol className="desk-steps">{flow.steps.map((name, i) =>
          <li key={i} aria-current={i === flow.current ? "step" : undefined} data-done={i < flow.completed || undefined}>
            {i === 0 && live && flow.completed > 0 && items[0]?.key
              ? <button onClick={() => jump(previous || items[0])}>{name}</button> : name}</li>)}</ol>}
        {live && !!items.length && <div className="desk-meter">
          <div><i style={{ width: (complete / items.length * 100) + "%" }}/></div>
          <button title="查看已完成产品" disabled={!complete} onClick={() => reset("done")}>已选型 {complete} / {items.length}</button>
        </div>}
        {task.alert?.bucket && <p className="desk-alert">{task.alert.label}</p>}
        {cue && <p className={task.returnReason ? "desk-return" : undefined}>{cue}
          {live && attention?.key && <button className="desk-locate" onClick={() => reset("all", attention.key)}>定位产品</button>}</p>}
      </section>
      {!!items.length && <section>
        <h3>产品明细 <small>{items.length} 项</small>
          {live && previous && <button className="desk-locate" onClick={() => reset("all", previous.key)}>
            <Undo2 size={13}/>上次办理 · {code(items.indexOf(previous) + 1)}</button>}
        </h3>
        {(items.length > 1 || query) && <label className="desk-find"><Search size={15}/>
          <input placeholder="搜索产品、型号或图号" aria-label="搜索本单产品" value={query}
            onChange={event => { setQuery(event.target.value); setFocus(""); }}
            onKeyDown={event => {
              if (!event.nativeEvent.isComposing && event.key === "ArrowDown" && rows[0]) {
                event.preventDefault(); locate(rows[0].key);
              }
            }}/>
          {query && <button onClick={() => setQuery("")} aria-label="清除搜索"><X size={14}/></button>}</label>}
        {counts.length > 1 && <div className="desk-counts">{counts.map(row =>
          <button key={row.key} aria-pressed={row.key === current} onClick={() => {
            setFilter(row.key === current ? "all" : row.key); setFocus(""); expand("");
          }}>{row.label} <b>{row.count}</b></button>)}</div>}
        {!rows.length && <p>没有匹配的产品。<button onClick={() => reset()}>显示全部</button></p>}
        <ol className="desk-items">{rows.map(({ item, key, index }) => {
          const open = expanded === key;
          const label = item.name || "第 " + (index + 1) + " 项";
          const info = [item.ae ? "AE 箱" : item.series, item.model && item.model !== label && item.model,
            item.size, item.quantity && item.quantity + (item.unit || "")].filter(Boolean);
          return <li key={key} data-active={active?.key === key || undefined}>
            <div className="desk-item-head">
              <button className="desk-item-name" ref={node => { if (node) keyRefs.current.set(key, node); else keyRefs.current.delete(key); }}
                aria-expanded={open} onFocus={() => setFocus(key)} title={label}
                onClick={() => { setFocus(key); expand(open ? "" : key); }}>
                <span>{code(index + 1)}</span><strong>{label}</strong><ChevronDown size={13}/>
              </button>
              {live && !!item.originals?.length && <button className="desk-file-open" onClick={() => setSheet(key)}
                title={"预览 " + item.originals.map(row => row.name).join("、")} aria-label={"查看图纸 " + label}>
                <FileSearch size={14}/>{item.originals.length > 1 && item.originals.length}</button>}
              {item.state && <small data-tone={productTone(item)}>{item.confirmed && item.technical ? "已选型 · " : ""}{item.state}</small>}
              {live && item.key && <button className="desk-icon" aria-label={productAction(item) + " " + label}
                title={productAction(item)} disabled={reading} onClick={() => jump(item)}><ArrowRight size={15}/></button>}
            </div>
            {info.length > 0 && <div className="desk-item-spec" title={info.join(" · ")}>{info.join(" · ")}</div>}
            {!info.length && !!item.drawings.length && !open && <div className="desk-item-file">
              <span title={item.drawings[0]}>{item.drawings[0]}</span>
              {item.drawings.length > 1 && <small>共 {item.drawings.length} 张</small>}
            </div>}
            {open && <div className="desk-item-detail">
              <CopyValue label="产品名称" text={label}/>
              {item.size && <CopyValue label="尺寸" text={item.size}/>}
              <dl>{details(item).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
              {item.drawings.map((name, position) => <div className="desk-file" key={position}>
                <CopyValue label="图号" text={name}/>
                {live && item.originals?.[position]?.name === name && <button onClick={() => {
                  visit.activeFiles.set(key, item.originals![position].id);
                  setSheet(key);
                }}>查看图纸</button>}
              </div>)}
              {item.reason && <p className="desk-alert">{item.reason}</p>}
              {live && item.key && <div className="desk-go">
                {item.ae && <button disabled={reading} onClick={() => jump(item, true)}><Box size={14}/>三维预览</button>}
                <button disabled={reading} onClick={() => jump(item)}>{productAction(item)}<ArrowRight size={13}/></button>
              </div>}
            </div>}
          </li>;
        })}</ol>
      </section>}
      {task.emptyQuote && <p className="desk-empty-products"><ListChecks size={17}/>尚未添加产品</p>}
      {!!dates.length && <section><h3>最近动态
        {dates.length > 3 && <button className="desk-locate" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? "收起" : "查看全部"}</button>}</h3>
        <ul>{dates.slice(0, more ? dates.length : 3).map((event, i) =>
          <li key={i}>{event.key}<time>{stamp(event.time)}</time></li>)}</ul>
      </section>}
    </div>
    <footer>
      {workflow && active ? <span title={active.item.name}>第 {active.index + 1} 项 · {active.item.name}</span> :
        <button className="desk-cancel" onClick={dismiss}>关闭</button>}
      <button type="button" className="desk-create" disabled={reading || !!(workflow && items.length && !active)}
        onClick={primary}>{primaryText}<ArrowRight size={15}/></button>
    </footer>
    {file && <SheetDialog key={file.key + ":" + file.revision} item={file} visit={visit}
      enter={() => jump(file)} close={() => setSheet("")}/>}
  </>;
}

export function SalesPreview(props: PreviewProps) {
  const { task, index, total, move, close, width, saveWidth } = props;
  const number = contractCode(task.docCode ?? task.id);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  const drag = useRef<{ start: number; width: number } | null>(null);
  useLayoutEffect(() => { setOpen(true); }, [task.id]);
  const resizeFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(resizeFrame.current), []);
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
          aria-valuemin={380} aria-valuemax={560} aria-valuenow={width}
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
            if (!drag.current) return;
            const target = clampWidth(drag.current.width + drag.current.start - event.clientX);
            cancelAnimationFrame(resizeFrame.current);
            resizeFrame.current = requestAnimationFrame(() => {
              if (root.current && drag.current) root.current.style.width = target + "px";
            });
          }}
          onPointerUp={event => {
            if (drag.current) saveWidth(clampWidth(drag.current.width + drag.current.start - event.clientX));
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            cancelAnimationFrame(resizeFrame.current);
            if (drag.current && root.current) saveWidth(clampWidth(parseFloat(root.current.style.width)));
            drag.current = null;
          }} />
        <header>
          <Drawer.Title><CopyValue key={number} label="单号" text={number} />{task.version && <small>{task.version}</small>}</Drawer.Title>
          <nav aria-label="预览切换">
            <button aria-label="上一单" disabled={index <= 0} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
            <span>{index + 1} / {total}</span>
            <button aria-label="下一单" disabled={index >= total - 1} onClick={() => move(1)}><ChevronRight size={16} /></button>
            <Drawer.Close aria-label="关闭预览"><X size={17} /></Drawer.Close>
          </nav>
        </header>
        <PreviewBody key={JSON.stringify([props.owner, task.deskSelection ? task.requestId : task.id, task.version])}
          props={props} dismiss={() => setOpen(false)} />
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>;
}
