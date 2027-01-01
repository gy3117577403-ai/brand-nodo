import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Folder, Plus, Trash2, X } from "lucide-react";
import { TimedLoad } from "./quote-cost-progress";
import { Accordion } from "./arc/accordion/accordion";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { SearchField } from "./arc/search-field/search-field";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Input } from "./arc/input/input";
import { usePriceCatalog } from "./price-catalog";
import { modelKinds, type ModelContext, type PricePart, type QuoteParts } from "./price-library-api";
import { explain, previewQuoteAssembly, type AssemblyItem, type AssemblyProcess, type AssemblyRow,
  type DoorLockChoice, type InnerAssembly, type InnerEquipment, type Specs } from "./selection-api";
import { useAssembly, useAssemblyDirectory, type PartDirectory } from "./quote-assembly-cache";
import linkage from "./ae-linkage.json" with { type: "json" };
import { aeKitPartName, kitEntries, kitFor } from "./quote-kits";
import { unitList, type UnitLine, type UnitScope } from "./ae-unit-list";
import { QuoteDoorLock } from "./quote-door-lock";
import { AccessoryOption, AccessoryPreview, type ModelPreview } from "./quote-accessory-preview";
import { confirmedLocks } from "./door-lock-policy";
import { optionName } from "./cabinet-areas";
import { attachmentCategory } from "./attachment-categories";
import type { StandaloneAccessory } from "./quote-materials";
import { showQuoteToast } from "./quote-toast";
import "./quote-assembly.css";

export { usePartDirectory } from "./quote-assembly-cache";

type Props = {
  context: ModelContext;
  fields: Specs;
  revision: number;
  selected: PricePart[];
  disabled: boolean;
  onChange?: (parts: QuoteParts, innerEquipment?: InnerEquipment) => void;
  onDoorLock?: (choice: DoorLockChoice) => void;
  onStandalone?: (items: StandaloneAccessory[]) => Promise<void>;
  standaloneRequest?: number;
  standaloneTrigger?: HTMLElement;
  onStandaloneConsumed?: () => void;
  onStandaloneReady?: (ready: boolean) => void;
  openInitially?: boolean;
};

type Picker = { initial?: PricePart; independent?: boolean; parent?: { id: string; name: string }; inner?: InnerAssembly };

const multipleUnits = (quantity: string) => Number(quantity) >= 2;

const usage = (perUnit: number, quantity: string) => {
  const count = Number(quantity);
  return Number.isInteger(count) && count > 0 ? Math.round(perUnit * count * 1000) / 1000 : "—";
};

function Amounts({ part, total }: { part: Pick<AssemblyProcess, "perUnit" | "unit">; total?: number | string | null }) {
  if (part.perUnit == null) return <span className="assembly-amounts">待取量</span>;
  const summary = total == null ? part.perUnit + " " + part.unit
    : "每台 " + part.perUnit + " " + part.unit + "，整单 " + total + " " + part.unit;
  return <span className="assembly-amounts" title={summary} aria-label={summary}>
    <span>{part.perUnit}</span>
    {total != null && <span>{total}</span>}
    <small>{part.unit}</small>
  </span>;
}

// For manual and legacy rows keep the process length and original
// identifiers intact for adjustments, technical handoff and saved snapshots.
function selectionAmount(node: AssemblyNode, fields: Specs) {
  if (node.id.startsWith("process:") && node.code === linkage.foamRule.code && node.unit === "米") {
    // One display ring per leaf. The paired-door overlap stays in the original process.
    const double = fields.frontDoor === "DOUBLE" || (!fields.frontDoor && ["AE_DOUBLE", "AE-202"].includes(fields.model));
    const rings = node.inner || !double ? 1 : 2;
    return { unit: "圈", perUnit: rings, total: usage(rings, fields.quantity) };
  }
  return {
    unit: node.unit,
    perUnit: node.perUnit,
    total: node.total ?? (node.perUnit == null ? null : usage(node.perUnit, fields.quantity)),
  };
}

function AssemblyLine({ invalid, actions, children }: { invalid: boolean; actions: boolean; children: ReactNode }) {
  const still = useReducedMotion();
  const present = useIsPresent();
  return <motion.li data-invalid={invalid || undefined} data-actions={actions || undefined} inert={!present}
    initial={still ? false : { opacity: 0, y: -3 }}
    animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: still ? 0 : -2 }}
    transition={{ duration: still ? 0 : .16, ease: "easeOut" }}>
    {children}
  </motion.li>;
}

const { leaf } = linkage.innerDoor.codes;
const { code: ring, plate } = linkage.liftingRule;
const partTitle = (row: AssemblyRow) => [row.code, row.specification].filter(Boolean).join(" · ");
type AssemblyNode = AssemblyProcess & {
  title: string; selected?: PricePart; linked?: boolean; pending?: boolean; children: AssemblyNode[];
};

