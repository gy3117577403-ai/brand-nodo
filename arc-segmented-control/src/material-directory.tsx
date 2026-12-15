import { useEffect, useRef, useState } from "react";
import { ChevronDown, Ellipsis, GripVertical, Pin, Plus } from "lucide-react";
import Button from "./arc/button/button";
import { materialRequest, priceLabels, type ModelKind } from "./price-library-api";
import "./material-directory.css";

type Scope = ModelKind | "both";
type Kind = "family" | "model" | "category";
type Tab = "family" | "category" | "strict";
type Entry = {
  key: string; kind: Kind; name: string; code: string; parent: string; aliases: string[];
  scope: Scope; status: "active" | "disabled" | "deleted"; preset: boolean; pinned: boolean; rank: number; strict: boolean;
};
type Item = {
  id: string; name: string; code: string; specification: string; kind: ModelKind; targets: string[]; category: string;
};
type Directory = { entries: Entry[]; items: Item[]; revision: string };
type Edit = { task: "add" | "edit" | "merge" | "delete" | "links"; kind: Kind; rows: Entry[]; parent?: string };
type Preview = (task: string, kind: Kind, rows: Entry[], extra?: object) => void;
export type Launch = { tab: Tab; quick?: "model" | "category"; scope?: ModelKind };
export type DirectoryChange = { before: Entry | null; after: Entry; linked?: number; coverage?: number; fromPosition?: number; toPosition?: number };

const tabs = { family: "柜型管理", category: "物料分类", strict: "选料规则" };
const titles = { family: "系列", model: "柜型", category: "分类" };
const scopes = { accessory: "自制件", auxiliary: "采购件", both: "两库共用" };
const status = { active: "已启用", disabled: "已停用", deleted: "已删除" };
const normalized = (text: string) => text.normalize("NFKC").trim().toLowerCase();
const label = (e: Entry) => !e.code || e.name === e.code ? e.name : e.code + " · " + e.name;
const enabled = (entries: Entry[], e: Entry) => e.status === "active" &&
  (!e.parent || entries.some(p => p.key === e.parent && p.status === "active"));
const related = (rows: Entry[], items: Item[]) => items.filter(i => rows.some(e => e.kind === "category"
  ? normalized(i.category) === normalized(e.name) : i.targets.includes(e.key)));
const supports = (entry: Entry, kind: ModelKind) => entry.scope === "both" || entry.scope === kind;

export function DirectoryChanges({ changes }: { changes?: DirectoryChange[] }) {
  if (!changes?.length) return null;
  function caption(entry: Entry, position?: number) {
    return [label(entry), entry.kind === "category" ? scopes[entry.scope] : entry.parent && "所属系列 " + entry.parent,
      entry.kind === "family" && (entry.strict ? "严格筛选" : "整理中"), entry.pinned && "置顶",
      position && "顺序 " + position, status[entry.status]].filter(Boolean).join(" · ");
  }
  return <ul className="mat-changes">{changes.map(({ before, after, linked, coverage, fromPosition, toPosition }) => {
    return <li key={after.key}>
      <strong>{titles[after.kind]}{after.preset ? " · 预设" : ""}</strong>
      <span>{before && <>{caption(before, fromPosition)} → </>}<b>{caption(after, toPosition)}</b></span>
      {!!linked && <small>直接关联 {linked} 项物料，未列入物料变更的关联将保留。</small>}
      {!!coverage && <small>另有 {coverage} 项物料按全系列或子柜型关联，选料范围随目录变化。</small>}
    </li>;
  })}</ul>;
}

