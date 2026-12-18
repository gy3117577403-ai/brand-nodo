import { useEffect, useRef, useState } from "react";
import { Box, Check, ChevronDown, Ellipsis, History, ListChecks, Minus, Plus, Settings2 } from "lucide-react";
import FloatingButtonGroup from "./arc/floating-button-group/floating-button-group";
import type { FilterChip } from "./arc/filter-toolbar/filter-toolbar";
import { cabinetName as modelName, inZone, progress } from "./material-zone";
import { CabinetStrip, MaterialProgress, progressField, statusFilter, useCabinetScope } from "./material-zone-controls";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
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
import { DirectoryPanel, DirectoryChanges, type DirectoryChange, type Launch } from "./material-directory";

type Data = Pick<PriceList, "items" | "canManage" | "canInspect" | "materialCatalog" | "picking"> & { canMaintain?: boolean };
type Action = "scope" | "category" | "move" | "history" | "configure" | "standards";
type Job = { scope?: string; action: Action; rows: PriceRecord[]; launch?: Launch; preset?: { mode: "append" | "remove"; target: string } };
type Assignment = { kind: ModelKind; targets: string[]; category: string | null };
type Change = Pick<PriceRecord, "id" | "name" | "code" | "specification"> & {
  before: Assignment; after: Assignment; beforeNames?: string[]; afterNames?: string[]; originalCategory: string; targetCategory: string;
  refs: { quotes: number; receipts: number; drafts: number; projects: number }; price?: string | null; unit?: string;
};
type Preview = { directory: DirectoryChange[]; changes: Change[]; check: string; skipped: number; action: string };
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

