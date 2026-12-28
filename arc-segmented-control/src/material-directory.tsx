import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { Check, ChevronDown, Ellipsis, GitCompareArrows, Factory, Folder, FolderOpen, GripVertical, Maximize2, Minimize2, Pencil, Pin, Plus, RefreshCw, ShoppingCart } from "lucide-react";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Input } from "./arc/input/input";
import { SearchField } from "./arc/search-field/search-field";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Select } from "./arc/select/select";
import { motionTokens } from "./arc/motion-tokens";
import { materialRequest, PriceRequestError, type ModelKind } from "./price-library-api";
import { directoryTotals, isAeDoor } from "./material-zone";
import { recent, refreshSnapshot } from "./workspace-snapshot";
import { CategoryBranch, CategoryMap, categoryBranches, type Branch, type BranchModes } from "./material-category-tree";
import { CategoryInspector, type Inspection, type InspectorBridge } from "./material-category-inspector";
import { CategoryReview } from "./material-category-review";
import { attachmentCategories } from "./attachment-categories";
import type { PriceRecord } from "./price-library-api";
import "./material-directory.css";

type Scope = ModelKind | "both";
type Kind = "family" | "model" | "category";
type Tab = keyof typeof tabs;
export type Entry = {
  key: string; kind: Kind; name: string; code: string; parent: string; aliases: string[];
  scope: Scope; status: "active" | "disabled" | "deleted"; preset: boolean; pinned: boolean; rank: number; strict: boolean; version: number;
};
export type Item = {
  id: string; name: string; code: string; specification: string; kind: ModelKind; targets: string[]; category: string; version: number;
};
type DirectoryData = { entries: Entry[]; items: Item[]; revision: string };
type Directory = DirectoryData & { totals: ReturnType<typeof directoryTotals> };
const snapshotKey = "material-directory";
async function readDirectory(signal: AbortSignal): Promise<Directory> {
  const data = await materialRequest<DirectoryData>("directory", undefined, signal);
  return { ...data, totals: directoryTotals(data.entries, data.items) };
}
export type DirectoryEdit = { task: "add" | "edit" | "delete"; kind: Kind; rows: Entry[]; parent?: string };
type Preview = (task: string, kind: Kind, rows: Entry[], extra?: object) => void;
export type Launch = { tab: Tab; quick?: "model" | "category"; scope?: ModelKind };
export type DirectoryChange = { before: Entry | null; after: Entry; linked?: number; coverage?: number; fromPosition?: number; toPosition?: number };
export type CabinetRemoval = {
  entry: Entry; revision: string; children: string[]; linked: Item[];
  options: {value: string; label: string}[]; trigger: HTMLButtonElement;
};

const tabs = { family: "柜型管理", category: "附件分类" };
const titles = { family: "系列", model: "柜型", category: "分类" };
const scopes = { accessory: "自制件", auxiliary: "采购件", both: "两库共用" };
const status = { active: "已启用", disabled: "已停用", deleted: "已删除" };
const choices = (options: Record<string, string>) => Object.entries(options).map(([value, label]) => ({value, label}));
export const quickEdit = (launch?: Launch): DirectoryEdit | undefined =>
  launch?.quick ? { task: "add", kind: launch.quick, rows: [] } : undefined;
export const editTitle = ({task, kind}: DirectoryEdit) =>
  ({ add: "新增", edit: "编辑", delete: "删除" })[task] + titles[kind];
const normalized = (text: string) => text.normalize("NFKC").trim().toLowerCase();
const nameOnly = (e: Entry) => isAeDoor(e.key) || (e.key === "AE" && e.name.includes(e.code));
const label = (e: Entry) => !e.code || e.name === e.code || nameOnly(e) ? e.name : e.code + " · " + e.name;
const enabled = (entries: Entry[], e: Entry) => e.status === "active" &&
  (!e.parent || entries.some(p => p.key === e.parent && p.status === "active"));
// Transfers and deletions affect explicit links only, never inherited or universal records.
const directLinks = (rows: Entry[], items: Item[]) => items.filter(i => rows.some(e => e.kind === "category"
  ? normalized(i.category) === normalized(e.name) : i.targets.includes(e.key)));
const supports = (entry: Entry, kind: ModelKind) => entry.scope === "both" || entry.scope === kind;

