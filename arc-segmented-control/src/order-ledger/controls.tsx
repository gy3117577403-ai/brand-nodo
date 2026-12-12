import { useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, Columns3, SlidersHorizontal, Trash2, X } from "lucide-react";
import { activeOwner, arrange, emptyFilters, type Column, type Filters, type Layout, type Order, type Selection } from "./data";
import { columnsFor, type TableContext } from "./table";

export interface View { name: string; selection: Selection; layout: Layout }
export interface Preferences { views: View[]; layouts: Record<string, Layout> }
export interface ToolsProps {
  context: TableContext;
  source: Order[];
  selection: Selection;
  preferences: Preferences;
  change: (next: Selection) => void;
  save: (prefs: Preferences) => boolean;
  statuses: { label: string; value: string; count: string | number }[];
}
function Panel({ label, icon, children, count, disabled }: {
  label: string; icon: ReactNode; count?: number; disabled?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="button ol-tool" disabled={disabled} title={disabled ? "全部业务字段始终显示完整列" : label}
      aria-label={label}>{icon}<span>{label}</span>{!!count && <b>{count}</b>}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ol-panel" align="end" sideOffset={8} collisionPadding={12} aria-label={label}>
        <header><strong>{label}</strong><Popover.Close type="button" aria-label={"关闭" + label}><X size={16}/></Popover.Close></header>
        {children(() => setOpen(false))}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

type PanelProps = ToolsProps & { close: () => void };
function FilterForm({ context: ctx, source, selection, change, close, statuses }: PanelProps) {
  const [stage, setStage] = useState(selection.status);
  const [quick, setQuick] = useState(selection.orderStatus);
  const [draft, setDraft] = useState(selection.filters);
  const options = (key: keyof Filters, label: string, get: (row: Order) => string | undefined, name?: (row: Order) => string) => {
    const items = new Map<string, string>();
    for (const row of source) {
      const id = get(row);
      if (id) items.set(id, name?.(row) || id);
    }
    if (draft[key] && !items.has(draft[key])) items.set(draft[key], "当前范围无匹配项");
    return <label>{label}<select id={"order-" + key} value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })}>
      <option value="">全部{label}</option>
      {[...items].sort((a,b) => a[1].localeCompare(b[1], "zh-CN")).map(([k,v]) => <option value={k} key={k}>{v}</option>)}
    </select></label>;
  };
  const actor = (row: Order) => activeOwner(row, ctx.stages);
  const invalid = !!(draft.from && draft.through && draft.from > draft.through);
  return <form onSubmit={e => {
    e.preventDefault();
    if (invalid) return;
    change({ ...selection, status: stage, filters: draft, orderStatus: quick });
    close();
  }}>
    <div className="ol-filter-grid">
      {options("customer", "客户", row => row.customer)}
      {options("type", "订单类型", row => row.type)}
      {options("owner", "订单负责人", row => row.owner, row => ctx.person(row.owner, row.ownerName))}
      {options("actor", "当前负责人", actor, row => ctx.person(actor(row), actor(row) === row.owner ? row.ownerName : undefined))}
      <label>业务阶段<select value={stage} onChange={e => setStage(e.target.value)}>
        <option value="all">全部阶段</option>
        {Object.entries(ctx.stages).map(([k,v]) => <option key={k} value={k}>{v.label}</option>)}
      </select></label>
      {options("node", "当前节点", row => row.currentNode)}
      <label>承诺交期从<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })}/></label>
      <label>承诺交期至<input type="date" value={draft.through} onChange={e => setDraft({ ...draft, through: e.target.value })}/></label>
    </div>
    {invalid && <p role="alert">结束日期不能早于开始日期</p>}
    <fieldset><legend>订单状态</legend>
      {statuses.map(({ label, value, count }) => <button type="button" key={value} aria-pressed={quick === value}
        onClick={() => setQuick(quick === value ? "" : value)}>{label} <span>{count}</span></button>)}
    </fieldset>
    <p>状态数量按当前列表条件统计，横杠表示缺少判断依据。</p>
    <footer><button type="button" className="button ghost" onClick={() => { setStage("all"); setQuick(""); setDraft(emptyFilters); }}>重置</button>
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
    if (!save({ ...prefs, layouts: { ...prefs.layouts, [group]: reset ? [] : layout } })) return setError(true);
    if (draft.some(c => c.hidden && c.key === selection.sort?.key)) change({ ...selection, sort: null });
    close();
  }}>
    <p>{context.groups[group].label} · 订单编号和客户始终固定在左侧</p>
    <div className="ol-columns">
      {draft.map((col,i) => <div key={col.key}>
        <label><input type="checkbox" checked={!col.hidden} onChange={() => update(col, { hidden: !col.hidden })}/>{col.label}</label>
        <input type="number" required min="100" max="380" value={col.width || ""} aria-label={col.label + "列宽"}
          onChange={e => update(col, { width: Number(e.target.value) })}/>
        <span>px</span>
        <button type="button" aria-label={"上移" + col.label} disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15}/></button>
        <button type="button" aria-label={"下移" + col.label} disabled={i === draft.length-1} onClick={() => move(i, i + 1)}><ArrowDown size={15}/></button>
      </div>)}
    </div>
    {error && <p role="alert">无法保存，浏览器本地存储不可用。</p>}
    <footer><button className="button ghost" type="button" onClick={() => setDraft(defaults)}>恢复默认</button>
      <button className="button primary" disabled={draft.every(col => col.hidden)}>应用列设置</button></footer>
  </form>;
}