function EntryForm({ data, edit, preview, quick, scope, back }: {
  data: Directory; edit: Edit; preview: Preview; quick?: Launch["quick"]; scope?: ModelKind; back: () => void;
}) {
  const { task, kind, rows } = edit;
  const { entries, items } = data;
  const entry = rows[0];
  const families = entries.filter(e => e.kind === "family" && enabled(entries, e));
  const category = kind === "category";
  const affected = related(rows, items);
  const [name, setName] = useState(entry?.name ?? "");
  const [code, setCode] = useState(entry?.code ?? "");
  const [parent, setParent] = useState(edit.parent ?? entry?.parent ?? families[0]?.key ?? "");
  const [library, setLibrary] = useState<Scope>(entry?.scope ?? scope ?? "both");
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const heading = { add: "新增", edit: "编辑", merge: "合并", delete: "删除", links: "关联物料" }[task];
  const children = entries.filter(e => e.parent === entry?.key && e.status !== "deleted");
  const blocked = task === "delete" && children.length > 0;
  const transfer = task === "merge" || (task === "delete" && !!affected.length);
  const options = entries.filter(e => !rows.includes(e) && enabled(entries, e) &&
    (category ? e.kind === "category" && affected.every(i => supports(e, i.kind)) : e.kind !== "category"));
  const editing = task === "add" || task === "edit";
  const invalid = editing ? (!name.trim() || (!category && !code.trim()) ||
    (kind === "model" && !families.some(e => e.key === parent))) : (transfer && !target) || blocked;
  const visible = affected.filter(i => normalized([i.name, i.code, i.specification, priceLabels[i.kind]].join(" ")).includes(normalized(search)));
  return <div className="dir-stack">
    <div className="dir-tools">
      {!quick && <Button type="button" size="sm" variant="secondary" onClick={back}>返回列表</Button>}
      <strong>{heading}{task === "links" ? "" : titles[kind]}</strong>
      {!!rows.length && <span className="dir-sub">{rows.map(label).join("、")}</span>}
    </div>
    {editing ? <>
      {kind === "model" && <label className="mat-field">所属系列
        <select value={parent} onChange={e => setParent(e.target.value)}>
          {!families.some(e => e.key === parent) && <option value={parent} disabled>请先选择已启用的系列</option>}
          {families.map(f => <option key={f.key} value={f.key}>{label(f)}</option>)}
        </select>
      </label>}
      <div className="dir-columns">
        {!category && <label className="mat-field">{titles[kind]}编码<input value={code} maxLength={48} placeholder="与选料时的产品编码一致"
          onChange={e => setCode(e.target.value)} /></label>}
        <label className="mat-field">{titles[kind]}名称<input value={name} maxLength={category ? 60 : 64}
          placeholder={category ? "例如 资料盒、门锁" : "输入名称"} onChange={e => setName(e.target.value)} /></label>
        {category && <label className="mat-field">适用物料库
          <select value={library} onChange={e => setLibrary(e.target.value as Scope)}>
            {(Object.keys(scopes) as Scope[]).filter(s => !quick || s === "both" || s === scope).map(s =>
              <option key={s} value={s}>{scopes[s]}</option>)}
          </select>
        </label>}
      </div>
      <p>{category ? "分类可空置。改名会同步更新关联物料的用途，保留计价依据。"
        : "只维护物料选料目录。修改编码会保留旧编码映射，产品、三维模型和 CAD 工程保持原样。"}</p>
      {kind === "model" && entry && entry.parent !== parent &&
        <p className="mat-warning">更换系列后，柜型将改用新系列的全系列物料和选料规则。直接关联仍保留。</p>}
    </> : task !== "links" && <>
      {blocked ? <p className="mat-warning">该系列下有 {children.length} 个柜型。请先调整子柜型的所属系列或删除子柜型，也可以直接停用整个系列。</p>
        : <>
          {transfer && <label className="mat-field">{task === "merge" ? "合并到" : "转移关联物料至"}
            <select value={target} onChange={e => setTarget(e.target.value)}>
              <option value="" disabled>请选择{category ? "目标分类" : "目标系列或柜型"}</option>
              {options.map(e => <option key={e.key} value={e.key}>{label(e)}{e.kind === "family" ? " · 全系列" : ""}</option>)}
              {category && task !== "merge" && <option value=":clear">用途未分类</option>}
            </select>
          </label>}
          <p>仅处理目录及指定关联，保留物料和价格。有历史引用的条目将停用，可在变更记录中预览恢复。</p>
          {!!affected.length && <p>若希望保留当前关联，请返回列表选择「停用」。</p>}
        </>}
    </>}
    {task !== "links" && !blocked && <div className="dir-tools">
      <Button type="button" size="sm" disabled={invalid} onClick={() => preview(task, kind, rows,
        editing ? { name, code, parent: kind === "model" ? parent : "", scope: library }
          : target === ":clear" ? { clear: true } : { to: target })}>预览变更</Button>
    </div>}
    {entry && <>
      <div className="dir-tools">
        <strong>直接关联 {affected.length} 项</strong>
        <span>自制件 {affected.filter(i => i.kind === "accessory").length} · 采购件 {affected.filter(i => i.kind === "auxiliary").length}</span>
        {!!affected.length && <label className="mat-field"><input type="search" aria-label="搜索关联物料"
          placeholder="搜索物料、编码或规格" value={search} onChange={e => setSearch(e.target.value)}/></label>}
      </div>
      {!category && <p>仅统计直接标注，通用及按系列继承的物料不重复计入。</p>}
      {!!affected.length && !visible.length && <p>没有匹配的物料。</p>}
      <ul className="mat-changes">{visible.map(i => <li key={i.id}>
        <strong>{i.name}</strong><small>{[priceLabels[i.kind], i.code, i.specification].filter(Boolean).join(" · ")}</small>
      </li>)}</ul>
    </>}
  </div>;
}

