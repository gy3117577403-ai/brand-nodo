import { specificationLabel } from "./material-specification";
import { attachmentCategories, attachmentCategory } from "./attachment-categories";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { materialsChanged, notifyMaterialsChanged, notifyScopeChanged } from "./material-events";
import { interrupted } from "./material-network";
import { invalidateMaterialScopes } from "./workspace-snapshot";
import { catalogModelNote } from "./inner-panel-preview";
import { excludedModel, includesModel } from "./mount-scope-data";
import { Root as DirectoryRoot } from "@radix-ui/react-dialog";
import { Box, Check, ChevronDown, Ellipsis, History, ListChecks, Minus, Plus, Settings2 } from "lucide-react";
import FloatingButtonGroup from "./arc/floating-button-group/floating-button-group";
import type { FilterChip } from "./arc/filter-toolbar/filter-toolbar";
import { cabinetView, cabinetName as modelName, distinctGroups, cabinetShortName, inZone, progress, removalTarget } from "./material-zone";
import { CabinetStrip, MaterialProgress, progressField, statusFilter, useCabinetScope } from "./material-zone-controls";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { motionTokens } from "./arc/motion-tokens";
import { Select } from "./arc/select/select";
import { amount, materialRequest, priceLabels, type CabinetTarget, type MaterialCatalog,
  type ModelKind, type PriceKind, type PriceList, type PriceRecord } from "./price-library-api";
import "./material-management.css";
import { BulkRates, PriceTrail } from "./material-pricing";
import { configuration } from "./standard-config";
import { RuleEditor, StandardBadge } from "./standard-rules";
import { StandardPreview } from "./standard-preview";
import { BomStudio } from "./bom-studio";
import {DefinitionStudio} from "./definition-studio";
import { FitStudio } from "./fitting-studio";
import {MountReviewLibrary} from "./mount-review-library";
import { DirectoryPanel, DirectoryChanges, editTitle, quickEdit, type CabinetRemoval, type DirectoryChange, type DirectoryEdit, type Launch } from "./material-directory";

type Data = Pick<PriceList, "items" | "canManage" | "canInspect" | "materialCatalog" | "picking"> & { canMaintain?: boolean };
type Action = "scope" | "category" | "move" | "history" | "configure" | "standards";
type Job = { scope?: string; action: Action; rows: PriceRecord[]; launch?: Launch; origin?: ReturnType<typeof directoryOrigin>; preset?: { mode: "append" | "remove"; target: string } };
type Assignment = { version: number; kind: ModelKind; targets: string[]; category: string | null; aeRule?: boolean };
type Change = Pick<PriceRecord, "id" | "name" | "code" | "specification" | "cabinetGroup"> & {
  before: Assignment; after: Assignment; beforeNames?: string[]; afterNames?: string[]; originalCategory: string; targetCategory: string;
  refs: { quotes: number; receipts: number; drafts: number; projects: number }; price?: string | null; unit?: string;
};
type Preview = { directory: DirectoryChange[]; changes: Change[]; check: string; skipped: number; action: string };
export type Proposal = { plan: Preview; input: object };
type Batch = { directory: DirectoryChange[]; id: number; changes: Change[]; action: string; actor: string; created: string; restoredFrom?: number };
const other = (kind: PriceKind) => kind === "accessory" ? "auxiliary" : "accessory";
const titles = { standards: "配置规则", scope: "适用柜型", move: "迁移物料", category: "修改分类", history: "变更记录", configure: "目录管理" };
const message = (error: unknown) => error instanceof Error ? error.message : "未能完成操作，请稍后重试。";

function labels(targets: string[], info?: MaterialCatalog) {
  if (!targets.length) return ["柜型待分类"];
  return targets.map(code => {
    if (code === "*") return "通用";
    const entry = info?.cabinetIndex[code];
    return entry ? modelName(entry) + (entry.active ? "" : "（停用）") : code;
  });
}

export function MaterialTags({ item, info, full }: { item: PriceRecord; info?: MaterialCatalog; full?: boolean }) {
  if (!item.targets) return null;
  const list = labels(item.targets, info);
  return <span className="mat-tags" title={list.join("、")}>
    {!full && item.selectable === false && <span>仅供查看</span>}
    {item.applicable === false && <strong className="mat-warning">不适用</strong>}
    {list.slice(0, full ? undefined : 3).map((text, index) =>
      <span key={index} data-mark={!item.targets?.length ? "pending" : item.targets[0] === "*" ? "all" : "named"}>{text}</span>)}
    {!full && list.length > 3 && <span aria-label={list.slice(3).join("、")}>+{list.length - 3}</span>}
  </span>;
}

function pickerMatches(item: PriceRecord, filter: string) {
  const tags = item.targets ?? [];
  if (filter === "invalid") return item.applicable === false;
  if (item.applicable === false) return false;
  if (filter === "named") return tags.length > 0 && tags[0] !== "*";
  if (filter === "pending") return !tags.length;
  return !filter || tags.includes(filter);
}

// The menu item vanishes as the popover closes. Keep its screen position and
// the surviving toggle separately so the return trip and keyboard focus agree.
function directoryOrigin(button: HTMLButtonElement) {
  const rect = button.getBoundingClientRect();
  const menu = button.closest(".md-fly");
  const toggle = menu?.id ? document.querySelector<HTMLButtonElement>('button[aria-controls="' + CSS.escape(menu.id) + '"]') : null;
  const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;
  const style = {
    "--dir-x": centerX + "px", "--dir-y": centerY + "px",
    "--dir-w": rect.width + "px", "--dir-h": rect.height + "px",
  } as CSSProperties;
  return {style, focus: toggle ?? button};
}

