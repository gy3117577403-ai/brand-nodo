import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { useIsPresent } from "motion/react";
import { ArrowDown, ArrowRight, ArrowUp, CirclePause, CirclePlay, Factory, Merge, Pencil, Pin, PinOff, ShoppingCart, X } from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { materialRequest, PriceRequestError } from "./price-library-api";
import type { Entry, Item } from "./material-directory";
import type { Proposal } from "./material-management";
import { MaterialSpecs } from "./material-category-specs";
import { unassigned } from "./material-category-tree";
import "./material-category-inspector.css";

export type Inspection = { id: string } | { keys: string[]; merge?: boolean };
export type InspectorBridge = {
  inspectorBack: Ref<(escape: boolean) => boolean>;
  commit: (proposal: Proposal) => Promise<void>;
  setBusy: (busy: boolean) => void;
};
type Props = InspectorBridge & {
  rows: Entry[]; item?: Item; entries: Entry[]; linked: Item[]; revision: string;
  busy: boolean; merging: boolean; above?: Entry; below?: Entry;
  lock: (locked: boolean) => void; close: () => void; remove: () => void;
  saved: (destination?: string) => void;
};
const scopes = { accessory: "自制件", auxiliary: "采购件", both: "两库共用" };
const tasks = { edit: "编辑分类", merge: "合并分类", category: "修改分类", disable: "停用分类", enable: "启用分类",
  pin: "置顶", unpin: "取消置顶", order: "调整顺序" };
type Task = keyof typeof tasks;
const clearKey = ":clear";
const norm = (value: string) => value.normalize("NFKC").trim().toLowerCase();
const state = {active:"已启用", disabled:"已停用", deleted:"已删除"};
const categoryName = (name?: string | null) => name || "未分类";

function Impact({proposal: {plan}, task, destination}: {proposal: Proposal; task: Task; destination?: Entry}) {
  const moved = plan.changes[0];
  return <div className="ci-impact">
    {task === "category" && moved && <div className="ci-route">
      <span>{categoryName(moved.before.category ?? moved.originalCategory)}</span><ArrowRight size={15}/>
      <strong>{categoryName(moved.after.category)}</strong>
    </div>}
    {task === "merge" && <div className="ci-route"><span>合并到</span><ArrowRight size={15}/><strong>{destination?.name}</strong></div>}
    {plan.directory.map(({before, after, linked, fromPosition, toPosition}) =>
      <div key={after.key} className="ci-delta">
        <strong>{before?.name ?? after.name}</strong>
        {before?.name !== after.name && <span>更名为「{after.name}」</span>}
        {before && before.scope !== after.scope && <span>{scopes[before.scope]} → {scopes[after.scope]}</span>}
        {before && before.status !== after.status && <span>{state[before.status]} → {state[after.status]}</span>}
        {before && before.pinned !== after.pinned && <span>{after.pinned ? "置顶" : "取消置顶"}</span>}
        {fromPosition && toPosition && <span>第 {fromPosition} 位 → 第 {toPosition} 位</span>}
        {(task === "disable" || task === "enable") && <span>保留 {linked ?? 0} 项物料的原分类</span>}
      </div>)}
    {task === "merge" && plan.directory.some(d => d.after.status === "disabled") &&
      <p>有历史引用的原分类将停用并保留。</p>}
    {task !== "category" && !!plan.changes.length && <details className="ci-affected">
      <summary>{task === "merge" ? "转移" : "同步更新"} {plan.changes.length} 项物料</summary>
      <ul>{plan.changes.map(c => <li key={c.id}>{[c.name,c.specification,c.code].filter(Boolean).join(" · ")}</li>)}</ul>
    </details>}
  </div>;
}

