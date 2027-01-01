import { useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowUp, Columns3, Filter, SlidersHorizontal, X } from "lucide-react";
import { activeOwner, arrange, emptyFilters, orderTechnicalOwners, progressOrderTypes, type Column, type Filters, type Layout, type Order, type Selection } from "./data";
import { columnsFor, type TableContext } from "./table";
import { progressStages } from "./progress";

export interface Preferences { layouts: Record<string, Layout> }
export interface ToolsProps {
  context: TableContext;
  source: Order[];
  selection: Selection;
  preferences: Preferences;
  change: (next: Selection) => void;
  save: (prefs: Preferences) => boolean;
  statuses: { label: string; value: string; count: string | number }[];
  salesView?: { owner: string; options: { id: string; label: string }[]; select: (id: string) => void };
}
function Panel({ label, icon, children, count, disabled, iconOnly, align = "end" }: {
  label: string; icon: ReactNode; count?: number; disabled?: boolean; iconOnly?: boolean; align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className={iconOnly ? "ol-header-tool" : "button ol-tool"} disabled={disabled}
      data-filtered={iconOnly && count ? "true" : undefined} title={disabled ? "全部业务字段始终显示完整列" : label}
      aria-label={label}>{icon}{!iconOnly && <><span>{label}</span>{!!count && <b>{count}</b>}</>}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className={align === "start" ? "ol-panel ol-customer-panel" : "ol-panel"} align={align}
        sideOffset={8} collisionPadding={12} aria-label={label}>
        <header><strong>{label}</strong><Popover.Close type="button" aria-label={"关闭" + label}><X size={16}/></Popover.Close></header>
        {children(() => setOpen(false))}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

type PanelProps = ToolsProps & { close: () => void };
function FilterSelect({ source, id, label, get, name, value, onChange }: {
  source: Order[]; id: string; label: string; get: (row: Order) => string | string[] | undefined;
  name?: (row: Order, key: string) => string;
  value: string; onChange: (value: string) => void;
}) {
  const items = new Map<string, string>();
  for (const row of source) {
    const value = get(row);
    const keys = typeof value === "string" ? [value] : value ?? [];
    for (const key of keys) if (key) items.set(key, name?.(row, key) || key);
  }
  if (value && !items.has(value)) items.set(value, "当前范围无匹配项");
  return <label>{label}<select id={id} value={value} onChange={event => onChange(event.target.value)}>
    <option value="">全部{label}</option>
    {[...items].sort((a,b) => a[1].localeCompare(b[1], "zh-CN")).map(([k,v]) => <option value={k} key={k}>{v}</option>)}
  </select></label>;
}

function CustomerFilterForm({ source, value, apply, close }: {
  source: Order[]; value: string; apply: (value: string) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(value);
  return <form onSubmit={event => { event.preventDefault(); apply(draft); close(); }}>
    <FilterSelect {...{ source }} id="order-customer-column" label="客户" get={row => row.customer}
      value={draft} onChange={setDraft}/>
    <footer><button className="button primary" type="submit">应用筛选</button></footer>
  </form>;
}

export function CustomerFilter({ source, value, apply }: {
  source: Order[]; value: string; apply: (value: string) => void;
}) {
  return <Panel label="筛选客户" icon={<Filter size={15}/>} count={Number(Boolean(value))} iconOnly align="start">
    {close => <CustomerFilterForm {...{ source, value, apply, close }}/>}
  </Panel>;
}

function FilterForm({ context: ctx, source, selection, change, close, statuses, salesView }: PanelProps) {
  const progress = selection.fields === "progress";
  const ownerLabel = progress ? "商务负责人" : "订单负责人";
  const [stage, setStage] = useState(selection.status);
  const [quick, setQuick] = useState(selection.orderStatus);
  const [draft, setDraft] = useState(selection.filters);
  const [seller, setSeller] = useState(salesView?.owner || selection.filters.owner);
  const options = (key: keyof Filters, label: string, get: (row: Order) => string | string[] | undefined,
    name?: (row: Order, key: string) => string) =>
    <FilterSelect {...{ source, label, get, name }} id={"order-" + key} value={draft[key] ?? ""}
      onChange={value => setDraft({ ...draft, [key]: value })}/>;
  const actor = (row: Order) => activeOwner(row, ctx.stages);
  const invalid = !!(draft.from && draft.through && draft.from > draft.through);
  return <form onSubmit={e => {
    e.preventDefault();
    if (invalid) return;
    if (salesView && seller !== salesView.owner) salesView.select(seller);
    const filters = { ...draft, owner: salesView ? "" : draft.owner };
    if (progress) {
      filters.actor = "";
      filters.customer = "";
      filters.node = "";
    }
    change({ ...selection, status: progress ? "all" : stage, filters, orderStatus: progress ? "" : quick });
    close();
  }}>
    <div className="ol-filter-grid">
      {!progress && options("customer", "客户", row => row.customer)}
      {progress ? <label>订单类型<select id="order-type" value={draft.type}
        onChange={event => setDraft({ ...draft, type: event.target.value })}>
        <option value="">全部订单类型</option>
        {progressOrderTypes.map(type => <option key={type} value={type}>{type}</option>)}
      </select></label> : options("type", "订单类型", row => row.type)}
      {salesView ? <label>{progress ? ownerLabel : "销售视图"}<select value={seller} onChange={event => setSeller(event.target.value)}>
        <option value="">{progress ? "全部" + ownerLabel : "全部销售"}</option>
        {salesView.options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label> : options("owner", ownerLabel, row => row.owner, row => ctx.person(row.owner, row.ownerName))}
      {progress ? options("technicalOwner", "技术负责人", row => orderTechnicalOwners(row).map(owner => owner.id),
        (row, id) => {
          const owner = orderTechnicalOwners(row).find(owner => owner.id === id);
          return ctx.person(id, owner?.name);
        }) : options("actor", "当前负责人", actor, row => ctx.person(actor(row), actor(row) === row.owner ? row.ownerName : undefined))}
      {progress ? <label className="ol-progress-stage">最近完成工序<select value={draft.progressStage ?? ""}
        onChange={event => setDraft({ ...draft, progressStage: event.target.value })}>
        <option value="">全部工序</option>
        {[...progressStages].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label> : <>
        <label>业务阶段<select value={stage} onChange={e => setStage(e.target.value)}>
          <option value="all">全部阶段</option>
          {Object.entries(ctx.stages).map(([k,v]) => <option key={k} value={k}>{v.label}</option>)}
        </select></label>
        {options("node", "当前节点", row => row.currentNode)}
      </>}
      {progress && <label>交期状态<select value={draft.commitment ?? ""}
        onChange={event => {
          const commitment = event.target.value;
          setDraft({ ...draft, commitment, ...(commitment === "pending" ? { from: "", through: "" } : {}) });
        }}>
        <option value="">全部交期状态</option>
        <option value="late">逾期订单</option>
        <option value="soon">临期订单</option>
        <option value="confirmed">已定交期</option>
        <option value="pending">交期待定</option>
      </select></label>}
      <label>交货日期从<input type="date" value={draft.from} disabled={progress && draft.commitment === "pending"}
        onChange={e => setDraft({ ...draft, from: e.target.value })}/></label>
      <label>交货日期至<input type="date" value={draft.through} disabled={progress && draft.commitment === "pending"}
        onChange={e => setDraft({ ...draft, through: e.target.value })}/></label>
    </div>
    {invalid && <p role="alert">结束日期不能早于开始日期</p>}
    {!progress && <>
      <fieldset><legend>订单状态</legend>
        {statuses.map(({ label, value, count }) => <button type="button" key={value} aria-pressed={quick === value}
          onClick={() => setQuick(quick === value ? "" : value)}>{label} <span>{count}</span></button>)}
      </fieldset>
      <p>状态数量按当前列表条件统计，横杠表示缺少判断依据。</p>
    </>}
    <footer><button type="button" className="button ghost" onClick={() => { setStage("all"); setQuick(""); setDraft(emptyFilters); setSeller(""); }}>重置</button>
      <button className="button primary" disabled={invalid}>应用筛选</button></footer>
  </form>;
}

function layoutOf(cols: Column[]): Layout {
  return cols.map(({ key, hidden, width }) => ({ key, hidden, width }));
}

function ColumnForm({ context, preferences: prefs, selection, close, save, change }: PanelProps) {
  const group = selection.fields;
  const defaults = columnsFor(context, group);
  const [draft, setDraft] = useState(() => arrange(defaults, prefs.layouts[group]));
  const [resetWidths, setResetWidths] = useState(false);
  const [error, setError] = useState(false);
  function move(index: number, target: number) {
    const next = draft.slice();
    next.splice(target, 0, ...next.splice(index, 1));
    setDraft(next);
  }
  function update(col: Column, patch: Partial<Column>) {
    setDraft(draft.map(item => item === col ? { ...col, ...patch } : item));
  }
  return <form onSubmit={e => {
    e.preventDefault();
    const layout = layoutOf(draft);
    const reset = JSON.stringify(layout) === JSON.stringify(layoutOf(defaults));
    const pins = resetWidths ? [] : (prefs.layouts[group] ?? []).filter(item => item?.key === "id" || item?.key === "customer");
    if (!save({ ...prefs, layouts: { ...prefs.layouts, [group]: [...pins, ...(reset ? [] : layout)] } })) return setError(true);
    if (draft.some(c => c.hidden && c.key === selection.sort?.key)) change({ ...selection, sort: null });
    close();
  }}>
    <div className="ol-columns">
      {draft.map((col,i) => <div key={col.key}>
        <label><input type="checkbox" checked={!col.hidden} onChange={() => update(col, { hidden: !col.hidden })}/>{col.label}</label>
        <button type="button" aria-label={"上移" + col.label} disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15}/></button>
        <button type="button" aria-label={"下移" + col.label} disabled={i === draft.length-1} onClick={() => move(i, i + 1)}><ArrowDown size={15}/></button>
      </div>)}
    </div>
    {error && <p role="alert">无法保存，浏览器本地存储不可用。</p>}
    <footer><button className="button ghost" type="button" onClick={() => { setDraft(defaults); setResetWidths(true); }}>恢复默认</button>
      <button className="button primary" disabled={draft.every(col => col.hidden)}>应用列设置</button></footer>
  </form>;
}

export function ColumnSettings(props: ToolsProps) {
  return <Panel label="列设置" icon={<Columns3 size={16}/>} disabled={props.selection.fields === "all"} iconOnly>
    {close => <ColumnForm {...props} close={close}/>}
  </Panel>;
}

export function Tools(props: ToolsProps) {
  const { filters, status } = props.selection;
  const count = Object.values(filters).filter(Boolean).length + Number(status !== "all") + Number(Boolean(props.salesView?.owner));
  return <Panel label="筛选" icon={<SlidersHorizontal size={15}/>} count={count}>
    {close => <FilterForm {...props} close={close}/>}
  </Panel>;
}