export function useMaterials(data: Data, kind: PriceKind, query: string, filters: FilterChip[], filtered: PriceRecord[], compact = false,
  trialMatch?:(item:PriceRecord,scope:string)=>boolean,
  detach?:(rows:PriceRecord[],scope:string)=>void,
  scopeOf:(item:PriceRecord)=>PriceRecord=item=>item) {
  const [filter, setFilter] = useCabinetScope(!!data.picking);
  const filterKey = JSON.stringify([query, filters]);
  const [job, setJob] = useState<Job>();
  function edit(action:Action, row?:PriceRecord, launch?:Launch) {
    const trees = row?.standard?.trees;
    if(action==="standards" && row && trees) {
      const match = trees[filter] || Object.values(trees).find(code=>code===filter ||
        data.materialCatalog?.cabinetIndex[code]?.parent===filter);
      const target = match || (!data.materialCatalog?.cabinetIndex[filter] ? Object.values(trees)[0] : "");
      if(target) {
        window.dispatchEvent(new CustomEvent("nodo:open-standard", {detail:{target,item:row.id}}));
        return;
      }
    }
    setJob({action,rows:row?[row]:[],launch});
  }
  const openDirectory = (button: HTMLButtonElement, launch?: Launch) =>
    setJob({ action:"configure", rows:[], launch: launch ?? { tab:"family",
      scope:kind === "accessory" || kind === "auxiliary" ? kind : undefined }, origin:directoryOrigin(button) });
  const [rates,setRates] = useState(false);
  const [bom, setBom] = useState(false);
  const [simulation, setSimulation] = useState(false);
  const [definition,define]=useState<ModelKind>();
  const [trial,setTrial] = useState(false);
  const [review,showReview]=useState<{id?:string;scope?:string;pdf?:boolean;locate?:boolean}>();
  const [explicit, setBatch] = useState(false);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const batch = explicit || (compact && selected.length > 0);
  const [notice, setNotice] = useState("");
  const info = data.materialCatalog;
  const picking = data.picking;
  const manage = !!data.canManage;
  useEffect(() => {
    const clear = () => setNotice("");
    window.addEventListener(materialsChanged, clear);
    return () => window.removeEventListener(materialsChanged, clear);
  }, []);
  const pending = filtered.filter(row => !row.targets?.length && row.applicable !== false).length;
  useEffect(() => { setSelected([]); }, [filterKey, filter]);
  useEffect(() => {
    if (compact) setSelected(old => old.length ? old.filter(id => data.items.some(item => item.id === id)) : old);
  }, [data.items, compact]);
  useEffect(() => {
    setBatch(false); setAdding(false); setJob(undefined); setNotice("");
    if (picking) setFilter("");
  }, [kind, picking?.series, picking?.model]);
  useEffect(() => { setAdding(false); setBatch(false); }, [filter]);
  useEffect(() => {
    if (!picking && filter && info && !["*", "readonly", "pending", "noPurpose", "single", "multiple"].includes(filter)
        && !info.cabinetIndex[filter]?.active) setFilter("");
  }, [filter, info, picking]);
  const active = !picking && info?.cabinetIndex[filter]?.active ? info.cabinetIndex[filter] : undefined;
  const browsing = info && !picking;
  const selectedConfig = filters.find(f=>f.id === "config")?.value;
  if (selectedConfig && browsing) filtered = filtered.filter(row => configuration(row, info, filter).includes(selectedConfig));
  const current = new Map(browsing ? filtered.map(row => [row.id, progress(row, info, filter)] as const) : []);
  const selectedStates = filters.filter(statusFilter);
  const visible = filtered.filter(row => selectedStates.every(chip =>
    current.get(row.id)?.some(state => state === chip.value)));
  const covers = (item: PriceRecord) => !info || (picking ? pickerMatches(item, filter) :
    (adding && active ? !inZone(scopeOf(item), info, filter) : inZone(scopeOf(item), info, filter)||
      !!(manage&&!batch&&!adding&&trialMatch?.(item,filter))));
  function batchMode(value: boolean, add = false) {
    setBatch(value); setAdding(add); setSelected([]); setNotice("");
  }
  function associate(rows: PriceRecord[], target: string, mode: "append" | "remove") {
    if (mode === "remove" && detach) detach(rows, target);
    else setJob({action: "scope", rows, preset: {mode, target}});
  }
  function toggle(key: string) {
    setSelected(old => old.includes(key) ? old.filter(k => k !== key) : [...old, key]);
  }
  function tools(rows: PriceRecord[], priceRecord: (item: PriceRecord) => PriceRecord = item => item) {
    if (!info) return null;
    const chosen = rows.filter(row => selected.includes(row.id));
    const all = !!rows.length && chosen.length === rows.length;
    const preview = (action: Action) => setJob({ action, rows: chosen });
    const series = picking && info.families.find(f => f.code === picking.series);
    const quick = active;
    const remove = !!active && !adding;
    const hasUniversal = remove && chosen.some(row => scopeOf(row).targets?.includes("*"));
    const targetLabel = quick && (quick.parent ? cabinetShortName(quick) : modelName(quick));
    return <>
      {!compact && <div className="mat-tools" data-library={!picking || undefined}>
        {picking ? <label>{(info.cabinetIndex[picking.model] ? cabinetShortName(info.cabinetIndex[picking.model]) : picking.model) || series?.name || "选料"}
          <select value={filter} aria-label="选料范围"
            onChange={e => setFilter(e.target.value)}>
            <option value="">可选物料</option>
            <option value="*">通用</option>
            {!picking.strict && <option value="pending">柜型待分类（{pending}）</option>}
            <option value="named">指定柜型</option>
            {data.canInspect && <option value="invalid">查看不适用</option>}
          </select>
        </label> : <CabinetStrip info={info} items={filtered} scope={filter} select={setFilter} statuses={selectedStates} />}
        <span className="mat-count" role="status">{adding ? "可添加 " : ""}{picking ? rows.length : distinctGroups(rows).length} 项
          {picking && !filter && (picking.strict ? " · 严格筛选" : pending ? " · 含待分类" : "")}
          {picking && filter === "invalid" && " · 仅可预览"}
        </span>
        {browsing && !batch && <>
          {data.canMaintain && filter !== "readonly" && <Button size="sm" variant="secondary" type="button"
            disabled={!rows.some(r=>r.editable && r.selectable !== false)} onClick={()=>setRates(true)}>批量录价</Button>}
          <Button size="sm" variant="secondary" type="button" onClick={()=>setSimulation(true)}>标配预览</Button>
          <Button size="sm" variant="primary" type="button" onClick={()=>setBom(true)}>非标与 BOM</Button>
        </>}
        {manage && <>
          {active && !batch && <Button type="button" size="sm" variant="secondary" onClick={() => batchMode(true, true)}>
            <Plus size={15} />从库中添加</Button>}
          {!picking && <Button type="button" size="sm" onClick={()=>define(kind as ModelKind)}><Plus size={15}/>新增模型</Button>}
          {!picking && <Button type="button" size="sm" variant="secondary" onClick={()=>setTrial(true)}>
            <Box size={16}/>装配试装</Button>}
          {!picking&&<Button size="sm" variant="secondary" type="button" onClick={()=>showReview({})}><ListChecks size={16}/>三维装配规则</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={() => setJob({ action: "history", rows: [] })}>
            <History size={15} aria-hidden="true" />变更记录</Button>
          <Button type="button" size="sm" variant="ghost" onClick={e => openDirectory(e.currentTarget)}>
            <Settings2 size={15} aria-hidden="true" />目录管理</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => batchMode(!batch)}>
            <ListChecks size={16} aria-hidden="true" />{adding ? "取消添加" : batch ? "退出批量" : "批量管理"}</Button>
        </>}
      </div>}
      {browsing && rates && <BulkRates items={(chosen.length ? chosen : rows).map(priceRecord)} close={()=>setRates(false)}
        done={msg=>{setRates(false);setNotice(msg);}}/>}
      {browsing && bom && <BomStudio info={info} scope={filter} close={()=>setBom(false)}/>}
      {browsing && simulation && <StandardPreview info={info} scope={filter} close={()=>setSimulation(false)}/>}
      {manage && definition && <DefinitionStudio kind={definition} close={()=>define(undefined)} saved={s=>{define(undefined);setNotice(s);}}/>}
      {manage && !picking && review && <MountReviewLibrary open start={review} close={()=>{
        showReview(undefined);
        // Normal match writes already emit materialsChanged. A second reload on
        // close would replace the price button as the dialog returns focus.
        if(review.pdf)window.dispatchEvent(new Event("nodo:review-closed"));
      }}/>}
      {manage && trial && <FitStudio toBom={(draft,close)=><BomStudio info={info} scope={draft.spec.model} trial={draft} close={close}/>} preferLock={kind==="auxiliary"} close={()=>setTrial(false)}/>}
      {batch && manage && <div className="mat-batch" role="group" aria-label="批量管理">
        {adding && <strong>加入{targetLabel}</strong>}
        <label><input type="checkbox" checked={all} disabled={!rows.length}
          onChange={() => setSelected(all ? [] : rows.map(row => row.id))} />全选筛选结果</label>
        <span role="status">已选 {chosen.length} 项</span>
        {compact && <Button type="button" size="sm" variant="ghost" onClick={()=>batchMode(false)}>{adding?"取消添加":"退出批量"}</Button>}
        {!!chosen.length && <>
          {(!compact || adding) && <Button type="button" size="sm" variant="ghost" onClick={() => setSelected([])}>清空</Button>}
          {compact && data.canMaintain && chosen.some(i=>i.editable && !i.priceHidden) &&
            <Button type="button" size="sm" variant="secondary" onClick={()=>setRates(true)}>批量录价</Button>}
          {hasUniversal && <span className="mat-count">包含通用件，请在「适用柜型」中覆盖范围。</span>}
          <div className="zone-tray"><FloatingButtonGroup label="已选物料操作" size="sm" variant="floating" items={[
            ...(quick && filter !== "*" && filter !== "readonly" ? [{ id: "quick", label: remove ? "移出 " + removalTarget(quick) : "加入" + targetLabel,
              icon: remove ? <Minus size={15}/> : <Plus size={15}/>,
              disabled: hasUniversal,
              onSelect: () => associate(chosen, quick.code, remove ? "remove" : "append") }] : []),
            ...(!adding ? (["scope", "category", "move"] as const).filter(a=>a==="scope"||(!chosen.some(p=>p.kind!==chosen[0]?.kind))).map(action => ({
              id: action, label: action === "move" ? "移至" + priceLabels[other(chosen[0].kind)] : titles[action],
              onSelect: () => preview(action) })) : []),
          ]} /></div>
        </>}
      </div>}
      {notice && <div className="mat-notice" role="status">{notice}
        <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}>知道了</Button></div>}
      {job && manage && <ManageDialog info={info} job={{ ...job, scope: filter }} items={data.items}
        close={() => setJob(undefined)} done={text => {
          setJob(undefined); batchMode(false); setNotice(text);
        }} />}
    </>;
  }
  function action(item: PriceRecord) {
    if (!manage) return null;
    if (batch) return <span aria-hidden="true" className="mat-tick" data-selected={selected.includes(item.id)}>
      {selected.includes(item.id) && <Check size={16} />}</span>;
    return <button type="button" className="mat-more" aria-label={"管理 " + [item.name, item.code, item.specification].filter(Boolean).join(" ")}
      title="管理物料" onClick={e => { e.stopPropagation(); setJob({ action: "scope", rows: [item] }); }}>
      <Ellipsis size={19} aria-hidden="true" /></button>;
  }
  function badge(item: PriceRecord) {
    if (!browsing || item.selectable === false) return null;
    return <StandardBadge item={item} info={info} scope={filter}
      open={manage && !batch ? ()=>edit("standards",item) : undefined}/>;
  }
  return { tools, action, badge, scopeOf, notice:setNotice, batch: batch && manage, selected, toggle, rows: visible.filter(covers),
    filter, setFilter, active, adding, batchMode, openDirectory,
    clearRemoved:(ids:Set<string>)=>setSelected(old=>old.some(k=>ids.has(k))?old.filter(k=>!ids.has(k)):old),
    edit,
    review: (id?: string,pdf=false,door?:string,locate=false)=>showReview({id,pdf,locate,scope:door||(data.materialCatalog?.cabinetIndex[filter]?filter:undefined)}),
    create: (source?:ModelKind)=>define(source??(kind==="auxiliary"?"auxiliary":"accessory")),
    associate, test: ()=>setTrial(true), standard: ()=>setSimulation(true),
    bom: ()=>setBom(true), rates: ()=>setRates(true),
    status: browsing ? progressField(filtered.filter(covers), current, data.items.some(row => row.priceHidden), filters) : null };
}