// Presentation only. Matching, saving and costing must retain both original catalogue IDs.
function assemblyList(rows: AssemblyRow[], selected: PricePart[], invalid: Map<string, string>,
  processes: AssemblyProcess[], configured: boolean, optionParents: Record<string, string> = {}, inner?: InnerAssembly) {
  const aliases = new Map<string, string>();
  const installed: AssemblyNode[] = kitEntries(rows).map(entry => {
    const row = { ...entry.first, name: aeKitPartName(entry.first.code,entry.first.name), title: partTitle(entry.first), children: [] };
    if (!entry.kit) return row;
    aliases.set(entry.members[1].id, row.id);
    return { ...row, name: entry.kit.name, unit: "套", linked: false, title: entry.members.map(partTitle).join("\n") };
  });
  const canonical = (id: string) => aliases.get(id) ?? id;
  const nodes: AssemblyNode[] = [
    ...installed,
    ...processes.map(row => ({ ...row, id: "process:" + row.id, children: [],
      title: [row.inner ? "内门" : "外门", row.code].filter(Boolean).join(" · ") })),
    ...selected.map(part => ({ ...part, total: null, selected: part, title: part.code, children: [],
      parentItemId: optionParents[part.id] })),
  ];
  const index = new Map(nodes.filter(node => !node.selected || !invalid.has(node.id)).map(node => [node.id, node]));
  const lockRow = installed.find(row => !row.linked && Object.values(confirmedLocks).some(part => part.code === row.code));
  const parents = new Map<AssemblyNode, AssemblyNode>();
  for (const node of nodes) {
    if (node.selected && invalid.has(node.id)) continue;
    let parent = node.parentItemId ? index.get(canonical(node.parentItemId)) : undefined;
    // Older snapshots only knew optional owners, or had no recorded ownership at all.
    if (!node.parentItemId && !node.selected) {
      const kit = kitFor(node.code);
      if (kit?.id === "rods" && lockRow?.code === confirmedLocks.MS821.code) parent = lockRow;
      if (!configured) {
        const code = kit?.id === "posts" || node.inner ? leaf : node.code === plate ? ring : undefined;
        if (code) parent = nodes.find(item => item.selected && !invalid.has(item.id) && item.code === code);
      }
    }
    if (!parent) continue;
    let ancestor: AssemblyNode | undefined = parent;
    while (ancestor && ancestor !== node) ancestor = parents.get(ancestor);
    if (ancestor) continue;
    parents.set(node, parent);
    parent.children.push(node);
  }
  const roots = nodes.filter(node => !parents.has(node));
  // The inner and outer door may share catalogue IDs. Keep the inner kit local
  // to its panel and never include these automatic parts in the manual picks.
  const panel = inner && index.get(canonical(inner.parentItemId));
  if (panel && inner) panel.children.push(...kitEntries(inner.rows).map((entry, i) => {
    const row = entry.first;
    return { ...row, id: "inner:" + i + ":" + row.id, inner: true, total: null, children: [],
      name: entry.kit?.name ?? aeKitPartName(row.code,row.name), unit: entry.kit ? "套" : row.unit,
      title: entry.kit ? entry.members.map(p => p.code).join("、") : row.code };
  }));
  const standards = roots.filter(node => !node.selected);
  const optional = roots.filter(node => node.selected);
  return { standards, optional, lockRow, index, canonical };
}

// Preview URLs belong to the current quote line only. Save the same part fields in both flows.
function quotePart(item: AssemblyItem, perUnit: number): PricePart {
  const { id, name, unit, specification, measure, code, version, revision, price, basis } = item;
  return { id, name, unit, specification, measure, code, version, revision, price, basis, perUnit, note: "" };
}

type DraftPick = { id: string; key: string; count: string; name: string; unit: string };
type Addition = { item: AssemblyItem; perUnit: number; key: string };
type BrowsePosition = { category?: string; top: number };

const innerLocks = [
  { value: "auto", label: "按门高" }, { value: "MS813", label: "MS813" },
  { value: "MS821", label: "MS821" }, { value: "none", label: "不装" },
];
const fittings = [["hinges", "铰链"], ["brace", "弯角件"], ["strip", "安装条"], ["lift", "提升器"]] as const;

function innerSelection(inner: InnerAssembly, draft: InnerEquipment): InnerEquipment {
  const has = (key: keyof InnerEquipment) => inner.options.includes(key);
  const strip = has("strip") ? !!draft.strip : undefined;
  return {
    hinges: has("hinges") ? !!draft.hinges : undefined,
    lock: has("lock") ? draft.lock ?? "none" : undefined,
    brace: strip ? true : has("brace") ? !!draft.brace : undefined,
    strip,
    lift: has("lift") ? !!draft.lift : undefined,
  };
}

function InnerDoorEquipment({ inner, draft, disabled, update }: {
  inner: InnerAssembly; draft: InnerEquipment; disabled: boolean; update: (value: InnerEquipment) => void;
}) {
  const lock = draft.lock ?? "none";
  return <div className="assembly-inner" role="group" aria-label="内门配件">
    {inner.options.includes("lock") && <>
      <div className="assembly-inner-lock">
        <Checkbox label="内门锁" checked={lock !== "none"} disabled={disabled}
          onCheckedChange={checked => update({ ...draft, lock: checked ? "auto" : "none" })} />
        {inner.height > 0 && <small>内门高 {inner.height} mm</small>}
      </div>
      <SegmentedControl variant="workbench" label="内门锁型" fullWidth value={lock}
        options={innerLocks.map(item => ({ ...item, disabled }))}
        onValueChange={value => update({ ...draft, lock: value as InnerEquipment["lock"] })} />
    </>}
    <div className="assembly-inner-parts">
      {fittings.map(([key, label]) => {
        const linked = key === "brace" && inner.options.includes("strip") && !!draft.strip;
        if (!linked && !inner.options.includes(key)) return null;
        return <div key={key}>
          <Checkbox label={label} checked={linked || !!draft[key]} disabled={disabled || linked}
            onCheckedChange={checked => update({ ...draft, [key]: checked === true })} />
          {linked && <small>随安装条</small>}
        </div>;
      })}
    </div>
  </div>;
}