function ViewForm({ preferences: prefs, selection, save, change, close }: PanelProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [remove, setRemove] = useState("");
  const persist = (views: View[], layouts = prefs.layouts) => {
    if (save({ views, layouts })) { setError(""); return true; }
    setError("无法保存，请检查浏览器的本地存储权限和空间。");
    return false;
  };
  return <form onSubmit={e => {
    e.preventDefault();
    if (!name.trim()) return;
    if (prefs.views.some(view => view.name === name.trim())) return setError("已有同名视图，请更换名称。");
    const layout = prefs.layouts[selection.fields] || [];
    if (persist([{ name: name.trim(), selection, layout }, ...prefs.views])) setName("");
  }}>
    <p>保存搜索、筛选、排序和当前列设置，仅用于本机本账号。切换视图保留当前订单范围和首页带入的确认日期。</p>
    <div className="ol-view-list">
      {prefs.views.map(view => <div key={view.name}>
        {remove === view.name ? <>
          <span>移除「{view.name}」？</span>
          <button type="button" onClick={() => setRemove("")}>取消</button>
          <button type="button" onClick={() => { if (persist(prefs.views.filter(v => v !== view))) setRemove(""); }}>确认移除</button>
        </> : <>
          <button type="button" onClick={() => {
            if (!persist(prefs.views, { ...prefs.layouts, [view.selection.fields]: view.layout })) return;
            change(view.selection);
            close();
          }}><Bookmark size={15}/>{view.name}</button>
          <button type="button" aria-label={"移除视图 " + view.name} onClick={() => setRemove(view.name)}><Trash2 size={15}/></button>
        </>}
      </div>)}
    </div>
    <footer>
      <input required placeholder="输入视图名称" maxLength={30} aria-label="视图名称" value={name} onChange={e => setName(e.target.value)}/>
      <button className="button primary" disabled={!name.trim()}><BookmarkPlus size={15}/>保存当前视图</button>
    </footer>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function Tools(props: ToolsProps) {
  const { filters, status, fields } = props.selection;
  const count = Object.values(filters).filter(Boolean).length + Number(status !== "all");
  return <>
    <Panel label="筛选" icon={<SlidersHorizontal size={15}/>} count={count}>{close => <FilterForm {...props} close={close}/>}</Panel>
    <Panel label="个人视图" icon={<Bookmark size={15}/>}>{close => <ViewForm {...props} close={close}/>}</Panel>
    <Panel label="列设置" icon={<Columns3 size={15}/>} disabled={fields === "all"}>{close => <ColumnForm {...props} close={close}/>}</Panel>
  </>;
}