export function MaterialDetail({ data, item: original, done }: { data: Data; item: PriceRecord; done: (text: string) => void }) {
  const [review,showReview]=useState(false);
  const [opened, setOpened] = useState(false);
  const [definition,define]=useState(false);
  const item = data.items.find(i => i.id === original.id) ?? original;
  return <div className="mat-detail">
    <span className="mat-category">附件分类　{item.purpose || "未分类"}</span>
    {item.selectable === false && <span className="mat-category">仅供查看，不能加入选料清单</span>}
    <span>适用柜型</span><MaterialTags item={item} info={data.materialCatalog} full />
    <MaterialProgress item={item} info={data.materialCatalog} full />
    {data.materialCatalog && item.selectable !== false && <StandardBadge item={item} info={data.materialCatalog} scope="" />}
    <PriceTrail item={item} done={done}/>
    {item.modelNote && <span className="mat-category">{catalogModelNote(item)}</span>}
    {data.canManage && data.materialCatalog && <>
      {!data.picking&&<Button type="button" variant="secondary" size="sm" onClick={()=>define(true)}>装配定义</Button>}
      {!data.picking&&inZone(item,data.materialCatalog,"AE")&&<>
        <Button type="button" variant="secondary" size="sm" onClick={()=>showReview(true)}>装配匹配</Button>
        {review&&<MountReviewLibrary open start={{id:item.id}} close={()=>showReview(false)}/>}
      </>}
      {definition&&<DefinitionStudio kind={item.kind as ModelKind} item={item} close={()=>define(false)} saved={s=>{define(false);done(s);}}/>}
      <Button type="button" variant="secondary" size="sm" onClick={() => setOpened(true)}>管理物料</Button>
      {opened && <ManageDialog job={{ rows: [item], action: "scope" }} items={data.items} info={data.materialCatalog}
        close={() => setOpened(false)} done={done} />}
    </>}
  </div>;
}