export function DirectoryChanges({ changes, fieldsOnly }: { changes?: DirectoryChange[]; fieldsOnly?: boolean }) {
  if (!changes?.length) return null;
  if (fieldsOnly && changes.length === 1) {
    const {before, after} = changes[0];
    const title = titles[after.kind];
    const fields = [
      {label: title + "编码", old: before?.code, value: after.code},
      {label: title + "名称", old: before?.name, value: after.name},
      {label: "所属系列", old: before?.parent, value: after.parent},
      {label: "适用物料库", old: before && scopes[before.scope], value: after.kind === "category" ? scopes[after.scope] : ""}
    ];
    return <dl className="dir-diff">
      {fields.filter(f => f.value && f.value !== f.old).map(f => <div key={f.label}>
        <dt>{f.label}</dt>
        <dd>{f.old && <><span>{f.old}</span> → </>}<strong>{f.value}</strong></dd>
      </div>)}
    </dl>;
  }
  function caption(entry: Entry, position?: number, showFilter = false) {
    return [label(entry), entry.kind === "category" ? scopes[entry.scope] : entry.parent && "所属系列 " + entry.parent,
      showFilter && (entry.strict ? "严格筛选" : "整理中"), entry.pinned && "置顶",
      position && "顺序 " + position, status[entry.status]].filter(Boolean).join(" · ");
  }
  return <ul className="mat-changes">{changes.map(({ before, after, linked, coverage, fromPosition, toPosition }) => {
    // Preserve the before/after distinction when reviewing a historical filter change.
    const filterChanged = after.kind === "family" && !!before && before.strict !== after.strict;
    return <li key={after.key}>
      <strong>{titles[after.kind]}{after.preset ? " · 预设" : ""}</strong>
      <span>{before && <>{caption(before, fromPosition, filterChanged)} → </>}<b>{caption(after, toPosition, filterChanged)}</b></span>
      {!!linked && <small>直接关联 {linked} 项物料，未列入物料变更的关联将保留。</small>}
      {!!coverage && <small>另有 {coverage} 项物料按全系列或子柜型关联，选料范围随目录变化。</small>}
    </li>;
  })}</ul>;
}

function EntryForm({ data, edit, preview, quick, scope, back, busy }: {
  data: Directory; edit: DirectoryEdit; preview: Preview; quick?: Launch["quick"]; scope?: ModelKind; back: () => void; busy: boolean;
}) {
  const { task, kind, rows } = edit;
  const { entries, items } = data;
  const entry = rows[0];
  const families = entries.filter(e => e.kind === "family" && enabled(entries, e));
  const category = kind === "category";
  const editing = task === "add" || task === "edit";
  const [name, setName] = useState(entry?.name ?? "");
  const [code, setCode] = useState(entry?.code ?? "");
  const [parent, setParent] = useState(edit.parent ?? entry?.parent ?? families[0]?.key ?? "");
  const [library, setLibrary] = useState<Scope>(entry?.scope ?? scope ?? "both");
  const [target, setTarget] = useState("");
  // Cabinet removal has a dedicated dialog. Only category deletion transfers material here.
  const affected = editing ? [] : directLinks(rows, items);
  const transfer = task === "delete" && !!affected.length;
  const options = transfer ? entries.filter(e => e.kind === "category" && !rows.some(r => r.key === e.key) &&
    enabled(entries, e) && affected.every(i => supports(e, i.kind))).map(e => ({value:e.key, label:e.name})) : [];
  if (task === "delete") options.push({value:":clear", label:"用途未分类"});
  const validParent = families.some(e => e.key === parent);
  const unchanged = entry && name.trim() === entry.name && code.trim() === entry.code &&
    (kind !== "model" || parent === entry.parent) && (!category || library === entry.scope);
  const invalid = editing ? (unchanged || !name.trim() || (!category && !code.trim()) ||
    (kind === "model" && !validParent)) : transfer && !target;
  return <div className="dir-form">
    {editing ? <>
      {kind === "model" && <Select popupClassName="arc-workbench-theme" label="所属系列" value={validParent ? parent : ""} onValueChange={setParent}
        options={families.map(f => ({ value: f.key, label: label(f) }))} placeholder="选择系列" />}
      <div className="dir-columns">
        {!category && <Input label={titles[kind] + "编码"} value={code} maxLength={48} onChange={e => setCode(e.target.value)} />}
        <Input label={titles[kind] + "名称"} value={name} maxLength={category ? 60 : 64} onChange={e => setName(e.target.value)} />
        {category && <Select popupClassName="arc-workbench-theme" label="适用物料库" value={library} onValueChange={v => setLibrary(v as Scope)}
          options={choices(scopes).filter(o => !quick || o.value === "both" || o.value === scope)} />}
      </div>
      {kind === "model" && entry && entry.parent !== parent &&
        <p className="mat-warning">更换系列后，可选物料范围会随之变化。</p>}
    </> : <>
      <strong>{rows.map(label).join("、")}</strong>
      {transfer && <Select popupClassName="arc-workbench-theme" label="转移物料至" placeholder="选择分类"
        value={target} onValueChange={setTarget} options={options} />}
    </>}
    <div className="dir-form-actions">
      <Button type="button" size="sm" variant="secondary" onClick={back}>取消</Button>
      <Button type="button" size="sm" disabled={invalid || busy} onClick={() => preview(task, kind, rows,
        editing ? { name, code, parent: kind === "model" ? parent : "", scope: library }
          : target === ":clear" ? { clear: true } : { to: target })}>{busy ? "核对中…" : "预览变更"}</Button>
    </div>
  </div>;
}