function Rules({ entries, preview }: { entries: Entry[]; preview: Preview }) {
  const families = entries.filter(e => e.kind === "family" && enabled(entries, e));
  const [key, setKey] = useState("");
  const family = families.find(f => f.key === key) ?? families[0];
  if (!family) return <p>请先启用或新增系列。</p>;
  return <div className="dir-stack">
    <label className="mat-field">柜体系列
      <select value={family.key} onChange={e => setKey(e.target.value)}>
        {families.map(f => <option key={f.key} value={f.key}>{label(f)}</option>)}
      </select>
    </label>
    <strong>{family.name} · {family.strict ? "严格筛选" : "整理中"}</strong>
    <p>严格筛选仅允许选用适用当前柜型、所属系列或通用的物料。整理中还可以使用柜型待分类的物料。</p>
    <p>此设置同时影响两库的报价和工程选料。已保存的明细会保留，重新提交时会校验。</p>
    <div><Button type="button" size="sm" onClick={() => preview("strict", "family", [family], { enable: !family.strict })}>
      {family.strict ? "恢复整理模式" : "开启严格筛选"}</Button></div>
  </div>;
}

type Drop = { key: string; after: boolean };
type Props = {
  launch: Launch; refresh: number; busy: boolean; check: (payload: object) => void; cancel: () => void; reset: () => void;
};
export function DirectoryPanel({ launch, refresh, busy, check, cancel, reset }: Props) {
  const [tab, setTab] = useState<Tab>(launch.tab);
  const [data, setData] = useState<Directory>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("current");
  const [folded, setFolded] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState("");
  const [edit, setEdit] = useState<Edit | undefined>(launch.quick ? { task: "add", kind: launch.quick, rows: [] } : undefined);
  const [drop, setDrop] = useState<Drop>();
  const panel = useRef<HTMLFieldSetElement>(null);
  const listPosition = useRef(0);
  const { entries, items } = data ?? { entries: [], items: [] };
  const category = tab === "category";
  const chosen = entries.filter(e => selected.includes(e.key));
  const query = normalized(search);

  useEffect(() => {
    const controller = new AbortController();
    setError(""); setData(undefined); setMenu(""); setSelected([]);
    if (!launch.quick) setEdit(undefined);
    materialRequest<Directory>("directory", undefined, controller.signal).then(
      result => { if (!controller.signal.aborted) setData(result); },
      reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "目录读取失败。"); },
    );
    return () => controller.abort();
  }, [refresh, reload, launch.quick]);

  useEffect(() => {
    if (!data) return;
    const scroller = panel.current?.closest(".mat-body");
    if (scroller) scroller.scrollTop = edit ? 0 : listPosition.current;
    if (edit) panel.current?.querySelector<HTMLElement>(".mat-field input, .mat-field select")?.focus({ preventScroll: true });
  }, [data, edit]);

  function start(next?: Edit) {
    if (!next && launch.quick) { cancel(); return; }
    if (next) listPosition.current = panel.current?.closest(".mat-body")?.scrollTop ?? 0;
    reset(); setEdit(next); setMenu("");
  }
  function clearSelection() {
    setSelected([]); setMenu(""); reset();
  }
  const preview: Preview = (task, kind, rows, extra = {}) => {
    if (!data) return;
    if (!edit) listPosition.current = panel.current?.closest(".mat-body")?.scrollTop ?? 0;
    check({ action: "directory", revision: data.revision, task, kind, keys: rows.map(e => e.key), ...extra });
  };
  function matches(e: Entry) {
    const state = enabled(entries, e) ? "active" : e.status === "deleted" ? "deleted" : "disabled";
    return (filter === "current" ? state !== "deleted" : filter === state) &&
      normalized([e.code, e.name, ...e.aliases, e.key].join(" ")).includes(query);
  }
  const groups = entries.filter(e => e.kind === (category ? "category" : "family")).map(e => {
    const children = category ? [] : entries.filter(c => c.parent === e.key && (matches(c) ||
      (query && matches(e) && filter === "current" && c.status !== "deleted")));
    return { entry: e, children };
  }).filter(g => matches(g.entry) || g.children.length > 0);
  const activeParents = entries.filter(e => e.kind === "family" && enabled(entries, e));

  function renderRow(entry: Entry, expandable: boolean, contextOnly = false) {
    const { key, kind, name, pinned } = entry;
    const deleted = entry.status === "deleted";
    const active = enabled(entries, entry);
    const inherited = !active && entry.status === "active";
    const checked = selected.includes(key);
    const open = query || contextOnly ? true : !folded.includes(key);
    const links = related([entry], items);
    const made = links.filter(i => i.kind === "accessory").length;
    const siblings = entries.filter(e => e.kind === kind && e.parent === entry.parent &&
      e.pinned === pinned && e.status !== "deleted");
    const index = siblings.indexOf(entry);
    const sortable = !contextOnly && !deleted && siblings.length > 1 && !query && filter === "current";
    const move = (direction: number) => preview("order", kind, [entry], { anchor: siblings[index + direction].key, after: direction > 0 });
    function destination(x: number, y: number): Drop | undefined {
      const node = document.elementFromPoint(x, y)?.closest<HTMLElement>(".dir-item");
      const target = node?.dataset.key;
      if (!node || !target || !panel.current?.contains(node) || target === key || !siblings.some(e => e.key === target)) return;
      const rect = node.getBoundingClientRect();
      const after = y > rect.y + rect.height / 2;
      const offset = siblings.findIndex(e => e.key === target);
      if (offset === index + (after ? -1 : 1)) return;
      return { key: target, after };
    }
    const info = kind === "category" ? scopes[entry.scope] : entry.code !== name ? entry.code : "";
    const canEnable = !entry.parent || activeParents.some(f => f.key === entry.parent);
    return <div key={key} className="dir-item" data-child={!!entry.parent} data-checked={checked}
      data-drop={drop?.key === key ? (drop.after ? "after" : "before") : undefined}
      data-key={key}>
      <div className="dir-row">
        <span className="dir-grip" data-sortable={sortable} aria-hidden="true"
          title={sortable ? "拖动调整同级顺序，也可以在更多操作中上移或下移" : undefined}
          onPointerDown={event => {
            if (!sortable || !event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const scroller = panel.current?.closest(".mat-body");
            if (scroller) {
              const box = scroller.getBoundingClientRect();
              if (event.clientY < box.top + 26) scroller.scrollBy(0, -14);
              if (event.clientY > box.bottom - 26) scroller.scrollBy(0, 14);
            }
            setDrop(destination(event.clientX, event.clientY));
          }}
          onPointerUp={event => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const dest = destination(event.clientX, event.clientY);
            event.currentTarget.releasePointerCapture(event.pointerId);
            setDrop(undefined);
            if (dest) preview("order", kind, [entry], { anchor: dest.key, after: dest.after });
          }}
          onLostPointerCapture={() => setDrop(undefined)}>
          {sortable && <GripVertical size={16} />}
        </span>
        <input type="checkbox" checked={checked} aria-label={"选择" + label(entry)}
          disabled={contextOnly || (!!chosen.length && chosen[0].kind !== kind)}
          onChange={() => { reset(); setSelected(checked ? selected.filter(k => k !== key) : [...selected, key]); }} />
        {expandable ? <button type="button" className="dir-icon" disabled={!!query || contextOnly} aria-label={(open ? "折叠" : "展开") + name}
          aria-expanded={open} onClick={() => setFolded(open ? [...folded, key] : folded.filter(k => k !== key))}>
          <ChevronDown size={16} /></button> : <span className="dir-indent" />}
        <div className="dir-name">
          {pinned && <Pin size={14} aria-label="已置顶"/>}
          <strong>{name}</strong>
          {info && <small>{info}</small>}
          {!active && <span>{inherited ? "随系列停用" : status[entry.status]}</span>}
        </div>
        <button className="dir-count" type="button" aria-label={label(entry) + " 关联物料 自制件 " + made + " 采购件 " + (links.length - made)}
          onClick={() => start({ task: "links", kind, rows: [entry] })}>
          自制件 {made} · 采购件 {links.length - made}
        </button>
        {contextOnly ? <small>所属系列</small> : deleted ? <Button type="button" size="sm" variant="secondary" disabled={!canEnable}
          onClick={() => preview("enable", kind, [entry])}>恢复</Button> :
          <Button type="button" size="sm" variant="ghost" aria-label={"编辑" + label(entry)}
            onClick={() => start({ task: "edit", kind, rows: [entry] })}>编辑</Button>}
        {contextOnly || deleted ? <span className="dir-indent" /> : <button className="dir-icon" type="button" title="更多操作" aria-expanded={menu === key}
          aria-label={label(entry) + " 更多操作"} onClick={() => { reset(); setMenu(menu === key ? "" : key); }}>
          <Ellipsis size={18}/></button>}
      </div>
      {menu === key && <div className="dir-extra">
        {kind === "family" && active && <Button type="button" size="sm" variant="secondary"
          onClick={() => start({ task: "add", kind: "model", rows: [], parent: key })}>新增子柜型</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={() => preview(pinned ? "unpin" : "pin", kind, [entry])}>
          {pinned ? "取消置顶" : "置顶"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!sortable || index <= 0} onClick={() => move(-1)}>上移</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!sortable || index >= siblings.length - 1} onClick={() => move(1)}>下移</Button>
        {category && <Button type="button" size="sm" variant="ghost" onClick={() => start({ task: "merge", kind, rows: [entry] })}>合并到</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={!canEnable} onClick={() => preview(active ? "disable" : "enable", kind, [entry])}>
          {active ? "停用" : "启用"}</Button>
        <Button type="button" size="sm" variant="ghost" className="dir-remove" onClick={() => start({ task: "delete", kind, rows: [entry] })}>删除</Button>
      </div>}
    </div>;
  }

  return <fieldset className="dir-stack dir-panel" ref={panel} disabled={busy}>
    {!launch.quick && !edit && <div className="mat-actions" role="group" aria-label="目录类型">
      {(Object.keys(tabs) as Tab[]).map(t => <Button key={t} size="sm" type="button" variant={tab === t ? "primary" : "ghost"}
        aria-pressed={tab === t} onClick={() => {
          setTab(t); setSearch(""); setFilter("current"); clearSelection(); listPosition.current = 0;
        }}>{tabs[t]}</Button>)}
    </div>}
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">正在读取目录…</p> :
      edit ? <EntryForm data={data} edit={edit} preview={preview} quick={launch.quick} scope={launch.scope} back={() => start()} /> :
      tab === "strict" ? <Rules entries={entries} preview={preview}/> : <>
        <div className="dir-tools">
          <label className="mat-field"><input type="search" aria-label="搜索目录" placeholder={category ? "搜索分类" : "搜索系列、柜型或编码"}
            value={search} onChange={e => { setSearch(e.target.value); clearSelection(); }} /></label>
          <label className="mat-field"><select aria-label="目录状态" value={filter}
            onChange={e => { setFilter(e.target.value); clearSelection(); }}>
            <option value="current">全部状态</option><option value="active">已启用</option>
            <option value="disabled">已停用</option><option value="deleted">已删除</option>
          </select></label>
          {!category && <Button type="button" size="sm" variant="secondary"
            onClick={() => start({ task: "add", kind: "family", rows: [] })}>新增系列</Button>}
          <Button type="button" size="sm" disabled={!category && !activeParents.length}
            onClick={() => start({ task: "add", kind: category ? "category" : "model", rows: [] })}>
            <Plus size={15} aria-hidden="true"/>{category ? "新增分类" : "新增柜型"}</Button>
        </div>
        {!!chosen.length ? <div className="mat-actions dir-batch">
          <strong>已选 {chosen.length} 个{titles[chosen[0].kind]}</strong>
          <Button type="button" size="sm" variant="ghost" onClick={clearSelection}>清空</Button>
          {chosen.some(e => e.status !== "active") && <Button type="button" size="sm" variant="secondary"
            disabled={chosen.some(e => e.parent && !activeParents.some(p => p.key === e.parent))} onClick={() =>
            preview("enable", chosen[0].kind, chosen.filter(e => e.status !== "active"))}>{filter === "deleted" ? "批量恢复" : "批量启用"}</Button>}
          {chosen.some(e => enabled(entries, e)) && <Button type="button" size="sm" variant="secondary" onClick={() =>
            preview("disable", chosen[0].kind, chosen.filter(e => enabled(entries, e)))}>批量停用</Button>}
          {chosen.some(e => e.parent && !activeParents.some(p => p.key === e.parent)) && <span>请先启用所属系列。</span>}
          {category && filter !== "deleted" && <Button type="button" size="sm"
            onClick={() => start({ task: "merge", kind: "category", rows: chosen })}>合并到</Button>}
        </div> : <p className="dir-hint">{category ? "分类可单库使用或两库共用。勾选多个分类可合并。" :
          "展开系列查看子柜型。拖动可调整同级顺序。"}点击数量查看直接关联的物料。</p>}
        {groups.length ? <div className="dir-list">
          {groups.map(({ entry, children }) => <div className="dir-group" key={entry.key}>
            {renderRow(entry, !!children.length, !matches(entry))}
            {(query || !matches(entry) || !folded.includes(entry.key)) && children.map(e => renderRow(e, false))}
          </div>)}
        </div> : <p>{!category || query || filter !== "current" ? "没有匹配的目录项。" : "尚无用途分类，可先新增分类，再批量指定物料。"}</p>}
      </>}
    <div><Button type="button" size="sm" variant="ghost"
      onClick={() => { reset(); setReload(n => n + 1); }}>刷新目录</Button></div>
  </fieldset>;
}