function TargetList({ info, targets, change }: { info: MaterialCatalog; targets: string[]; change: (v: string[]) => void }) {
  const [search, setSearch] = useState("");
  const [folded, setFolded] = useState<string[]>([]);
  const matches = (item: CabinetTarget) => [item.name, item.displayCode, item.code, ...item.aliases].join(" ")
    .toLowerCase().includes(search.trim().toLowerCase());
  function check(item: CabinetTarget, children: CabinetTarget[] = []) {
    const inherited = !!item.parent && targets.includes(item.parent);
    const active = targets.includes(item.code);
    return <label key={item.code}>
      <input type="checkbox" checked={active || inherited} disabled={inherited}
        onChange={() => change(active ? targets.filter(k => k !== item.code)
          : [...targets.filter(k => !children.some(m => m.code === k)), item.code])} />
      {modelName(item)}{children.length ? " · 全系列" : ""}
    </label>;
  }
  const rows = info.families.filter(f => matches(f) || f.models.some(matches));
  const hidden = targets.filter(t => !info.cabinetIndex[t]?.active);
  return <>
    <div className="dir-tools">
      <label className="mat-field"><input type="search" aria-label="搜索适用柜型" placeholder="搜索系列、柜型或编码"
        value={search} onChange={e => setSearch(e.target.value)} /></label>
      <span>已选 {targets.length} 项</span>
      <Button type="button" size="sm" variant="ghost" disabled={!targets.length} onClick={() => change([])}>清空选择</Button>
    </div>
    {!!hidden.length && <div className="mat-actions"><span>保留的原关联</span>{hidden.map(t =>
      <Button key={t} type="button" variant="secondary" size="sm" onClick={() => change(targets.filter(k => k !== t))}>
        {labels([t], info)[0]} ×</Button>)}</div>}
    <div className="mat-targets" role="group" aria-label="选择适用柜型">
      {rows.map(f => {
        if (!f.models.length) return check(f);
        const open = !folded.includes(f.code);
        return <div data-parent="true" key={f.code}>
          <div className="dir-family">
            <button type="button" className="dir-icon" aria-label={(open ? "折叠" : "展开") + f.name} aria-expanded={open}
              onClick={() => setFolded(open ? [...folded, f.code] : folded.filter(k => k !== f.code))}><ChevronDown size={16}/></button>
            {check(f, f.models)}
          </div>
          {open && f.models.filter(m => matches(f) || matches(m)).map(m => check(m))}
        </div>;
      })}
      {!rows.length && <p>没有匹配的柜型。</p>}
    </div>
  </>;
}