export function CategoryInspector({entries, item, rows, revision, linked, above, below, merging, inspectorBack,
  busy, setBusy, lock, commit, close, saved, remove}: Props) {
  const root = useRef<HTMLElement>(null);
  const entry = rows[0];
  const [task, setTask] = useState<Task | undefined>(merging ? "merge" : undefined);
  const [target, choose] = useState("");
  const [name, rename] = useState(entry?.name ?? "");
  const [scope, setScope] = useState(entry?.scope ?? "both");
  const [proposal, setProposal] = useState<Proposal>();
  const [error, setError] = useState("");
  const categories = entries.filter(e => e.kind === "category");
  const current = item && categories.find(e => norm(e.name) === norm(item.category));
  const destination = categories.find(e => e.key === target);
  const sources = item ? [item] : linked;
  const compatible = (value: Entry["scope"]) => value === "both" || sources.every(i => i.kind === value);
  const options = categories.filter(e => e.status === "active" && compatible(e.scope) &&
    !rows.includes(e) && e !== current).map(e => ({value:e.key, label:e.name}));
  if (item?.category) options.push({value:clearKey, label:"移至未分类"});
  const self = linked.filter(i => i.kind === "accessory").length;
  const edit = task === "edit";
  const transfer = task === "merge" || task === "category";
  const canPreview = transfer ? options.some(o => o.value === target)
    : edit && !!name.trim() && (name.trim() !== entry.name || scope !== entry.scope);
  const title = task ? (proposal ? "确认" : "") + tasks[task] : item ? "物料详情" : "分类管理";
  const present = useIsPresent();
  const working = present && !!task;
  useLayoutEffect(() => {
    lock(working);
    return () => lock(false);
  }, [working, lock]);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    node.scrollTop = 0;
    const focus = node.querySelector<HTMLElement>(proposal ? ".ci-title" : edit ? "input" : transfer ? "[role=combobox]" : ".ci-title");
    focus?.focus({preventScroll:true});
  }, [task, proposal, edit, transfer]);

  function cancel() {
    setError("");
    if (proposal && (edit || transfer)) { setProposal(undefined); return; }
    if (!task || merging) { close(); return; }
    setTask(undefined); setProposal(undefined); choose("");
    rename(entry?.name ?? ""); setScope(entry?.scope ?? "both");
  }
  useImperativeHandle(inspectorBack, () => escape => {
    if (!present || (!escape && !task)) return false;
    if (!busy) cancel();
    return true;
  });

  async function execute(next: Task, extra: object = {}) {
    if (busy) return;
    const input = item
      ? { action:"category", ids:[item.id], existingOnly:true, clear:target === clearKey, category:destination?.name ?? "" }
      : { action:"directory", kind:"category", revision, keys:rows.map(e => e.key), task:next, ...extra };
    setBusy(true); setError("");
    try {
      if (proposal) {
        await commit(proposal);
        saved(item ? destination?.key ?? unassigned : next === "merge" ? destination?.key : entry.key);
        return;
      }
      const plan = await materialRequest<Proposal["plan"]>("preview", input);
      if (item) {
        const change = plan.changes[0];
        if (plan.changes.length !== 1 || change?.id !== item.id || change.before.kind !== item.kind ||
            change.before.version !== item.version || (change.before.category ?? change.originalCategory) !== item.category ||
            change.after.category !== (destination?.name ?? "")) {
          throw new Error("物料已更新，请取消并刷新目录。");
        }
      }
      setTask(next); setProposal({plan, input});
    } catch (reason) {
      // An outdated plan can no longer be submitted. Keep the draft for review.
      if (proposal && reason instanceof PriceRequestError && reason.status === 409) {
        setProposal(undefined);
        if (!edit && !transfer) setTask(undefined);
      }
      setError(reason instanceof Error ? reason.message : "操作未完成，请检查连接后重试。");
    } finally { setBusy(false); }
  }

  return <aside className="cm-inspector" inert={!present} aria-label={title} ref={root} aria-busy={busy}>
    <header>
      <h3 className="ci-title" tabIndex={-1}>{title}</h3>
      <button className="dir-icon" type="button" aria-label={task ? "取消操作" : "收起详情"} onClick={cancel}><X size={16}/></button>
    </header>
    <div className="ci-body" key={title}>
      {(!proposal || item) && <div className="ci-identity">
        <strong>{item?.name ?? rows.map(e => e.name).join("、")}</strong>
        {item ? <span data-kind={item.kind}>{scopes[item.kind]}</span>
          : rows.length === 1 && <span data-kind={entry.status}>{state[entry.status]}</span>}
      </div>}
      {item && <MaterialSpecs key={item.id} item={item} entries={entries}
        compact={!!task} onEdit={task ? undefined : () => setTask("category")}/>}
      {!item && !proposal && <>
        {!task && <dl><div><dt>适用物料库</dt><dd>{scopes[entry.scope]}</dd></div></dl>}
        <div className="ci-totals">
          <span data-kind="accessory"><Factory size={14}/>自制件<b>{self}</b></span>
          <span data-kind="auxiliary"><ShoppingCart size={14}/>采购件<b>{linked.length - self}</b></span>
        </div>
      </>}
      {task && proposal ? <Impact proposal={proposal} task={task} destination={destination}/>
      : transfer ? (options.length ? <Select label={item ? "新分类" : "合并到"} value={target} placeholder="选择分类"
          popupClassName="arc-workbench-theme ci-popup" options={options} onValueChange={v => { choose(v); setError(""); }}/>
        : <p>没有适用于{item ? "此物料" : "全部关联物料"}的其他启用分类。</p>)
      : edit ? <>
        <Input label="分类名称" maxLength={60} value={name} onChange={e => { rename(e.target.value); setError(""); }}/>
        <Select label="适用物料库" popupClassName="arc-workbench-theme ci-popup" value={scope} onValueChange={v => {setScope(v as Entry["scope"]); setError("");}}
          options={Object.entries(scopes).map(([value,label]) => ({value,label,disabled:!compatible(value as Entry["scope"])}))}/>
        {linked.length > 0 && <p>适用范围需覆盖全部关联物料。</p>}
      </> : item ? null
      : <div className="ci-actions">
        <Button type="button" variant="secondary" size="sm" onClick={() => setTask("edit")}><Pencil size={14}/>编辑分类</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setTask("merge")}><Merge size={14}/>合并分类</Button>
        {entry.status === "active"
          ? <Button type="button" variant="secondary" size="sm" onClick={() => execute("disable")}><CirclePause size={14}/>停用分类</Button>
          : <Button type="button" variant="secondary" size="sm" onClick={() => execute("enable")}><CirclePlay size={14}/>启用分类</Button>}
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => execute(entry.pinned ? "unpin" : "pin")}>
            {entry.pinned ? <><PinOff size={13}/>取消置顶</> : <><Pin size={13}/>置顶</>}</Button>
          <Button type="button" variant="ghost" size="sm" disabled={!above} onClick={() => execute("order",{anchor:above?.key,after:false})}><ArrowUp size={13}/>上移</Button>
          <Button type="button" variant="ghost" size="sm" disabled={!below} onClick={() => execute("order",{anchor:below?.key,after:true})}><ArrowDown size={13}/>下移</Button>
          <Button type="button" variant="ghost" size="sm" className="dir-remove" onClick={remove}>删除</Button>
        </div>
      </div>}
      {error && <p className="mat-warning" role="alert">{error}</p>}
      {task && <div className="ci-footer">
        <Button type="button" size="sm" variant="secondary" onClick={cancel}>{proposal && (edit || transfer) ? "返回修改" : "取消"}</Button>
        <Button type="button" size="sm" className="ci-main" disabled={busy || (!proposal && !canPreview)}
          onClick={() => execute(task, edit ? {name:name.trim(),scope} : {to:target})}>
          {busy ? (proposal ? "保存中…" : "核对中…") : proposal ? "确认变更" : "预览变更"}
        </Button>
      </div>}
    </div>
  </aside>;
}