// A series without a 3D adapter can use explicitly linked, sellable articles.
// Keep the server's scoped catalogue, quote identity and sales rate resolver.
export function LinkedAccessoryPicker({context,initial,fields,disabled,close,commit}:{
  context:ModelContext; initial?:PricePart;fields:Specs;disabled:boolean;
  close:()=>void;commit:(parts:QuoteParts)=>void;
}){
  const made=usePriceCatalog("accessory",context);
  const purchased=usePriceCatalog("auxiliary",context);
  const books={accessory:made,auxiliary:purchased};
  const loading=made.busy||purchased.busy;
  const error=made.error||purchased.error;
  const positions=useRef(new Map<string,BrowsePosition>());
  const prior=fields.catalogParts??{};
  const selected=modelKinds.flatMap(k=>prior[k]??[]);
  const entries=modelKinds.flatMap(kind=>books[kind].items.filter(p=>
    p.manualOption===true&&p.selectable!==false&&p.applicable===true&&!!p.targets?.length&&!p.kitId
  ).map(p=>({...p,kind,perUnit:1,fixed:false})));
  const directory={parts:new Map(entries.map(p=>[p.id,p])),categories:made.materialCatalog?.structure?.order??[]};
  const refresh=()=>{made.reload();purchased.reload();};
  return <DialogContent title={initial?"调整附件":"添加附件"} description="手动选配 · 三维装配待开发"
    className="arc-workbench-theme assembly-picker-dialog" closeLabel="关闭附件选择">
    {error?<div className="assembly-retry"><p role="alert">{error}</p><Button size="sm" onClick={refresh}>重新读取</Button></div>:
      loading?<TimedLoad compact label="正在读取柜型物料"/>:
      <AccessoryPicker options={entries} selected={selected} directory={directory} initial={initial}
        quantity={fields.quantity} positions={positions.current} path="linked" checking={false} refreshing={false}
        independent={false} disabled={disabled} refresh={refresh} notice="该柜型暂无可选附件" cancel={close}
        save={async additions=>{
          const next:QuoteParts={};
          for(const kind of modelKinds)next[kind]=(prior[kind]??[]).filter(p=>p.id!==initial?.id);
          const seen=new Set(modelKinds.flatMap(k=>next[k]!.map(p=>p.id)));
          for(const {item,perUnit} of additions){
            const current=directory.parts.get(item.id);
            if(!current||seen.has(item.id))throw new Error("附件已变更或重复，请重新选择。");
            seen.add(item.id);
            next[current.kind]!.push(quotePart(item,perUnit));
          }
          commit(next);
        }}/>}
  </DialogContent>;
}