// The selected segment responds immediately. Let React interrupt an expensive tree
// render if the operator continues straight to the next tab.
function DirectoryTabs({initial, locked, change}: {initial: Tab; locked: boolean; change: (value: Tab) => void}) {
  const [value, select] = useState(initial);
  return <SegmentedControl label="目录类型" className="dir-tabs" value={value}
    options={choices(tabs).map(o => ({...o, disabled:locked}))}
    onValueChange={next => {
      if (value === next || locked) return;
      select(next as Tab);
      startTransition(() => change(next as Tab));
    }}/>;
}

type Drop = { key: string; after: boolean };
// Match Arc Accordion's non-overshooting height spring while keeping the row's
// checkbox, drag handle and independent actions outside the disclosure trigger.
function Disclosure({ children, actions = false }: { children: ReactNode; actions?: boolean }) {
  const present = useIsPresent();
  // Read again on each presence change, including a preference switch in an open dialog.
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const node = useRef<HTMLDivElement>(null);
  return <motion.div className={actions ? "dir-options" : "dir-children"} ref={node} inert={!present}
    initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
    transition={reduced ? { duration: 0 } : {
      height: motionTokens.spring.smooth,
      opacity: { duration: motionTokens.duration.fast, ease: [...motionTokens.ease.standard] },
    }}
    onAnimationComplete={() => {
      if (actions && present && node.current) {
        node.current.scrollIntoView({ block: "nearest", behavior: reduced ? "instant" : "smooth" });
      }
    }}>{children}</motion.div>;
}