export function useMaterials(data: Data, kind: PriceKind, query: string, filters: FilterChip[], filtered: PriceRecord[], compact = false) {
  const [filter, setFilter] = useCabinetScope(!!data.picking);
  const filterKey = JSON.stringify([query, filters]);
  const [job, setJob] = useState<Job>();
  const [rates,setRates] = useState(false);
  const [bom, setBom] = useState(false);
  const [simulation, setSimulation] = useState(false);
  const [definition,define]=useState(false);
  const [trial,setTrial] = useState(false);
  const [review,showReview]=useState<{id?:string;scope?:string}>();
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
    (adding && active ? !inZone(item, info, filter) : inZone(item, info, filter)));
  function batchMode(value: boolean, add = false) {
    setBatch(value); setAdding(add); setSelected([]); setNotice("");
  }
  function toggle(key: string) {
    setSelected(old => old.includes(key) ? old.filter(k => k !== key) : [...old, key]);
  }
  function tools(rows: PriceRecord[]) {
    if (!info) return null;
    const chosen = rows.filter(row => selected.includes(row.id));
    const all = !!rows.length && chosen.length === rows.length;
    const preview = (action: Action) => setJob({ action, rows: chosen });
    const series = picking && info.families.find(f => f.code === picking.series);
    const quick = active ?? (info.cabinetIndex.AE?.active ? info.cabinetIndex.AE : undefined);
    const remove = !!active && !adding;
    const hasUniversal = remove && chosen.some(row => row.targets?.includes("*"));
    const targetLabel = quick && (quick.parent ? quick.displayCode : modelName(quick));
    return <>
      {!compact && <div className="mat-tools" data-library={!picking || undefined}>
        {picking ? <label>{(info.cabinetIndex[picking.model]?.displayCode || picking.model) || series?.name || "选料"}
          <select value={filter} aria-label="选料范围"
            onChange={e => setFilter(e.target.value)}>
            <option value="">可选物料</option>
            <option value="*">通用</option>
            {!picking.strict && <option value="pending">柜型待分类（{pending}）</option>}
            <option value="named">指定柜型</option>
            {data.canInspect && <option value="invalid">查看不适用</option>}
          </select>
        </label> : <CabinetStrip info={info} items={filtered} scope={filter} select={setFilter} statuses={selectedStates} />}
        <span className="mat-count" role="status">{adding ? "可添加 " : ""}{rows.length} 项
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
          {!picking && <Button type="button" size="sm" onClick={()=>define(true)}><Plus size={15}/>新增模型</Button>}
          {!picking && <Button type="button" size="sm" variant="secondary" onClick={()=>setTrial(true)}>
            <Box size={16}/>装配试装</Button>}
          {!picking&&<Button size="sm" variant="secondary" type="button" onClick={()=>showReview({})}><ListChecks size={16}/>装配规则库</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={() => setJob({ action: "history", rows: [] })}>
            <History size={15} aria-hidden="true" />变更记录</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setJob({ action: "configure", rows: [] })}>
            <Settings2 size={15} aria-hidden="true" />目录管理</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => batchMode(!batch)}>
            <ListChecks size={16} aria-hidden="true" />{adding ? "取消添加" : batch ? "退出批量" : "批量管理"}</Button>
        </>}
      </div>}
      {browsing && rates && <BulkRates items={chosen.length ? chosen : rows} close={()=>setRates(false)}
        done={msg=>{setRates(false);setNotice(msg);}}/>}
      {browsing && bom && <BomStudio info={info} scope={filter} close={()=>setBom(false)}/>}
      {browsing && simulation && <StandardPreview info={info} scope={filter} close={()=>setSimulation(false)}/>}
      {manage && definition && <DefinitionStudio kind={kind as ModelKind} close={()=>define(false)} saved={s=>{define(false);setNotice(s);}}/>}
      {manage && !picking && review && <MountReviewLibrary open start={review} close={()=>showReview(undefined)}/>}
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
            ...(quick && filter !== "*" && filter !== "readonly" ? [{ id: "quick", label: (remove ? "移出" : "加入") + targetLabel,
              icon: remove ? <Minus size={15}/> : <Plus size={15}/>,
              disabled: hasUniversal,
              onSelect: () => setJob({ action: "scope", rows: chosen, preset: {
                mode: remove ? "remove" : "append", target: quick.code } }) }] : []),
            ...(!adding ? (["scope", "category", "move"] as const).map(action => ({
              id: action, label: action === "move" ? "移至" + priceLabels[other(kind)] : titles[action],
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
      open={manage && !batch ? ()=>setJob({action:"standards",rows:[item]}) : undefined}/>;
  }
  return { tools, action, badge, notice:setNotice, batch: batch && manage, selected, toggle, rows: visible.filter(covers),
    filter, setFilter, active, adding, batchMode,
    edit: (action:Action, row?:PriceRecord, launch?:Launch)=>setJob({action, rows:row?[row]:[],launch}),
    review: (id?: string)=>showReview({id,scope:filter}),
    create: ()=>define(true), test: ()=>setTrial(true), standard: ()=>setSimulation(true),
    bom: ()=>setBom(true), rates: ()=>setRates(true),
    status: browsing ? progressField(filtered.filter(covers), current, data.items.some(row => row.priceHidden), filters) : null };
}

export function MaterialDetail({ data, item: original, done }: { data: Data; item: PriceRecord; done: (text: string) => void }) {
  const [review,showReview]=useState(false);
  const [opened, setOpened] = useState(false);
  const [definition,define]=useState(false);
  const item = data.items.find(i => i.id === original.id) ?? original;
  return <div className="mat-detail">
    <span className="mat-category">用途分类　{item.purpose || "未分类"}</span>
    {item.selectable === false && <span className="mat-category">仅供查看，不能加入选料清单</span>}
    <span>适用柜型</span><MaterialTags item={item} info={data.materialCatalog} full />
    <MaterialProgress item={item} info={data.materialCatalog} full />
    {data.materialCatalog && item.selectable !== false && <StandardBadge item={item} info={data.materialCatalog} scope="" />}
    <PriceTrail item={item} done={done}/>
    {item.modelNote && <span className="mat-category">{item.modelNote}</span>}
    {data.canManage && data.materialCatalog && <>
      {!data.picking&&<Button type="button" variant="secondary" size="sm" onClick={()=>define(true)}>装配定义</Button>}
      {!data.picking&&inZone(item,data.materialCatalog,"AE")&&<>
        <Button type="button" variant="secondary" size="sm" onClick={()=>showReview(true)}>核对装配规则</Button>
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

function CategoryList({ info, kind, category, change }: {
  info: MaterialCatalog; kind: PriceKind; category?: string; change: (v: string) => void;
}) {
  const [search, setSearch] = useState("");
  const options = info.categories.filter(c => c.scope === "both" || c.scope === kind);
  const visible = options.filter(c => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const missing = category && !options.some(c => c.name === category);
  return <>
    <label className="mat-field">用途分类<input type="search" aria-label="搜索用途分类" placeholder="搜索已有分类"
      value={search} onChange={e => setSearch(e.target.value)} /></label>
    <label className="mat-field"><select aria-label="选择用途分类" value={category === undefined ? "" : "v" + category}
      onChange={e => { change(e.target.value.slice(1)); setSearch(""); }}>
      <option disabled value="">请选择用途分类</option>
      {category && !visible.some(c => c.name === category) &&
        <option value={"v" + category} disabled>{category}{missing ? "（已停用或不适用）" : "（已选）"}</option>}
      {visible.map(c => <option key={c.name} value={"v" + c.name}>{c.name}</option>)}
      <option value="v">用途未分类</option>
    </select></label>
    {!visible.length && <p>{search ? "没有匹配的分类。" : "当前库尚无可用分类。"}可以直接新增分类。</p>}
  </>;
}

function ChangeList({ changes, info }: { changes: Change[]; info: MaterialCatalog }) {
  function caption(state: Assignment, category: string, names?: string[]) {
    const fallback = ["自制件", "采购件", "附件", "辅料", "外购件"].includes(category) ? "" : category;
    const use = (state.category ?? fallback) || "用途未分类";
    return [priceLabels[state.kind], use, (names ?? labels(state.targets, info)).join("、")].filter(Boolean).join(" · ");
  }
  if (!changes.length) return null;
  return <ul className="mat-changes">{changes.map(c => <li key={c.id}>
    <strong>{[c.name, c.code, c.specification].filter(Boolean).join(" · ")}</strong>
    <span>{caption(c.before, c.originalCategory, c.beforeNames)} → <b>{caption(c.after, c.targetCategory, c.afterNames)}</b></span>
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
  return (plan.directory?.length ? "目录 " + plan.directory.length + " 项 · " : "") + "物料 " + plan.changes.length + " 项";
}

export const materialsChanged = "nodo-materials-changed";

function ManageDialog({ info, job, items, close, done }: {
  info: MaterialCatalog; job: Job; items: PriceRecord[]; close: () => void; done: (text: string) => void;
}) {
  const { rows } = job;
  const [studio,setStudio] = useState(false);
  const one = rows.length === 1 ? items.find(i => i.id === rows[0].id) ?? rows[0] : undefined;
  const [action, setAction] = useState(job.action);
  const [mode, setMode] = useState(job.preset?.mode ?? (one ? one.targets?.includes("*") ? "all" : "replace" : "append"));
  const [targets, setTargets] = useState(job.preset ? [job.preset.target] : one?.targets?.filter(k => k !== "*") ?? []);
  const [category, setCategory] = useState<string | undefined>(one?.purpose || undefined);
  const [launch, setLaunch] = useState<Launch | undefined>(job.action === "configure" ? job.launch ?? { tab: "family" } : undefined);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<{ plan: Preview; input: object }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = rows[0]?.kind === "auxiliary" ? "auxiliary" : "accessory";
  const destination = other(rows[0]?.kind);
  const focus = useRef<HTMLElement | null>(document.activeElement as HTMLElement);
  const panel = useRef<HTMLDivElement>(null);
  function directory(next?: Launch) {
    setLaunch(next); setError(""); setNotice(""); panel.current?.scrollTo(0, 0);
  }
  function back() {
    if (busy) return;
    setError("");
    if (preview) setPreview(undefined);
    else if (launch && rows.length) directory();
    else close();
  }
  const log = action === "history";
  const canPreview = action === "scope" ? mode === "all" || mode === "pending" || !!targets.length
    : action !== "category" || category === "" || info.categories.some(c =>
      c.name === category && (c.scope === "both" || c.scope === scope));
  const input = { action, ids: rows.map(item => item.id), ...(action === "move" ? { kind: destination }
    : action === "category" ? { category, clear: category === "", existingOnly: true } : { mode: mode === "pending" ? "replace" : mode, targets: mode === "pending" ? [] : targets }) };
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
      const plan = await materialRequest<Preview>("preview", payload);
      setPreview({ plan, input: payload });
      panel.current?.scrollTo(0, 0);
    });
  }
  function apply() {
    if (!preview) return;
    void run(async () => {
      const result = await materialRequest<{ id: number }>("apply", { ...preview.input, check: preview.plan.check });
      const { plan } = preview;
      const text = plan.action + "完成，" + summary(plan) + "。可在变更记录 #" + result.id + " 中查看或恢复。";
      window.dispatchEvent(new Event(materialsChanged));
      if (!launch || (launch.quick && !rows.length)) { done(text); return; }
      setPreview(undefined);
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
      panel.current?.scrollTo(0, 0);
    });
  }
  if (action === "standards" && one) return <RuleEditor item={one} info={info} scope={job.scope || ""}
    close={()=>job.action === "standards" ? close() : setAction(job.action)} done={done}/>;
  return <Dialog open onOpenChange={open => { if (!open) back(); }}>
    <DialogContent className={"arc-workbench-theme mat-dialog" + (launch ? " dir-dialog" : "")} title={preview ? "确认" + preview.plan.action
      : launch ? titles.configure
      : rows.length ? "管理物料" : titles[action]} closeLabel="关闭"
      description={preview ? summary(preview.plan) + (preview.plan.skipped ? " · 跳过 " + preview.plan.skipped + " 项" : "")
        : launch ? rows.length ? "保存目录后可返回原物料继续编辑。" : "维护两库的适用柜型、用途分类和选料范围。"
        : one ? [one.name, one.code, one.specification].filter(Boolean).join(" · ")
        : rows.length ? priceLabels[rows[0].kind] + " · 已选 " + rows.length + " 项" : undefined}
      onCloseAutoFocus={event => { if (focus.current?.isConnected) { event.preventDefault(); focus.current.focus({ preventScroll: true }); } }}>
      <div ref={panel} className="mat-body">
        {notice && !preview && <div className="mat-notice" role="status">{notice}
          <Button type="button" size="sm" variant="ghost" onClick={() => setNotice("")}>知道了</Button></div>}
        {launch && <div hidden={!!preview}>
          <DirectoryPanel launch={launch} busy={busy} check={check} refresh={refresh} cancel={() => rows.length ? directory() : close()}
            reset={() => { setError(""); setNotice(""); }} />
        </div>}
        {preview ? <>
          <p>保留原编号、价格、模型和历史单据。适用范围变更后，已有选料会在下次提交时重新检查。</p>
          <DirectoryChanges changes={preview.plan.directory} />
          <ChangeList changes={preview.plan.changes} info={info} />
        </> : !launch && <>
          {!!rows.length && <div className="mat-actions" role="group" aria-label="物料操作">
            {(["scope", ...(one?.selectable ? ["standards" as const] : []), "category", "move", ...(one ? ["history" as const] : [])] as const).map(key =>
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
              <option value="replace">覆盖适用柜型</option><option value="all">设为通用</option><option value="pending">设为柜型待分类</option>
            </select></label>
            <div className="mat-actions">
              <Button type="button" size="sm" variant="secondary" onClick={() => directory({ tab: "family", quick: "model" })}>新增柜型</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => directory({ tab: "family" })}>管理目录</Button>
            </div>
            {mode === "pending" ? <p>清空适用范围。已开启严格筛选的系列将隐藏该物料。</p>
              : mode === "all" ? <p>适用于全部系列及以后新增的柜型。</p>
              : <>
                <p>{mode === "remove" ? "移除系列将同时移除其下的柜型。移除最后一项后回到待分类。"
                  : "可多选。选择全系列后，自动包含该系列今后新增的柜型。"}</p>
                <TargetList info={info} targets={targets} change={setTargets} />
              </>}
          </>}
          {action === "category" && <>
            <CategoryList info={info} kind={scope} category={category} change={setCategory} />
            <div className="mat-actions">
              <Button type="button" size="sm" variant="secondary" onClick={() => directory({ tab: "category", quick: "category", scope })}>新增分类</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => directory({ tab: "category", scope })}>管理分类</Button>
            </div>
            <p>仅修改目录中的用途分类，保留原计价依据和适用柜型。</p>
          </>}
          {action === "move" && <p>将 {rows.length} 项从{priceLabels[rows[0].kind]}移至{priceLabels[destination]}。保留原价、用途分类和适用柜型，原库不再重复展示。</p>}
          {log && <BatchHistory info={info} id={one?.id} busy={busy} restore={batch => check({ action: "restore", batch })} />}
        </>}
      </div>
      {error && <p role="alert" className="mat-warning">{error}</p>}
      <div className="mat-footer">
        <Button type="button" size="sm" variant="secondary" disabled={busy}
          onClick={back}>{preview ? "返回修改" : launch ? rows.length ? "返回物料" : "完成" : "取消"}</Button>
        {preview ? <Button type="button" size="sm" disabled={busy} onClick={apply}>{busy ? "保存中…" : "确认变更"}</Button>
          : !launch && !log && <Button type="button" size="sm" disabled={busy || !canPreview} onClick={() => check(input)}>
            {busy ? "核对中…" : "预览变更"}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