function AccessoryPicker({ options, directory, selected, initial, quantity, disabled, independent, save, cancel,
  refresh, notice, refreshing, checking, positions, path, inner }: {
  inner?: InnerAssembly;
  positions: Map<string, BrowsePosition>;
  path: string;
  options: AssemblyItem[];
  directory?: PartDirectory;
  selected: PricePart[];
  initial?: PricePart;
  quantity: string;
  independent: boolean;
  disabled: boolean;
  checking: boolean;
  save: (items: Addition[], settings?: InnerEquipment) => Promise<void>;
  cancel: () => void;
  refresh: () => void;
  notice: string;
  refreshing: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState<InnerEquipment>(() => inner?.settings ?? {});
  const browse = !inner || options.length > 0;
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [picks, setPicks] = useState<DraftPick[]>(() => initial ? [{
    id: initial.id, key: initial.id, name: initial.name, unit: initial.unit, count: String(initial.perUnit),
  }] : []);
  const [preview, setPreview] = useState<ModelPreview>();
  const [error, setError] = useState("");
  const busy = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const basket = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const previous = initial ? undefined : positions.get(path);
  const category = useRef(previous?.category);
  const [area, switchArea] = useState(previous?.category || "");
  const priorFilter = useRef("");
  const offsets = useRef({ browse: previous?.top ?? 0, search: 0, picked: 0 });
  // Keep the reading position only. Cancelling must never keep unsubmitted picks.
  useLayoutEffect(() => () => {
    if (!initial) positions.set(path, { category: category.current, top: offsets.current.browse });
  }, [positions, path, initial]);
  const term = filter.trim().toLowerCase();
  const view = onlyPicked ? "picked" : term ? "search" : "browse";
  const byId = new Map(options.map(item => [item.id, item]));
  const attached = new Set(selected.filter(item => item.id !== initial?.id).map(item => item.id));
  const chosen = new Set(picks.map(row => row.id));
  const conflict = (item: AssemblyItem) => picks.find(row => row.id !== item.id &&
    (item.conflicts?.includes(row.id) || byId.get(row.id)?.conflicts?.includes(item.id)));
  const unavailable = picks.some(row => !byId.has(row.id) || attached.has(row.id));
  const visible = options.map(item => {
    const part = directory?.parts.get(item.id);
    return { item, name: optionName(item), category: part?.section || (part && attachmentCategory(part)) || "待分类" };
  }).filter(({ item, name, category }) => (!onlyPicked || chosen.has(item.id)) &&
    [item.code, item.name, name, category, item.specification, directory?.parts.get(item.id)?.sectionGroup, kitFor(item.code)?.name]
      .join(" ").toLowerCase().includes(term));
  const countLabel = independent ? "独立数量" : multipleUnits(quantity) ? "每台用量" : "用量";
  const fixed = (item: AssemblyItem) => !independent && item.fixed;
  const byMetre = (item: AssemblyItem) => !independent && item.measure === "metre";
  const inputValue = (pick: DraftPick, item?: AssemblyItem) =>
    item && fixed(item) ? String(item.perUnit) : pick.count;
  function togglePicked() {
    if (!onlyPicked) priorFilter.current = filter;
    setFilter(onlyPicked ? priorFilter.current : "");
    setOnlyPicked(!onlyPicked);
  }
  function clear() {
    setPicks([]);
    if (onlyPicked) togglePicked();
    setError("");
  }
  function remove(id: string) {
    if (picks.length === 1) clear();
    else { setPicks(rows => rows.filter(row => row.id !== id)); setError(""); }
  }
  function choose(item: AssemblyItem) {
    if (chosen.has(item.id)) return remove(item.id);
    if (attached.has(item.id) || (!initial && conflict(item))) return;
    const count = String(independent ? 1 : item.id === initial?.id ? initial.perUnit : item.perUnit);
    const row = { id: item.id, key: independent ? crypto.randomUUID() : item.id,
      count, name: optionName(item), unit: item.unit };
    setError("");
    setPicks(rows => initial ? [row] : [...rows, row]);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((!picks.length && !inner) || disabled || busy.current || refreshing || unavailable) return;
    const additions: Addition[] = [];
    for (const pick of picks) {
      const item = byId.get(pick.id)!;
      const other = conflict(item);
      if (other) return setError(pick.name + " 与 " + other.name + " 不能同时选用。");
      const value = inputValue(pick, item);
      const pattern = byMetre(item) ? /^\d+(?:\.\d{1,3})?$/ : /^\d+$/;
      const perUnit = Number(value);
      if (!(perUnit > 0 && perUnit <= 10000) || (!fixed(item) && !pattern.test(value))) {
        setError(pick.name + (byMetre(item) ? "用量应大于 0、不超过 10000，最多三位小数。" : "数量应为 1–10000 的整数。"));
        return;
      }
      additions.push({ item, perUnit, key: pick.key });
    }
    busy.current = true;
    setError("");
    try { await save(additions, inner && innerSelection(inner, draft)); }
    catch (cause) { setError(explain(cause)); }
    finally { busy.current = false; }
  }
  const categories = new Set([...(directory?.categories ?? []), ...visible.map(row => row.category)]);
  const sections = [...categories].flatMap(group => {
    const rows = visible.filter(row => row.category === group);
    if (!rows.length) return [];
    const picked = rows.filter(row => chosen.has(row.item.id)).length;
    return [{
      id: group,
      title: <span className="assembly-area" data-category={group}><Folder size={16} aria-hidden />{group}
        <small aria-label={rows.length + " 项"}>{picked ? picked + " / " : ""}{rows.length}</small></span>,
      content: <ul className="assembly-options">
        {rows.map(({ item, name }) => {
          const existing = attached.has(item.id);
          const active = chosen.has(item.id);
          const blocked = !active && !initial && conflict(item);
          return <AccessoryOption key={item.id} item={item} name={name}
            selected={active} disabled={disabled || existing || Boolean(blocked)}
            choose={() => choose(item)} preview={setPreview}>
            {existing ? <small>已添加</small> : blocked ? <small title={"与" + blocked.name + "互斥"}>与{blocked.name}互斥</small>
              : <span className="assembly-unit">{item.unit}</span>}
          </AccessoryOption>;
        })}
      </ul>,
    }];
  });
  const activeArea = sections.some(s => s.id === area) ? area : (initial && visible.find(row => row.item.id === initial.id)?.category) || sections[0]?.id;
  const oneArea = view === "browse" && !refreshing && sections.length > 1;
  const groups = oneArea ? sections.filter(s => s.id === activeArea) : sections;
  useLayoutEffect(() => {
    if (list.current && !refreshing) list.current.scrollTop = offsets.current[view];
  }, [view, refreshing, term]);
  useLayoutEffect(() => {
    if (basket.current && picks.length > lastCount.current) basket.current.scrollTop = basket.current.scrollHeight;
    lastCount.current = picks.length;
  }, [picks.length]);
  const rematchInner = inner && !refreshing && !checking && disabled && notice;
  const feedback = error || rematchInner || (unavailable && !refreshing ? "部分附件已不适用，请取消对应选项或重新匹配。" : "");
  return <>
    <form onSubmit={submit} className={browse ? "assembly-picker assembly-batch" : "assembly-picker"} noValidate>
      {inner && <InnerDoorEquipment inner={inner} draft={draft} disabled={disabled}
        update={value => { setDraft(value); setError(""); }} />}
      {!browse && refreshing && <TimedLoad compact label="正在匹配内门" />}
      {browse && <><SearchField label="查找附件" value={filter} onValueChange={value => {
        setFilter(value);
        if (onlyPicked) offsets.current.picked = 0;
        else offsets.current.search = 0;
      }} placeholder="分类、名称、编码或规格" clearLabel="清空搜索"
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      {!initial && <div className="assembly-pick-toolbar">
        <strong aria-live="polite">已选 {picks.length} 项</strong>
        <Button type="button" size="sm" variant="ghost" disabled={!picks.length || checking}
          aria-pressed={onlyPicked} onClick={togglePicked}>只看已选</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!picks.length || checking} onClick={clear}>清空</Button>
      </div>}
      <div className="assembly-browser">
        {oneArea && <nav aria-label="按安装位置查找附件">
          {sections.map(s => <button key={s.id} type="button" aria-pressed={activeArea === s.id} onClick={() => {
            category.current = s.id; switchArea(s.id); offsets.current.browse = 0;
            if (list.current) list.current.scrollTop = 0;
          }}>{s.title}</button>)}
        </nav>}
      <div className="assembly-areas" ref={list} role="group" aria-label="适用附件" data-searching={view !== "browse"}
        onScroll={event => { if (!refreshing) offsets.current[view] = event.currentTarget.scrollTop; }}>
        {refreshing ? <TimedLoad compact label="正在匹配当前柜体" /> : !options.length
          ? <div className="assembly-retry">
            {!feedback && <p role="status">{notice || "暂无可选附件"}</p>}
            <Button type="button" variant="ghost" size="sm" onClick={() => { setError(""); refresh(); }}>重新匹配</Button>
          </div> : !sections.length ? <p role="status">没有匹配的附件。</p>
          : groups.map(section => <section key={section.id}>
            {!oneArea && <h3>{section.title}</h3>}{section.content}
          </section>)}
      </div></div></>}
      {picks.length > 0 && <div ref={basket} className="assembly-basket" role="group" aria-label="已选附件">
        {picks.map(pick => {
          const item = byId.get(pick.id);
          const value = inputValue(pick, item);
          const label = countLabel + "（" + pick.unit + "）";
          const missing = !refreshing && (!item || attached.has(pick.id));
          return <div key={pick.id} className="assembly-pick-quantity" data-missing={missing || undefined}>
            <span>{pick.name}
              {missing && <small>已不适用</small>}
            </span>
            <Input label={label} aria-label={label + " " + pick.name}
              inputMode={item && byMetre(item) ? "decimal" : "numeric"}
              value={value} disabled={disabled || missing || Boolean(item && fixed(item))}
              onChange={event => {
                const count = event.target.value;
                setPicks(rows => rows.map(row => row.id === pick.id ? { ...row, count } : row));
                setError("");
              }} />
            {!independent && multipleUnits(quantity) && <span className="assembly-pick-total">
              整单 {Number(value) > 0 ? usage(Number(value), quantity) : "—"} {pick.unit}
            </span>}
            {!initial && <Button type="button" variant="ghost" size="sm" disabled={checking}
              aria-label={"取消选择" + pick.name} onClick={() => remove(pick.id)}><X size={14} aria-hidden /></Button>}
          </div>;
        })}
      </div>}
      {feedback && <div className="assembly-retry">
        <p role="alert">{feedback}</p>
        {(rematchInner || (unavailable && !refreshing && options.length > 0)) && <Button type="button" variant="ghost" size="sm"
          onClick={() => { setError(""); refresh(); }}>重新匹配</Button>}
      </div>}
      <div className="assembly-pick-actions">
        {checking && <TimedLoad compact label={independent ? "正在添加" : "校验装配"} />}
        <Button type="button" variant="secondary" size="sm" disabled={checking && independent} onClick={cancel}>取消</Button>
        <Button type="submit" size="sm" disabled={disabled || (!picks.length && !inner) || refreshing || unavailable}>
          {inner ? "确认配置" : independent ? "添加独立附件" : initial ? "保存调整" : "加入选配"}
        </Button>
      </div>
    </form>
    <AccessoryPreview preview={preview} close={() => setPreview(undefined)} refresh={refresh} />
  </>;
}