function CategoryList({ info, kind, items, category, change }: {
  info: MaterialCatalog; kind: ModelKind; items: PriceRecord[]; category?: string; change: (v: string) => void;
}) {
  const [search, setSearch] = useState("");
  const names = new Set(attachmentCategories(info.categories, [kind],
    items.filter(i => i.kind === kind).map(attachmentCategory)));
  const options = info.categories.filter(c => names.has(c.name));
  const visible = options.filter(c => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const missing = category && !options.some(c => c.name === category);
  return <>
    <label className="mat-field">附件分类<input type="search" aria-label="搜索附件分类" placeholder="搜索已有分类"
      value={search} onChange={e => setSearch(e.target.value)} /></label>
    <label className="mat-field"><select aria-label="选择附件分类" value={category === undefined ? "" : "v" + category}
      onChange={e => { change(e.target.value.slice(1)); setSearch(""); }}>
      <option disabled value="">请选择附件分类</option>
      {category && !visible.some(c => c.name === category) &&
        <option value={"v" + category} disabled>{category}{missing ? "（已停用或不适用）" : "（已选）"}</option>}
      {visible.map(c => <option key={c.name} value={"v" + c.name}>{c.name}</option>)}
      <option value="v">未分类</option>
    </select></label>
    {!visible.length && <p>{search ? "没有匹配的分类。" : "当前库尚无可用分类。"}可以直接新增分类。</p>}
  </>;
}

function ChangeList({ changes, info, compact=false }: { changes: Change[]; info: MaterialCatalog; compact?: boolean }) {
  function caption(state: Assignment, category: string, names?: string[]) {
    const fallback = ["自制件", "采购件", "附件", "辅料", "外购件"].includes(category) ? "" : category;
    const use = (state.category ?? fallback) || "用途未分类";
    return [priceLabels[state.kind], use, (names ?? labels(state.targets, info)).join("、"),
      state.aeRule?"历史手动登记":""].filter(Boolean).join(" · ");
  }
  if (!changes.length) return null;
  if(compact && changes.every(c=>c.cabinetGroup)){
    const groups=new Map<string,Change[]>();
    for(const change of changes){
      const key=change.cabinetGroup!;
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key)!.push(change);
    }
    return <ul className="mat-changes">{Array.from(groups,([key,entries])=><li key={key}>
      <strong>{entries[0].name}</strong>
      {[...new Set(entries.map(c=>caption(c.before,c.originalCategory,c.beforeNames)+" → "+
        caption(c.after,c.targetCategory,c.afterNames)))].map(label=><span key={label}>{label}</span>)}
    </li>)}</ul>;
  }
  return <ul className="mat-changes">{changes.map(c => <li key={c.id}>
    <strong>{[c.name, c.code, c.specification].filter(Boolean).join(" · ")}</strong>
    <span>{caption(c.before, c.originalCategory, c.beforeNames)} → <b>{caption(c.after, c.targetCategory, c.afterNames)}</b></span>
    {c.before.aeRule&&!c.after.aeRule&&<span>已撤销历史手动登记</span>}
    <small>{c.price !== undefined && (amount(c.price) + (c.price ? "/" + c.unit : "") + " · ")}
      报价明细 {c.refs.quotes} · 核算快照 {c.refs.receipts} · 工程草稿 {c.refs.drafts} · 工程预览 {c.refs.projects}</small>
  </li>)}</ul>;
}

function BatchHistory({ info, id, restore, busy }: {
  info: MaterialCatalog; id?: string; restore: (batch: number) => void; busy: boolean;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [before, setBefore] = useState(0);
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState("正在读取变更记录…");
  useEffect(() => {
    const request = new AbortController();
    setStatus("正在读取变更记录…");
    const query = new URLSearchParams({ id: id ?? "", before: String(before) });
    materialRequest<{ items: Batch[]; more: boolean }>("history?" + query, undefined, request.signal).then(data => {
      if (request.signal.aborted) return;
      setBatches(old => before ? [...old, ...data.items] : data.items);
      setMore(data.more);
      setStatus(!before && !data.items.length ? "暂无变更记录。" : "");
    }, error => { if (!request.signal.aborted) setStatus(message(error)); });
    return () => request.abort();
  }, [id, before]);
  return <>
    {batches.map(batch => <details key={batch.id} className="mat-history">
      <summary>#{batch.id}　{batch.action} · {summary(batch)}{batch.restoredFrom ? "（恢复自 #" + batch.restoredFrom + "）" : ""}
        <small>{batch.actor} · {new Date(batch.created).toLocaleString("zh-CN", { hour12: false })}</small>
      </summary>
      <DirectoryChanges changes={batch.directory} />
      <ChangeList changes={batch.changes} info={info} />
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => restore(batch.id)}>
        预览恢复整批</Button>
    </details>)}
    {status ? <p role="status">{status}</p> : more && <Button type="button" size="sm" variant="ghost"
      onClick={() => setBefore(batches[batches.length - 1].id)}>加载更早记录</Button>}
  </>;
}

function summary(plan: Preview | Batch) {
  const total=new Set(plan.changes.map(c=>c.cabinetGroup||c.id)).size;
  return (plan.directory?.length ? "目录 " + plan.directory.length + " 项 · " : "") + "物料 " + total + " 项";
}

export { materialsChanged };