type Props = InspectorBridge & {
  libraryItems: PriceRecord[];
  launch: Launch; refresh: number; busy: boolean; check: (payload: object) => void; cancel: () => void; reset: () => void;
  remove: (job: CabinetRemoval) => void;
  edit?: DirectoryEdit; setEdit: (next?: DirectoryEdit) => void;
  closeLabel: string; notice: string;
};
export function DirectoryPanel({ launch, libraryItems, refresh, busy, check, cancel, reset, remove, edit, setEdit, closeLabel, notice, ...bridge }: Props) {
  const [tab, setTab] = useState<Tab>(launch.tab);
  const [motionPreference] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  const [reduced, setReduced] = useState(motionPreference.matches);
  useEffect(() => {
    const update = () => setReduced(motionPreference.matches);
    motionPreference.addEventListener("change", update);
    return () => motionPreference.removeEventListener("change", update);
  }, [motionPreference]);
  const [data, setData] = useState(() => recent<Directory>(snapshotKey));
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [changed, markChanged] = useState<Set<string>>();
  const request = useRef({ refresh, reload });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(launch.tab === "family" ? "active" : "current");
  const [folded, setFolded] = useState<string[]>([]);
  const [modes, setModes] = useState<BranchModes>({});
  const [searchModes, setSearchModes] = useState<BranchModes>({});
  const [inspection, setInspection] = useState<Inspection>();
  const [syncing, setSyncing] = useState(false);
  const [locked, lock] = useState(false);
  const follow = useRef<{revision: string; key: string; id?: string} | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const reviewPosition = useRef(0);
  const [wide, setWide] = useState(false);
  const beforeSearch = useRef(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState("");
  const [drop, setDrop] = useState<Drop>();
  const panel = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listPosition = useRef(0);
  const editOrigin = useRef("");
  const category = tab === "category";
  // The directory endpoint also contains the other library and supplies. Scope
  // only the category view. Cabinet coverage and change previews remain global.
  const { entries, items } = useMemo(() => {
    if (!data) return { entries: [], items: [] };
    if (!category || !launch.scope) return data;
    const ids = new Set(libraryItems.filter(i => !i.supplySource).map(i => i.id));
    const parts = data.items.filter(i => i.kind === launch.scope && ids.has(i.id));
    const names = new Set(attachmentCategories(data.entries.filter(e => e.kind === "category"),
      [launch.scope], parts.map(i => i.category)));
    return { items: parts, entries: data.entries.filter(e => e.kind !== "category" || names.has(e.name)) };
  }, [category, data, launch.scope, libraryItems]);
  const review = category && reviewing;
  function returnFromReview() {
    setReviewing(false);
    requestAnimationFrame(() => {
      if (list.current) list.current.scrollTop = reviewPosition.current;
      panel.current?.querySelector<HTMLElement>(".cr-launch")?.focus({preventScroll:true});
    });
  }
  const chosen = entries.filter(e => selected.includes(e.key));
  const query = normalized(search);
  const branches = useMemo(() => category && !review ? categoryBranches(entries, items, filter, query) : [],
    [category, review, entries, items, filter, query]);
  const viewModes = query ? searchModes : modes;
  const setViewModes = query ? setSearchModes : setModes;
  const allClosed = branches.every(b => !b.leaves.length || viewModes[b.key] === "closed");
  const inspectedItem = inspection && "id" in inspection ? items.find(i => i.id === inspection.id) : undefined;
  const inspectedRows = inspection && "keys" in inspection ? entries.filter(e => inspection.keys.includes(e.key)) : [];
  const owner = inspectedRows[0];
  const highlighted = inspectedItem?.id ?? "";
  const inspecting = !!(owner || inspectedItem);
  const sorting = (entry: Entry, contextOnly = false) => {
    const siblings = entries.filter(e => e.kind === entry.kind && e.parent === entry.parent &&
      e.pinned === entry.pinned && e.status !== "deleted");
    const sortable = !contextOnly && entry.status !== "deleted" && siblings.length > 1 && !query &&
      (filter === "current" || (filter === "active" && siblings.every(e => enabled(entries,e))));
    return { siblings, sortable, index:siblings.indexOf(entry) };
  };
  const order = owner && sorting(owner);
  // Measure once before toggling the aside. Slide columns to their new aligned
  // positions, without animating layout or crossing rows on smaller screens.
  const previousColumns = useRef(new Map<HTMLElement, number>());
  function inspect(next?: Inspection) {
    const positions = previousColumns.current;
    positions.clear();
    if (category && !!next !== inspecting && !motionPreference.matches) {
      list.current?.querySelectorAll<HTMLElement>(".cm-forest > *").forEach(node => positions.set(node, node.offsetLeft));
    }
    setInspection(next);
  }
  useLayoutEffect(() => {
    const positions = previousColumns.current;
    if (!positions.size || !list.current) return;
    const first = positions.keys().next().value;
    const changed = Array.from(positions, ([node, left]) => ({node, left, now:node.offsetLeft}));
    positions.clear();
    if (!first?.isConnected) return;
    if (changed.some(p => (p.left === first.offsetLeft) !== (p.now === first.offsetLeft))) {
      list.current.animate([{opacity:.65}, {opacity:1}], {duration:150});
      return;
    }
    for (const {node,left,now} of changed) {
      if (left !== now) node.animate([{translate:left - now + "px 0"}, {translate:"0 0"}],
        {duration:200, easing:"cubic-bezier(" + motionTokens.ease.standard.join(",") + ")"});
    }
  }, [inspecting]);
  function inspectionTrigger() {
    return list.current?.querySelector<HTMLElement>('.cm-leaf[data-picked="true"] button, .cm-label .dir-more[aria-expanded="true"]')
      ?? panel.current?.querySelector<HTMLElement>(".dir-batch button:last-child");
  }
  function closeInspector() {
    const trigger = inspectionTrigger();
    inspect(undefined);
    requestAnimationFrame(() => {
      if (trigger?.isConnected) {
        trigger.focus({preventScroll:true});
        trigger.scrollIntoView({block:"nearest", behavior:"instant"});
      }
    });
  }
  // Searches reset the scroll before the more specific saved-item position is restored.
  useLayoutEffect(() => {
    if (category && list.current) list.current.scrollTop = query ? 0 : beforeSearch.current;
  }, [category, query, filter]);
  // Keep the selected branch in view after the grid reflows or a save moves the material.
  useLayoutEffect(() => {
    if (!category || !list.current || edit) return;
    const jump = follow.current;
    if (jump && data?.revision === jump.revision) return;
    const node = jump
      ? list.current.querySelector<HTMLElement>(jump.id
          ? '[data-material="' + CSS.escape(jump.id) + '"] button'
          : '[data-key="' + CSS.escape(jump.key) + '"] .dir-more')
      : inspectionTrigger();
    if (!node) return;
    node.scrollIntoView({block:jump ? "center" : "nearest", behavior:"instant"});
    if (jump) {
      follow.current = null;
      node.focus({preventScroll:true});
    }
  }, [category, inspection, data, edit, wide]);
  function saved(destination?: string) {
    if (destination && data) follow.current = {revision:data.revision, key:destination, id:inspectedItem?.id};
    setSyncing(true); setSelected([]);
  }

  useEffect(() => {
    const controller = new AbortController();
    const manual = request.current.reload !== reload;
    const committed = request.current.refresh !== refresh;
    request.current = { refresh, reload };
    let finish: number | undefined, clear: number | undefined;
    const started = performance.now();
    // Update the list immediately. Let the icon finish a legible turn even on a fast local read.
    function finishRefresh(report: () => void) {
      finish = window.setTimeout(() => {
        setRefreshing(false);
        report();
      }, Math.max(0, 420 - (performance.now() - started)));
    }
    setError(""); setFeedback(""); setRefreshing(manual); markChanged(undefined);
    // Saving ends the edit. A read-only refresh must leave the live list and its controls mounted.
    if (committed) {
      setMenu(""); setSelected([]);
    }
    refreshSnapshot(snapshotKey, readDirectory, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const updated = data?.revision !== result.revision;
      setSyncing(false);
      if (updated) {
        setData(result);
        const jump = follow.current;
        if (jump) {
          // A save can move the item out of a search, a status filter or the first six rows.
          const member = (branch: Branch) => branch.key === jump.key && (!jump.id || branch.leaves.some(i => i.id === jump.id));
          const visible = categoryBranches(result.entries, result.items, filter, query).some(member);
          if (!visible) { setFilter("current"); setSearch(""); setSearchModes({}); }
          if (jump.id) {
            setModes(old => ({...old, [jump.key]:"full"}));
            setSearchModes(old => ({...old, [jump.key]:"full"}));
            inspect({id:jump.id});
          } else inspect(undefined);
        }
        if (data && !committed) {
          const current = new Map(result.entries.map(e => [e.key, e]));
          const previous = new Map(data.entries.map(e => [e.key, e]));
          const stable = (key: string) => current.has(key) && current.get(key)?.status === previous.get(key)?.status;
          setSelected(keys => keys.filter(stable));
          setMenu(key => stable(key) ? key : "");
          const changes = new Set<string>();
          for (const e of result.entries) {
            const old = previous.get(e.key);
            const before = data.totals[e.key], after = result.totals[e.key];
            if (!old || old.version !== e.version || before?.accessory !== after.accessory ||
                before?.auxiliary !== after.auxiliary) changes.add(e.key);
          }
          markChanged(changes);
        }
      }
      if (manual) finishRefresh(() => {
        setFeedback(updated ? "目录已更新" : "已是最新");
        clear = window.setTimeout(() => { setFeedback(""); markChanged(undefined); }, 1800);
      });
    }, reason => {
      if (controller.signal.aborted) return;
      setSyncing(false);
      if (committed) inspect(undefined);
      const denied = reason instanceof PriceRequestError && (reason.status === 401 || reason.status === 403);
      const message = reason instanceof PriceRequestError ? reason.message :
        data ? "请检查连接后重试。" : "无法读取目录，请检查连接后重试。";
      if (denied) { setData(undefined); inspect(undefined); }
      if (manual && !denied) finishRefresh(() => setError(message));
      else { setRefreshing(false); setError(message); }
    });
    return () => { controller.abort(); clearTimeout(finish); clearTimeout(clear); };
  }, [refresh, reload, launch.quick]);

  const hasData = !!data;
  useLayoutEffect(() => {
    if (!hasData) return;
    if (list.current) list.current.scrollTop = listPosition.current;
    if (edit) panel.current?.querySelector<HTMLElement>(".dir-form input:not([type=hidden]), .dir-form [role=combobox]")?.focus({ preventScroll: true });
    else if (editOrigin.current) {
      const trigger = panel.current?.querySelector<HTMLElement>(editOrigin.current);
      trigger?.focus({preventScroll:true});
      editOrigin.current = "";
    }
  }, [hasData, edit]);

  function start(next: DirectoryEdit) {
    listPosition.current = list.current?.scrollTop ?? 0;
    const key = next.rows[0]?.key ?? next.parent;
    editOrigin.current = key ? '[data-key="' + CSS.escape(key) + '"] ' + (next.task === "edit" ? ".dir-edit" : ".dir-more")
      : next.kind === "family" ? ".dir-filters > button" : ".dir-add";
    if (category && key) editOrigin.current = '[data-key="' + CSS.escape(key) + '"] .dir-more';
    reset(); inspect(undefined); setEdit(next); setMenu("");
  }
  function clearSelection() {
    setSelected([]); setMenu(""); inspect(undefined); reset();
  }
  function searchDirectory(text: string) {
    if (category && !query && normalized(text)) beforeSearch.current = list.current?.scrollTop ?? 0;
    if (category) setSearchModes({});
    setSearch(text);
    clearSelection();
    if (!category && list.current) list.current.scrollTop = 0;
  }
  const preview: Preview = (task, kind, rows, extra = {}) => {
    if (!data) return;
    if (!edit) listPosition.current = list.current?.scrollTop ?? 0;
    check({ action: "directory", revision: data.revision, task, kind, keys: rows.map(e => e.key), ...extra });
  };
  function matches(e: Entry) {
    const state = enabled(entries, e) ? "active" : e.status === "deleted" ? "deleted" : "disabled";
    return (filter === "current" ? state !== "deleted" : filter === state) &&
      normalized([e.code, e.name, ...e.aliases, e.key].join(" ")).includes(query);
  }
  const groups = category ? [] : entries.filter(e => e.kind === "family").map(e => {
    const children = entries.filter(c => c.parent === e.key && (matches(c) ||
      (query && matches(e) && filter === "current" && c.status !== "deleted")));
    return { entry: e, children };
  }).filter(g => matches(g.entry) || g.children.length > 0);
  const activeParents = entries.filter(e => e.kind === "family" && enabled(entries, e));
  const blockedByParent = chosen.some(e => e.parent && !activeParents.some(p => p.key === e.parent));

  function removeCabinet(entry: Entry, trigger: HTMLButtonElement) {
    if (!data) return;
    reset();
    listPosition.current = list.current?.scrollTop ?? 0;
    const options = entries.filter(e => e.kind !== "category" && e.key !== entry.key && enabled(entries, e))
      .map(e => ({value: e.key, label: e.kind === "family" ? e.name + " · 全系列"
        : [entries.find(f => f.key === e.parent)?.name, label(e)].filter(Boolean).join(" / ")}));
    remove({entry, trigger, options, revision: data.revision, linked: directLinks([entry], items),
      children: entries.filter(e => e.parent === entry.key && e.status !== "deleted").map(label)});
  }

  function branchProps(branch: Branch) {
    return {branch, query, selected: highlighted, onSelect: (id: string) => {
        reset(); setSelected([]); inspect(id ? {id} : undefined);
      }, mode:viewModes[branch.key],
      change: (mode: BranchModes[string]) => {
        if (branch.leaves.some(i => i.id === highlighted) || (owner && branch.entry === owner)) inspect(undefined);
        setViewModes(previous => ({...previous, [branch.key]:mode}));
      }
    };
  }

  function renderRow(entry: Entry, expandable: boolean, contextOnly = false, branch?: Branch) {
    const { key, kind, name, pinned } = entry;
    const deleted = entry.status === "deleted";
    const active = enabled(entries, entry);
    const inherited = !active && entry.status === "active";
    const checked = selected.includes(key);
    const open = query || contextOnly ? true : !folded.includes(key);
    function countCell(library: ModelKind) {
      const count = data?.totals[key]?.[library] ?? 0;
      if (!active || (kind === "category" && !supports(entry, library) && !count)) {
        return <span className="dir-value" aria-label={scopes[library] + "不适用"}>—</span>;
      }
      return <Badge pill size="lg" color={library === "accessory" ? "teal" : "violet"}
        className="dir-total" data-library={library} role="group"
        aria-label={label(entry) + " " + scopes[library] + " " + count + " 项"}>{count}</Badge>;
    }
    const {siblings, sortable, index} = sorting(entry, contextOnly);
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
    const info = kind !== "category" && entry.code !== name && !nameOnly(entry) ? entry.code : "";
    const canEnable = !entry.parent || activeParents.some(f => f.key === entry.parent);
    const selection = <>
        <span className="dir-grip" data-sortable={sortable} aria-hidden="true"
          title={sortable ? "拖动调整同级顺序，也可以在更多操作中上移或下移" : undefined}
          onPointerDown={event => {
            if (!sortable || !event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const scroller = branch ? list.current : panel.current?.closest(".mat-body");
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
        <Checkbox checked={checked} aria-label={"选择" + label(entry)}
          disabled={contextOnly || (!!chosen.length && chosen[0].kind !== kind)}
          onCheckedChange={next => { reset(); inspect(undefined); setSelected(next ? [...selected, key] : selected.filter(k => k !== key)); }} />
    </>;
    const editButton = contextOnly ? <span /> : deleted ? <Button type="button" size="sm" variant="secondary" disabled={!canEnable}
          onClick={() => preview("enable", kind, [entry])}>恢复</Button> :
          <Button type="button" size="sm" variant="ghost" className="dir-edit" aria-label={"编辑" + label(entry)} title="编辑"
            onClick={() => start({ task: "edit", kind, rows: [entry] })}><Pencil size={15} aria-hidden="true"/></Button>;
    const expanded = branch ? owner === entry && inspectedRows.length === 1 : menu === key;
    const moreButton = contextOnly || deleted ? <span className="dir-indent" /> : <button className="dir-icon dir-more" type="button" title="更多操作" aria-expanded={expanded}
          aria-label={label(entry) + " 更多操作"} onClick={() => {
            reset();
            if (branch) { setSelected([]); inspect(expanded ? undefined : {keys:[key]}); }
            else setMenu(expanded ? "" : key);
          }}>
          <Ellipsis size={18}/></button>;
    return <div key={key} className="dir-item" data-kind={kind} data-child={!!entry.parent} data-checked={checked}
      data-drop={drop?.key === key ? (drop.after ? "after" : "before") : undefined}
      data-key={key} data-updated={branch && changed?.has(key) || undefined}>
      {branch ? <CategoryBranch {...branchProps(branch)} selection={selection} menu={deleted ? editButton : moreButton}/>
      : <div className="dir-row" data-updated={changed?.has(key) || undefined}>
        {selection}
        <div className="dir-name">
          {expandable ? <button type="button" className="dir-icon" disabled={!!query || contextOnly} aria-label={(open ? "折叠" : "展开") + name}
            aria-expanded={open} onClick={() => setFolded(open ? [...folded, key] : folded.filter(k => k !== key))}>
            <ChevronDown size={16} /></button> : entry.parent ? <span className="dir-branch" aria-hidden="true"/> : null}
          {kind === "family" && <span className="dir-folder" aria-hidden="true">
            {expandable && open ? <FolderOpen size={18}/> : <Folder size={18}/>}
          </span>}
          <div>{pinned && <Pin size={14} aria-label="已置顶"/>}
            <strong>{name}</strong>
            {info && <small>{info}</small>}
            {!active && <span>{inherited ? "随系列停用" : status[entry.status]}</span>}
          </div>
        </div>
        {countCell("accessory")}
        {countCell("auxiliary")}
        {editButton}
        {moreButton}
      </div>}
      {!branch && <AnimatePresence initial={false}>{menu === key && <Disclosure actions><div className="dir-extra">
        {kind === "family" && active && <Button type="button" size="sm" variant="secondary"
          onClick={() => start({ task: "add", kind: "model", rows: [], parent: key })}>新增子柜型</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={() => preview(pinned ? "unpin" : "pin", kind, [entry])}>
          {pinned ? "取消置顶" : "置顶"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!sortable || index <= 0} onClick={() => move(-1)}>上移</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!sortable || index >= siblings.length - 1} onClick={() => move(1)}>下移</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!canEnable} onClick={() => preview(active ? "disable" : "enable", kind, [entry])}>
          {active ? "停用" : "启用"}</Button>
        <Button type="button" size="sm" variant="ghost" className="dir-remove"
          onClick={e => removeCabinet(entry, e.currentTarget)}>删除</Button>
      </div></Disclosure>}</AnimatePresence>}
    </div>;
  }

  return <fieldset className="dir-stack dir-panel" data-view={edit ? "edit" : review ? "review" : tab} data-wide={!edit && wide || undefined}
    data-locked={locked || undefined} ref={panel} disabled={busy || syncing}>
    {!edit && <DirectoryTabs initial={tab} locked={locked} change={value => {
        follow.current = null;
        setReviewing(false);
        setTab(value); setSearch(""); setSearchModes({}); beforeSearch.current = 0; setFilter(value === "family" ? "active" : "current");
        clearSelection(); listPosition.current = 0;
        if (list.current) list.current.scrollTop = 0;
      }} />}
    {!data ? !error && <p className="dir-loading" data-tab={tab} role="status">正在读取目录…</p> :
      edit ? <EntryForm data={data} edit={edit} preview={preview} quick={launch.quick} scope={launch.scope} back={cancel} busy={busy}/> :
      review ? <CategoryReview key={data.revision} items={items} entries={entries} revision={data.revision} scope={launch.scope}
        wide={wide} resize={() => setWide(v => !v)} back={returnFromReview} inspectorBack={bridge.inspectorBack}/> : <>
        <div className="dir-filters" inert={locked}>
          <div className="md-search"><SearchField label="搜索目录" clearLabel="清空搜索" placeholder={category ? "搜索分类、物料、型号或编码" : "搜索系列、柜型或编码"}
            value={search} onValueChange={searchDirectory} onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing && search) searchDirectory("");
            }} /></div>
          <Select popupClassName="arc-workbench-theme" label="目录状态" hideLabel value={filter} options={choices({current:"全部状态", ...status})}
            onValueChange={value => {
              setFilter(value); beforeSearch.current = 0; clearSelection();
              if (list.current) list.current.scrollTop = 0;
            }} />
          {category && <>
            <Button type="button" size="sm" variant="secondary" className="cm-fold"
              disabled={!branches.some(b => b.leaves.length)}
              onClick={() => {
                inspect(undefined);
                setViewModes(Object.fromEntries(branches.map(b => [b.key, allClosed ? "full" : "closed"])));
                if (list.current) list.current.scrollTop = 0;
              }}>{allClosed ? "全部展开" : "全部收起"}</Button>
            <Button type="button" size="sm" variant="secondary" className="cr-launch" onClick={() => {
              reviewPosition.current = list.current?.scrollTop ?? 0;
              clearSelection(); setReviewing(true);
            }}><GitCompareArrows size={15}/>分类预览</Button>
            <Button type="button" size="sm" variant="secondary" className="cm-width"
              aria-label={wide ? "还原窗口" : "放大窗口"} title={wide ? "还原窗口" : "放大窗口"}
              onClick={() => setWide(v => !v)}>
              {wide ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
            </Button>
          </>}
          {!category && <Button type="button" size="sm" variant="secondary"
            onClick={() => start({ task: "add", kind: "family", rows: [] })}>新增系列</Button>}
          <Button type="button" size="sm" className="dir-add" disabled={!category && !activeParents.length}
            onClick={() => start({ task: "add", kind: category ? "category" : "model", rows: [] })}>
            <Plus size={15} aria-hidden="true"/>{category ? "新增分类" : "新增柜型"}</Button>
        </div>
        {!!chosen.length ? <div className="mat-actions dir-batch" inert={locked}>
          <strong>已选 {chosen.length}<span> 个{titles[chosen[0].kind]}</span></strong>
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            const first = list.current?.querySelector<HTMLElement>('[data-checked="true"] [role=checkbox]');
            clearSelection();
            first?.focus({ preventScroll: true });
          }}>清空</Button>
          {chosen.some(e => e.status !== "active") && <Button type="button" size="sm" variant="secondary"
            disabled={blockedByParent} onClick={() =>
            preview("enable", chosen[0].kind, chosen.filter(e => e.status !== "active"))}>{filter === "deleted" ? "批量恢复" : "批量启用"}</Button>}
          {chosen.some(e => enabled(entries, e)) && <Button type="button" size="sm" variant="secondary" onClick={() =>
            preview("disable", chosen[0].kind, chosen.filter(e => enabled(entries, e)))}>批量停用</Button>}
          {category && filter !== "deleted" && <Button type="button" size="sm"
            onClick={() => {reset(); inspect({keys:selected, merge:true});}}>合并到</Button>}
        </div> : null}
        {category ? <div className="cm-workspace" key={tab}>
          <div className="cm-scroll" ref={list} inert={locked}>
            {branches.length ? <CategoryMap branches={branches} render={b => b.entry
              ? renderRow(b.entry, false, false, b)
              : <CategoryBranch key={b.key} {...branchProps(b)}/>}/>
              : <p className="dir-empty" role="status">{query ? "没有匹配的分类或物料" : "暂无分类"}</p>}
          </div>
          <AnimatePresence initial={false} mode="popLayout">
            {inspecting && <motion.div key="inspector" className="cm-slot"
              initial={reduced ? false : {opacity:.25, x:12}} animate={{opacity:1, x:0}}
              transition={reduced ? {duration:0} : {duration:motionTokens.duration.standard, ease:[...motionTokens.ease.standard]}}
              exit={{opacity:0, x:reduced ? 0 : 12, transition:{duration:reduced ? 0 : motionTokens.duration.exit}}}>
              <CategoryInspector key={JSON.stringify(inspection) + data.revision} {...bridge} item={inspectedItem}
                entries={entries} rows={inspectedRows} linked={directLinks(inspectedRows,data.items)} revision={data.revision}
                merging={!!(inspection && "keys" in inspection && inspection.merge)}
                above={order?.sortable ? order.siblings[order.index-1] : undefined}
                below={order?.sortable ? order.siblings[order.index+1] : undefined}
                busy={busy || syncing} lock={lock} saved={saved} close={closeInspector}
                remove={() => start({task:"delete", kind:"category", rows:inspectedRows})}/>
            </motion.div>}
          </AnimatePresence>
        </div> : groups.length ? <div className="dir-list" ref={list} key={tab}>
          <div className="dir-list-head">
            <span>系列 / 柜型</span>
            <span data-library="accessory"><Factory size={15} aria-hidden="true"/>自制件</span>
            <span data-library="auxiliary"><ShoppingCart size={15} aria-hidden="true"/>采购件</span>
          </div>
          {groups.map(({ entry, children }) => <div className="dir-group" key={entry.key}>
            {renderRow(entry, !!children.length, !matches(entry))}
            {children.length > 0 && <AnimatePresence initial={false}>
              {(query || !matches(entry) || !folded.includes(entry.key)) &&
                <Disclosure>{children.map(e => renderRow(e, false))}</Disclosure>}
            </AnimatePresence>}
          </div>)}
        </div> : <p className="dir-empty">{query ? "没有匹配的目录项" : "暂无柜型"}</p>}
      </>}
    {(!edit || !data || error) && <div className="dir-refresh">
      <Button type="button" size="sm" variant="ghost" aria-label="刷新目录" disabled={locked} aria-busy={refreshing}
        aria-disabled={refreshing || (!data && !error)} onClick={() => {
          if (refreshing || (!data && !error)) return;
          if (notice) reset();
          setReload(n => n + 1);
        }}><RefreshCw size={15} aria-hidden="true"/>刷新目录</Button>
      {error ? <span role="alert" className="mat-warning">{data && "刷新失败，已保留原列表。"}{error}</span>
        : notice ? <div className="dir-notice" role="status"><span>{notice}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            reset();
            panel.current?.querySelector<HTMLElement>(".dir-refresh button")?.focus({ preventScroll: true });
          }}>知道了</Button>
        </div> : <span role="status" aria-live="polite">
          {refreshing ? <span>正在刷新…</span> : feedback ? <span className="dir-success"><Check size={15} aria-hidden="true"/>{feedback}</span>
            : blockedByParent && "请先启用所属系列。"}
        </span>}
      {(!edit || !data) && <Button type="button" variant="secondary" size="sm" disabled={locked} onClick={cancel}>{edit ? "取消" : review ? "关闭" : closeLabel}</Button>}
    </div>}
  </fieldset>;
}