export function QuoteAssembly(props: Props) {
  const { fields, selected, disabled, onChange, onStandalone, standaloneRequest,
    standaloneTrigger, onStandaloneConsumed, onStandaloneReady } = props;
  const [choice, setChoice] = useState<Picker>();
  const positions = useRef(new Map<string, BrowsePosition>());
  const { data, loading, refreshing, message, retry, error, accept } = useAssembly(props, choice);
  const snapshot = !onChange ? fields.salesAssembly : undefined;
  const lock = data?.doorLock;
  const catalog = useAssemblyDirectory(Boolean(onChange));
  const directory = catalog?.parts;
  const installed = snapshot?.standard ?? (data?.ready ? data.standard : []);
  const invalid = new Map(data?.invalid.map(item => [item.id, item.reason]));
  const inner = snapshot?.innerEquipment ?? data?.innerEquipment;
  const configuration = snapshot?.configuration ?? data?.configuration;
  const origin = configuration && `装配库 · ${configuration.target} · ${configuration.revision ? "V" + configuration.revision : "默认"}`;
  const processes = snapshot?.processes ?? data?.processes ?? [];
  const { standards, optional, lockRow, index, canonical } = assemblyList(installed, selected, invalid,
    processes, Boolean(configuration), snapshot?.optionParents ?? data?.optionParents, inner);
  // Never supplement an archived line from the live catalogue. Old snapshots
  // may only have a mounting board record and an installation scope.
  const frozen = snapshot && /^AE-(101|202)(:|$)/.test(snapshot.scope);
  const scope: UnitScope | undefined = snapshot ? frozen ? {
    plate: Boolean(fields.sheetStock?.mount || fields.mountMaterial),
    doors: snapshot.scope.startsWith("AE-202") ? 2 : 1,
    roots: Object.fromEntries(installed.map(row => [row.id, {
      standard: true, parents: row.parentItemId ? [row.parentItemId] : [],
    }])),
  } : undefined : data?.ready ? data.unitScope ?? undefined : undefined;
  const view = scope && unitList(installed, processes, scope, selected.filter(p => !invalid.has(p.id)).map(p => p.id));
  const count = view?.count ?? standards.length;
  const showTotals = multipleUnits(fields.quantity);
  const amountLabels = showTotals && <div className="assembly-row-labels">每台 / 整单</div>;
  const lockTrigger = useRef<HTMLButtonElement>(null);
  const included = new Set(installed.map(row => row.id));
  // Never copy standard rows into the billable selection, even if a catalogue
  // changes while the user is editing an old draft.
  const separate = new Set(data?.independent);
  const options = data?.ready && directory ? data.options.filter(item =>
    !included.has(item.id) && !separate.has(item.id)) : [];
  const independentOptions = options.filter(item => item.standalone !== false && !item.parentItemId && !selected.some(p => p.id === item.id));
  const childOf = (item: AssemblyItem, id: string) => item.parentItemId && canonical(item.parentItemId) === id;
  const pickerOptions = choice?.independent ? independentOptions : choice?.parent
    ? options.filter(item => childOf(item, choice.parent!.id)) : options;
  const emptyMessage = message || "当前配置暂无已适配的选配件";
  const emptyCatalog = directory && data?.ready && !options.length && !data.independent?.length && !inner?.options.length;
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [props.context.quote, props.context.line, props.revision]);
  const entry = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const automatic = useRef(props.openInitially);
  const canPick = Boolean(onChange && !disabled && data?.ready && options.length);
  const canSeparate = Boolean(onStandalone && canPick && independentOptions.length && !invalid.size && !checking && !choice);
  const consumed = useRef<number | undefined>(undefined);
  useEffect(() => { onStandaloneReady?.(canSeparate); }, [onStandaloneReady, canSeparate]);
  useEffect(() => {
    if (!standaloneRequest) {
      consumed.current = undefined;
      return;
    }
    if (consumed.current === standaloneRequest) return;
    if (onStandalone && onChange && !error && (loading || !directory)) return;
    consumed.current = standaloneRequest;
    automatic.current = false;
    onStandaloneConsumed?.();
    if (!canSeparate) {
      showQuoteToast({ tone: "info", message: invalid.size ? "请先处理失效的选配件。"
        : error || message || "当前没有可独立添加的附件。" });
      return;
    }
    returnTo.current = standaloneTrigger ?? null;
    setChoice({ independent: true });
  }, [standaloneRequest, standaloneTrigger, onStandaloneConsumed, canSeparate, invalid.size, message, error,
    onStandalone, onChange, loading, directory]);
  useEffect(() => {
    if (!automatic.current || !canPick || standaloneRequest) return;
    automatic.current = false;
    setChoice({});
  }, [canPick, standaloneRequest]);

  const submitting = useRef(false);
  async function addSeparate(additions: Addition[]) {
    if (submitting.current || disabled || !onStandalone || !additions.length) return;
    if (invalid.size || additions.some(({ item }) => !independentOptions.includes(item))) {
      throw new Error("独立附件适配信息已变化，请重新匹配。");
    }
    submitting.current = true;
    setChecking(true);
    try {
      const products = additions.map(({ item, key, perUnit }) => {
        const { kind, specification, code, name, unit } = item;
        return { key, name: optionName(item), specification: specification || code || name, unit,
          quantity: String(perUnit), catalogParts: { [kind]: [quotePart(item, 1)] } };
      });
      await onStandalone(products);
      setChoice(undefined);
      showQuoteToast({ tone: "success", message: products.length === 1
        ? "已添加独立附件「" + products[0].name + "」" : "已添加 " + products.length + " 项独立附件" });
    } catch (cause) {
      // A lost response may follow a successful write. Retain the same product keys and
      // operands for an idempotent retry unless the server explicitly rejected the batch.
      if (cause instanceof Error && "status" in cause && Number(cause.status) >= 400 && Number(cause.status) < 500) retry();
      throw cause;
    } finally {
      submitting.current = false;
      setChecking(false);
    }
  }
  function cancel() {
    if (submitting.current) return;
    pending.current?.abort();
    pending.current = null;
    setChecking(false);
    setChoice(undefined);
  }
  async function change(previous?: PricePart, additions: Addition[] = [], settings?: InnerEquipment) {
    if (!onChange || disabled || pending.current) return;
    const requested = new Set(additions.map(({ item }) => item.id));
    if (additions.length && (!canPick || requested.size !== additions.length ||
        additions.some(({ item }) => !pickerOptions.includes(item) || included.has(item.id)) ||
        selected.some(part => part.id !== previous?.id && requested.has(part.id)))) {
      throw new Error("选配信息已变更，请核对已选附件。");
    }
    const parts: QuoteParts = { ...fields.catalogParts };
    let innerEquipment = settings ?? fields.innerEquipment;
    if (previous) {
      const removed = new Set([previous.id]);
      const removeChildren = (node?: AssemblyNode): void => node?.children.forEach(child => {
        if (child.selected) removed.add(child.id);
        removeChildren(child);
      });
      if (!requested.has(previous.id)) removeChildren(index.get(previous.id));
      if (!requested.has(previous.id) && (previous.code === leaf || (inner && removed.has(inner.parentItemId)))) {
        innerEquipment = undefined;
      }
      for (const kind of modelKinds) {
        if (parts[kind]) parts[kind] = parts[kind].filter(item => !removed.has(item.id));
      }
    }
    if (additions.length || settings) {
      const { quote, line } = props.context;
      if (!quote || !line) return;
      for (const { item, perUnit } of additions) {
        parts[item.kind] = [...(parts[item.kind] ?? []), quotePart(item, perUnit)];
      }
      const controller = new AbortController();
      pending.current = controller;
      setChecking(true);
      try {
        // A part can fit by itself but collide with other picks or exceed its fitted quantity.
        const result = await previewQuoteAssembly(quote, line, props.revision,
          { ...fields, catalogParts: parts, innerEquipment }, controller.signal);
        if (controller.signal.aborted) return;
        const issue = settings ? result.invalid[0] : result.invalid.find(row => requested.has(row.id) || !invalid.has(row.id));
        const matched = new Map(result.options.map(item => [item.id, item]));
        const stale = additions.find(({ item, perUnit }) => {
          const current = matched.get(item.id);
          return !current || current.revision !== item.revision || current.kind !== item.kind ||
            current.parentItemId !== item.parentItemId || (current.fixed && current.perUnit !== perUnit);
        });
        if (!result.ready || stale || issue) {
          if (!result.ready || stale) retry();
          const part = additions.find(({ item }) => item.id === issue?.id) ?? stale;
          throw new Error((part ? "「" + optionName(part.item) + "」" : "") +
            (issue?.reason || result.message || "附件适配信息已更新，请重新匹配。"));
        }
        if (settings && (!result.innerEquipment || result.innerEquipment.parentItemId !== choice?.parent?.id)) {
          throw new Error(result.message || "内门板配置已变化，请重新匹配。");
        }
        accept(parts, result, fields.doorLock, innerEquipment ?? null);
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setChecking(false);
        }
      }
    }
    onChange(parts, innerEquipment);
    setChoice(undefined);
    showQuoteToast({ tone: "success", message: settings ? "已更新内门配件" : additions.length > 1 ? "已添加 " + additions.length + " 项选配"
      : additions.length ? (previous ? "已调整选配" : "已添加选配") + "「" + additions[0].item.name + "」"
      : "已移除「" + previous?.name + "」" });
  }

  const lockControl = lock && props.onDoorLock && (data.ready || lock.value !== "stock")
    && (!configuration || lock.options.length > 1 || lock.value !== "stock") && <QuoteDoorLock
    context={props.context} revision={props.revision} fields={fields} lock={lock} invalid={invalid}
    trigger={lockTrigger} disabled={disabled || checking || Boolean(choice)}
    onApply={(value, result) => {
      accept(fields.catalogParts, result, value);
      props.onDoorLock?.(value);
    }} />;
  // An omitted lock has no part or quantity. Keep its recovery action out of the bill of materials.
  const lockStatus = !lockRow && (lock && lockControl
    ? <span className="assembly-door-lock">{lock.current}{lockControl}</span>
    : snapshot?.doorLock && !standards.length && <small>门锁 · {snapshot.doorLock.current}</small>);

  function renderNode(node: AssemblyNode): ReactNode {
    return renderLine(node, node.children.map(renderNode));
  }

  function renderStandard(line: UnitLine): ReactNode {
    const original = index.get(canonical(line.id));
    // The board is structural. No picker, amount editor or order item exists for it.
    const node: AssemblyNode = original ?? { ...line, code: "", total: null, title: "", children: [] };
    const links = view?.children.get(line.id) ?? [];
    const children = [
      ...links.map(child => renderStandard(child)),
      ...node.children.filter(child => child.selected).map(renderNode),
    ];
    return renderLine(node, children, line);
  }

  function renderLine(node: AssemblyNode, children: ReactNode[], line?: UnitLine): ReactNode {
    const part = node.selected;
    const live = part && onChange && data?.ready ? data.options.find(item => item.id === part.id) : undefined;
    const reason = part && (invalid.get(part.id) || (included.has(part.id) ? "当前柜体已含此标配，请核对并移除。" : ""));
    const parent = node.parentItemId && index.get(canonical(node.parentItemId));
    const panel = inner?.parentItemId === node.id && inner.options.length ? inner : undefined;
    const canAdd = line?.kind !== "plate" && onChange && !reason && (Boolean(panel) || options.some(item => childOf(item, node.id) &&
      !selected.some(chosen => chosen.id === item.id)));
    const amount = line ? { unit: line.unit, perUnit: line.perUnit,
      total: line.perUnit == null ? null : usage(line.perUnit, fields.quantity) } : selectionAmount(node, fields);
    const quantities = <Amounts part={amount} total={showTotals ? amount.total : undefined} />;
    const label = (node === lockRow && inner && !line ? "外门 · " : "") + (line?.name ?? node.name);
    const name = <span className="assembly-name" title={[label, node.title].filter(Boolean).join(" · ")}>{label}</span>;
    return <AssemblyLine key={node === lockRow ? "door-lock" : line?.id ?? node.id}
      invalid={Boolean(reason)} actions={Boolean(canAdd || (part && onChange))}>
      {node === lockRow && lockControl ? <span className="assembly-door-lock">{name}{lockControl}</span> : name}
      {part && canPick && !reason && live ? <button className="assembly-adjust" type="button" title="调整附件或数量" aria-label={"调整" + part.name}
        onClick={event => {
          returnTo.current = event.currentTarget;
          setChoice({ initial: part, parent: parent || undefined });
        }}>{quantities}</button> : quantities}
      {(canAdd || (part && onChange)) && <span className="assembly-actions">
        {canAdd && <Button type="button" variant="ghost" size="sm" disabled={disabled || checking || !data?.ready}
          aria-haspopup="dialog" aria-label={"为" + node.name + "添加附件"} title={"添加" + node.name + "配件"}
          onClick={event => { returnTo.current = event.currentTarget; setChoice({ parent: node, inner: panel }); }}>
          <Plus size={14} aria-hidden />
        </Button>}
        {part && <button type="button" disabled={disabled || checking || loading} className="price-remove" title={"移除" + part.name}
          aria-label={"移除" + part.name} onClick={() => change(part)}><Trash2 size={14} aria-hidden /></button>}
      </span>}
      {reason && <small role="alert">待处理 · {reason}</small>}
      {children.length > 0 && <ul className="assembly-children" aria-label={node.name + "配件"}>
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>}
    </AssemblyLine>;
  }

  if (!onChange && snapshot && !count && !selected.length && !lockStatus) return null;
  return <section aria-label="附件" className="quote-assembly" aria-busy={loading || undefined}>
    <div className="price-material-heading">
      <h3 title={origin}>附件</h3>
      {onChange && <Button ref={entry} size="sm" variant="ghost" type="button" disabled={!canPick}
        title={data?.ready && !options.length ? emptyMessage : undefined}
        onClick={() => { returnTo.current = entry.current; setChoice({}); }}><Plus size={14} aria-hidden />添加附件</Button>}
    </div>
    {!onChange && !snapshot && <p className="assembly-hint">历史选型未记录标配明细。</p>}
    {(loading || message) && !data?.ready && <p className="assembly-hint" role={loading ? undefined : "status"}>
      {loading ? <TimedLoad compact label="正在匹配当前柜体" /> : message}
    </p>}
    {error && <div className="assembly-retry">
      <p role="alert">{error}</p><Button type="button" size="sm" variant="ghost" onClick={retry}>重试匹配</Button>
    </div>}
    {lockStatus}
    {count > 0 && <div className="assembly-standard"><Accordion key={props.context.line} defaultOpen={-1} items={[{
      title: <span className="assembly-summary" title={origin}>标配
        <span key={count} aria-live="polite">{count} 项</span>
        {snapshot && <small>确认时的标配</small>}
      </span>,
      content: <>
        {amountLabels}
        {view ? view.groups.map(group => <div className="assembly-unit-group" key={group.name}>
          <div>{group.name}<span>{group.items.length} 项</span></div>
          <ul aria-label={group.name + "标配"}><AnimatePresence initial={false}>
            {group.items.filter(line => !line.parent).map(renderStandard)}
          </AnimatePresence></ul>
        </div>) : <ul aria-label="标配清单"><AnimatePresence initial={false}>{standards.map(renderNode)}</AnimatePresence></ul>}
      </>,
    }]} /></div>}
    <div className="assembly-selected">
      {optional.length > 0 && <>
        <div className="assembly-heading"><strong className="assembly-summary">选配
          <span key={optional.length} aria-live="polite">{optional.length} 项</span>
        </strong></div>
        {amountLabels}
      </>}
      <ul aria-label="选配清单"><AnimatePresence initial={false}>{optional.map(renderNode)}</AnimatePresence></ul>
    </div>
    {emptyCatalog && <div className="assembly-retry">
      <p role="status" className="assembly-hint">{emptyMessage}</p>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={retry}>重新匹配</Button>
    </div>}
    <Dialog open={Boolean(choice)} onOpenChange={open => { if (!open) cancel(); }}>
      <DialogContent title={choice?.independent ? "添加独立附件" : choice?.initial ? "调整附件"
        : choice?.parent ? "为" + choice.parent.name + "添加附件" : "添加附件"}
        className={"arc-workbench-theme assembly-picker-dialog" + (choice?.inner && !pickerOptions.length ? " assembly-inner-dialog" : "")}
        aria-describedby={undefined} closeLabel="关闭附件选择"
        onCloseAutoFocus={event => {
          event.preventDefault();
          const button = returnTo.current;
          (button?.isConnected ? button : entry.current)?.focus({ preventScroll: true });
        }}>
        {choice && <AccessoryPicker directory={catalog} options={pickerOptions} inner={choice.inner}
          positions={positions.current} path={JSON.stringify([props.context.quote, props.context.line,
            choice.independent ? "independent" : choice.parent?.id ?? "cabinet"])}
          notice={error || message} refreshing={refreshing || loading} checking={checking}
          independent={Boolean(choice.independent)} selected={selected} initial={choice.initial}
          quantity={fields.quantity} disabled={disabled || checking || refreshing || !data?.ready ||
            (!choice.inner && !canPick) || Boolean(choice.independent && invalid.size)}
          cancel={cancel} refresh={retry}
          save={(additions, settings) => choice.independent ? addSeparate(additions) : change(choice.initial, additions, settings)} />}
      </DialogContent>
    </Dialog>
  </section>;
}