function CabinetRemovalDialog({ job, info, close, commit }: {
  job?: CabinetRemoval; info: MaterialCatalog; close: () => void; commit: (proposal: Proposal) => Promise<void>;
}) {
  const [target, choose] = useState("");
  const [review, setReview] = useState<Proposal>();
  const [error, fail] = useState("");
  const [saving, save] = useState(false);
  const lock = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const blocked = !!job?.children.length;
  const transfer = !!job?.linked.length;
  const ready = !!job && !blocked && (!transfer || !!target);
  const kind = job?.entry.kind === "family" ? "系列" : "柜型";
  const name = job?.entry.name ?? "";
  const archived = review?.plan.directory[0]?.after.status === "disabled";
  const action = archived ? "停用" : "删除";
  const affected = job?.linked ?? [];
  const made = affected.filter(row => row.kind === "accessory").length;

  useEffect(() => {
    if (!job || !ready) return;
    const controller = new AbortController();
    const input = {action: "directory", revision: job.revision, task: "delete",
      kind: job.entry.kind, keys: [job.entry.key], ...(target ? { to: target } : {})};
    materialRequest<Preview>("preview", input, controller.signal).then(plan => {
      if (!controller.signal.aborted) setReview({plan, input});
    }, reason => {
      if (!controller.signal.aborted) fail(message(reason));
    });
    return () => controller.abort();
  }, [job, ready, target]);

  function resetTarget(next: string) {
    choose(next); setReview(undefined); fail("");
  }
  function dismiss() {
    if (!lock.current) { resetTarget(""); close(); }
  }
  async function confirm() {
    if (!review || !ready || lock.current) return;
    lock.current = true;
    save(true);
    try {
      await commit(review);
      resetTarget("");
      close();
    } catch (reason) {
      fail(message(reason));
      setReview(undefined);
    } finally {
      lock.current = false;
      save(false);
    }
  }

  const title = blocked ? "暂时无法删除「" + name + "」" :
    (archived ? "停用" : "删除") + kind + "「" + name + "」？";
  const description = blocked ? "请先将以下柜型移至其他系列，或返回列表停用整个系列。" :
    archived ? "历史单据引用了这个" + kind + "，只能停用。停用后不能再用于新选料，原单据保持不变。" :
    transfer ? "先为关联物料选择新的适用范围，再核对变更。物料和价格会保留。" :
    review ? "没有关联物料或历史引用。删除后可在目录状态的「已删除」中恢复。" :
    "同时检查自制件库、采购件库和历史单据。";
  return <Dialog open={!!job} onOpenChange={open => { if (!open) dismiss(); }}>
    <DialogContent className="arc-workbench-theme dir-removal" title={title} description={description}
      closeLabel="关闭删除确认" onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (job?.trigger.isConnected) job.trigger.focus({preventScroll:true});
        else document.querySelector<HTMLInputElement>('.dir-panel input[type="search"]')?.focus({preventScroll:true});
      }}>
      <div className="dir-removal-body">
        {blocked ? <ul className="dir-blockers">{job.children.map((child,i) => <li key={i}>{child}</li>)}</ul> : <>
          {transfer && job && <>
            <details className="dir-affected">
              <summary>关联 {affected.length} 项物料　自制件 {made} · 采购件 {affected.length - made}</summary>
              <ul>{affected.map(row => <li key={row.id}>{[row.name,row.code,row.specification].filter(Boolean).join(" · ")}</li>)}</ul>
            </details>
            {job.options.length ? <Select label="转移关联物料至" options={job.options} value={target}
              placeholder="选择系列或柜型" disabled={saving} popupClassName="arc-workbench-theme"
              onValueChange={next => { if (next !== target) resetTarget(next); }}/>
              : <p>没有可用的转移目标，请先新增或启用其他系列或柜型。</p>}
          </>}
          <div role="status" aria-live="polite">
            {error ? <p className="mat-warning">{error}</p> : ready && !review ? "正在核对关联…" :
              review && transfer ? <details className="dir-affected">
                <summary>将转移 {review.plan.changes.length} 项物料，查看明细</summary>
                <ChangeList info={info} changes={review.plan.changes}/>
              </details> : archived ? "可在「已停用」中重新启用。" : null}
          </div>
        </>}
        <div className="dir-removal-actions">
          <Button ref={cancel} type="button" variant="secondary" disabled={saving}
            onClick={dismiss}>{blocked || error ? "返回目录" : "取消"}</Button>
          {!blocked && !error && <Button type="button" variant="danger" loading={saving}
            disabled={!review || saving} onClick={confirm}>{transfer ? "转移并" + action : "确认" + action}</Button>}
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}

function ManageDialog({ info, job, items, close, done }: {
  info: MaterialCatalog; job: Job; items: PriceRecord[]; close: () => void; done: (text: string) => void;
}) {
  const { rows } = job;
  const [studio,setStudio] = useState(false);
  const one = rows.length === 1 ? items.find(i => i.id === rows[0].id) ?? rows[0] : undefined;
  const [action, setAction] = useState(job.action);
  const [initialScope] = useState(()=>one ? cabinetView(items,info)(one).targets : undefined);
  const [mode, setMode] = useState(job.preset?.mode ?? (one ? initialScope?.includes("*") ? "all" : "replace" : "append"));
  const [targets, setTargets] = useState(job.preset ? [job.preset.target] : initialScope?.filter(k => k !== "*") ?? []);
  const [category, setCategory] = useState<string | undefined>(one?.purpose || undefined);
  const [launch, setLaunch] = useState<Launch | undefined>(job.action === "configure" ? job.launch ?? { tab: "family" } : undefined);
  const [dirEdit, setDirEdit] = useState<DirectoryEdit | undefined>(() => quickEdit(launch));
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<Proposal>();
  const [removal, setRemoval] = useState<CabinetRemoval>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = rows[0]?.kind === "auxiliary" ? "auxiliary" : "accessory";
  const destination = other(rows[0]?.kind);
  const focus = useRef<HTMLElement | null>(job.origin?.focus ?? document.activeElement as HTMLElement);
  const [leaving, setLeaving] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const inspectorBack = useRef<((escape: boolean) => boolean) | null>(null);
  // Size the scrollable tree at its final height before restoring its position.
  // Only the outside edge interpolates between list, form and confirmation.
  const lastHeight = useRef(0);
  useLayoutEffect(() => {
    const dialog = launch && panel.current?.closest<HTMLElement>(".dir-dialog");
    const from = lastHeight.current;
    lastHeight.current = dialog?.offsetHeight ?? 0;
    if (!dialog || leaving || !from || from === lastHeight.current ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = dialog.animate([
      { height: from + "px", overflow: "clip" },
      { height: lastHeight.current + "px", overflow: "clip" },
    ], { duration: motionTokens.duration.standard * 1000, easing: "cubic-bezier(" + motionTokens.ease.standard.join(",") + ")" });
    return () => animation.cancel();
  }, [launch, dirEdit, preview, leaving]);
  function directory(next?: Launch) {
    setLaunch(next); setDirEdit(quickEdit(next)); setError(""); setNotice(""); panel.current?.scrollTo(0, 0);
  }
  function back() {
    if (busy || removal || leaving) return;
    if (!preview && !dirEdit && inspectorBack.current?.(false)) return;
    setError("");
    if (preview) setPreview(undefined);
    else if (dirEdit && !launch?.quick) setDirEdit(undefined);
    else if (launch && rows.length) directory();
    else if (job.origin) {
      // An early Esc should reverse from the current visual position, never jump to full size.
      const surface = panel.current?.closest<HTMLElement>(".dir-dialog");
      if (surface) {
        const style = getComputedStyle(surface);
        surface.style.setProperty("--dir-now", style.transform);
        if (style.clipPath !== "none") surface.style.setProperty("--dir-shape", style.clipPath);
        surface.style.setProperty("--dir-alpha", style.opacity);
      }
      setLeaving(true);
    } else close();
  }
  const log = action === "history";
  const canPreview = action === "scope" ? mode === "all" || mode === "pending" || !!targets.length
    : action !== "category" || category === "" || info.categories.some(c =>
      c.name === category && (c.scope === "both" || c.scope === scope));
  const input = { action, ids: rows.map(item => item.id), ...(action === "move" ? { kind: destination }
    : action === "category" ? { category, clear: category === "", existingOnly: true } : { mode: mode === "pending" ? "replace" : mode, targets: mode === "pending" ? [] : targets }) };
  const reviewedPreset=useRef(false);
  useEffect(()=>{
    if(!job.preset||reviewedPreset.current||!rows.length)return;
    reviewedPreset.current=true;
    check(input);
  },[]);
  async function run(request: () => Promise<void>) {
    if (busy) return;
    setError(""); setBusy(true);
    try { await request(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  function check(payload: object) {
    setNotice("");
    void run(async () => {
      const scopeOnly = "action" in payload && payload.action === "scope";
      const plan = await materialRequest<Preview>("preview", payload, undefined, scopeOnly ? {assignment:true} : undefined);
      if (scopeOnly) {
        for (const change of plan.changes) {
          const item = items.find(i => i.id === change.id);
          if (!item) throw new Error("物料已变化，请刷新后再操作。");
          const blocked = excludedModel(item);
          if (blocked && includesModel(change.after.targets, info, blocked) &&
              !includesModel(change.before.targets, info, blocked)) {
            throw new Error("「" + change.name + "」不适用于 AE 箱" +
              (blocked === "AE-202" ? "双开门" : "单开门") + "，请调整适用柜型。");
          }
        }
      }
      setPreview({ plan, input: payload });
      panel.current?.scrollTo(0, 0);
    });
  }
  async function commit({plan, input}: Proposal) {
      const scopeOnly = "action" in input && input.action === "scope";
      const result = await materialRequest<{ id: number }>("apply", { ...input, check: plan.check }, undefined,
        scopeOnly ? {assignment:true} : undefined).catch(error => {
          if (!scopeOnly || !interrupted(error)) throw error;
          setPreview(undefined);
          invalidateMaterialScopes();
          notifyMaterialsChanged();
          throw new Error("未收到保存回执，正在核对列表，请勿重复提交。");
        });
      const text = removal ? "已" + (plan.directory[0].after.status === "disabled" ? "停用" : "删除") +
        "「" + removal.entry.name + "」。可在变更记录 #" + result.id + " 中恢复。" :
        plan.action + "完成，" + summary(plan) + "。可在变更记录 #" + result.id + " 中查看或恢复。";
      if (scopeOnly) notifyScopeChanged(plan.changes);
      else notifyMaterialsChanged();
      if (!launch || (launch.quick && !rows.length)) { done(text); return; }
      setPreview(undefined);
      setDirEdit(undefined);
      setRefresh(n => n + 1);
      const created = plan.directory.find(d => !d.before)?.after;
      const patch = plan.changes.find(c => c.id === one?.id);
      if (action === "scope" && mode === "replace" && patch && one &&
          JSON.stringify(targets) === JSON.stringify(one.targets)) setTargets(patch.after.targets);
      const renamed = plan.directory.find(d => d.before?.kind === "category" && d.before.name === category);
      if (renamed) setCategory(renamed.after.status === "active" ? renamed.after.name : patch?.after.category ?? undefined);
      if (launch.quick && created?.kind === launch.quick) {
        if (created.kind === "category") setCategory(created.name);
        else {
          if (mode === "all" || mode === "pending" || mode === "remove") { setMode("replace"); setTargets([created.key]); }
          else if (!targets.includes(created.parent)) setTargets([...targets, created.key]);
        }
        directory();
        setNotice("已新增并选中「" + created.name + "」。请预览并确认物料变更。");
      } else setNotice(text);
      if (!removal) panel.current?.scrollTo(0, 0);
  }
  function apply() {
    if (preview) void run(() => commit(preview));
  }
  if (action === "standards" && one) return <RuleEditor item={one} info={info} scope={job.scope || ""}
    close={()=>job.action === "standards" ? close() : setAction(job.action)} done={done}/>;
  // Arc DialogContent supports a Radix root for CSS-driven presence. Leave the
  // other material dialogs on Arc's standard spring.
  const Root = job.origin ? DirectoryRoot : Dialog;
  const fieldPreview = !!preview && (dirEdit?.task === "edit" || dirEdit?.task === "add");
  return <Root open={!leaving} onOpenChange={open => { if (!open) back(); }}>
    <DialogContent className={"arc-workbench-theme mat-dialog" + (launch ? " dir-dialog" : "")}
      data-dir-origin={job.origin ? "" : undefined} style={job.origin?.style}
      onAnimationEnd={job.origin ? event => {
        const dialog = event.currentTarget;
        if (event.target === dialog && dialog.dataset.state === "open") dialog.dataset.dirSettled = "";
      } : undefined}
      title={preview ? "确认" + preview.plan.action
      : launch ? dirEdit ? editTitle(dirEdit) : titles.configure
      : rows.length ? "管理物料" : titles[action]} closeLabel="关闭"
      description={fieldPreview ? undefined : preview ? summary(preview.plan) + (preview.plan.skipped && !preview.plan.changes[0]?.cabinetGroup ? " · 跳过 " + preview.plan.skipped + " 项" : "")
        : launch ? undefined
        : one ? [one.name, one.code, specificationLabel(one)].filter(Boolean).join(" · ")
        : rows.length ? priceLabels[rows[0].kind] + " · 已选 " + rows.length + " 项" : undefined}
      {...(launch && (!preview || fieldPreview) ? { "aria-describedby": undefined } : {})}
      onEscapeKeyDown={launch && !preview ? event => {
        // Radix sees Escape in capture, before the search field or IME can consume it.
        const input = event.target;
        if (event.isComposing || (input instanceof HTMLInputElement && input.type === "search" && input.value) ||
            (!busy && inspectorBack.current?.(true))) {
          event.preventDefault();
        }
      } : undefined}
      onCloseAutoFocus={event => {
        if (focus.current?.isConnected) { event.preventDefault(); focus.current.focus({ preventScroll: true }); }
        if (leaving) close();
      }}>
      <div ref={panel} className="mat-body">
        {notice && !preview && !launch && <div className="mat-notice" role="status">{notice}
          <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}>知道了</Button></div>}
        {launch && <div hidden={!!preview}>
          <DirectoryPanel launch={launch} libraryItems={items} busy={busy} check={check} refresh={refresh} remove={setRemoval} cancel={back} notice={notice}
            inspectorBack={inspectorBack} commit={commit} setBusy={setBusy}
            edit={dirEdit} setEdit={setDirEdit} closeLabel={rows.length ? "返回物料" : "完成"}
            reset={() => { setError(""); setNotice(""); }} />
        </div>}
        {preview ? <>
          {!launch && (preview.plan.changes[0]?.cabinetGroup
            ? <p>按物料名称和型号整组调整，保留各规格的价格和装配。</p>
            : <p>保留原编号、价格、模型和历史单据。适用范围变更后，已有选料会在下次提交时重新检查。</p>)}
          <DirectoryChanges changes={preview.plan.directory} fieldsOnly={fieldPreview} />
          {fieldPreview ? !!preview.plan.changes.length && <details className="dir-affected">
            <summary>同步更新 {preview.plan.changes.length} 项物料分类</summary>
            <ul>{preview.plan.changes.map(c => <li key={c.id}>{[c.name,c.code,c.specification].filter(Boolean).join(" · ")}</li>)}</ul>
          </details> : <ChangeList changes={preview.plan.changes} info={info} compact />}
        </> : !launch && <>
          {!!rows.length && <div className="mat-actions" role="group" aria-label="物料操作">
            {(["scope", ...(one?.selectable && !one.standard?.trees ? ["standards" as const] : []), "category", "move", ...(one ? ["history" as const] : [])] as const).filter(key =>
              !rows.some(p=>p.kind!==rows[0]?.kind) || (key!=="category" && key!=="move")).map(key =>
              <Button type="button" key={key} size="sm" variant={key === action ? "primary" : "ghost"} aria-pressed={key === action}
                disabled={busy} onClick={() => { setError(""); setNotice(""); setAction(key); }}>
                {key === "move" ? "移至" + priceLabels[destination] : titles[key]}</Button>)}
            {one?.fitting && <Button type="button" size="sm" variant="secondary" disabled={busy}
              onClick={()=>setStudio(true)}><Box size={15}/>安装规则</Button>}
            {one && studio && <FitStudio toBom={(draft,close)=><BomStudio info={info} scope={draft.spec.model} trial={draft} close={close}/>} start={one.id} close={()=>setStudio(false)}/>}
          </div>}
          {action === "scope" && <>
            <label className="mat-field">设置方式<select value={mode} disabled={busy} onChange={e => {
              setMode(e.target.value); setTargets(e.target.value === "replace" ? one?.targets?.filter(k => k !== "*") ?? [] : []);
              setError("");
            }}>
              <option value="append">追加适用柜型</option><option value="remove">移除适用柜型</option>
              <option value="replace">覆盖适用柜型</option><option value="all">设为通用</option><option value="pending">取消全部柜型关联</option>
            </select></label>
            <div className="mat-actions">
              <Button type="button" size="sm" variant="secondary" onClick={() => directory({ tab: "family", quick: "model" })}>新增柜型</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => directory({ tab: "family", scope })}>管理目录</Button>
            </div>
            {mode === "pending" ? <p>移至总库的「未关联」，保留原档案与历史记录。</p>
              : mode === "all" ? <p>适用于全部系列及以后新增的柜型。</p>
              : <>
                <p>{mode === "remove" ? "移除系列将同时移除其下的柜型。移除最后一项后回到待分类。"
                  : "可多选。选择全系列后，自动包含该系列今后新增的柜型。"}</p>
                <TargetList info={info} targets={targets} change={setTargets} />
              </>}
          </>}
          {action === "category" && <>
            <CategoryList info={info} kind={scope} items={items} category={category} change={setCategory} />
            <div className="mat-actions">
              <Button type="button" size="sm" variant="secondary" onClick={() => directory({ tab: "category", quick: "category", scope })}>新增分类</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => directory({ tab: "category", scope })}>管理分类</Button>
            </div>
            <p>仅修改目录中的附件分类，保留原计价依据和适用柜型。</p>
          </>}
          {action === "move" && <p>将 {rows.length} 项从{priceLabels[rows[0].kind]}移至{priceLabels[destination]}。保留原价、附件分类和适用柜型，原库不再重复展示。</p>}
          {log && <BatchHistory info={info} id={one?.id} busy={busy} restore={batch => check({ action: "restore", batch })} />}
        </>}
      </div>
      {error && <p role="alert" className="mat-warning">{error}</p>}
      {(!launch || preview) && <div className="mat-footer">
        <Button type="button" size="sm" variant="secondary" disabled={busy}
          onClick={back}>{preview ? "返回修改" : "取消"}</Button>
        {preview ? <Button type="button" size="sm" disabled={busy} onClick={apply}>{busy ? "保存中…" : "确认变更"}</Button>
          : !launch && !log && <Button type="button" size="sm" disabled={busy || !canPreview} onClick={() => check(input)}>
            {busy ? "核对中…" : "预览变更"}</Button>}
      </div>}
      {launch && <CabinetRemovalDialog job={removal} info={info} close={() => setRemoval(undefined)} commit={commit}/>}
    </DialogContent>
  </Root>;
}
