import { WorkbenchTable } from "./workbench-table";
import { startTransition, useEffect, useRef, useState, type MouseEvent } from "react";
import { isScopeChange, type ScopeChange } from "./material-events";
import { materialsChanged, MaterialTags, useMaterials } from "./material-management";
import { QuickPrice } from "./material-pricing";
import { MaterialCatalogView } from "./price-material-list";
import { priceGroups } from "./price-material-groups";
import { aeKitPartName, kitWords } from "./ae-kits";
import { Identity } from "./price-list-cells";
import { GridPoster, Preview, posterKey } from "./mount-directory-parts";
import { interrupted } from "./material-network";
import { recent } from "./workspace-snapshot";
import { addFilter, MaterialProgress, statusFilter } from "./material-zone-controls";
import { createPortal } from "react-dom";
import { Box, ChevronLeft, ChevronRight, LayoutGrid, List, Plus, Search } from "lucide-react";
import Button from "./arc/button/button";
import { Card } from "./arc/card/card";
import { FilterToolbar, type FilterChip } from "./arc/filter-toolbar/filter-toolbar";
import {
  amount, assetUrl, isModelKind, loadPrices, modelStatus, priceLabels,
  type ModelContext, type PriceKind, type PriceList, type PriceRecord,
} from "./price-library-api";

function patchAssignments<T extends PriceList>(data: T, changes: Map<string, ScopeChange>): T {
  let touched = false;
  const items = data.items.map(row => {
    const change = changes.get(row.id);
    if (!change || (row.managementVersion ?? 0) >= change.after.version) return row;
    touched = true;
    const { targets, version, aeRule } = change.after;
    return { ...row, targets, managementVersion: version, aeRule: !!aeRule };
  });
  return touched ? { ...data, items } : data;
}

export function usePriceCatalog(kind: PriceKind, context?: ModelContext, allowSnapshot = true) {
  const quote = context?.quote;
  const line = context?.line;
  const model = context?.model;
  const series = context?.series;
  const picking = !!context;
  const key = JSON.stringify([kind, quote, line, picking, model, series]);
  const [version, refresh] = useState(0);
  // A read started before the commit may finish later. Merge only the newer
  // assignments into that response, without losing unrelated price changes.
  const pending = useRef<Map<string, ScopeChange> | null>(null);
  const [data, setData] = useState<(PriceList & { key: string; error?: string; syncIssue?: boolean })|undefined>(()=>{
    const value=allowSnapshot&&!picking?recent<PriceList>("price:"+kind):undefined;
    return value?{key,...value}:undefined;
  });

  useEffect(() => {
    if (!isModelKind(kind) && kind !== "sheet" && kind !== "freight") return;
    const update = (event: Event) => {
      if (!picking && isModelKind(kind) && isScopeChange(event)) {
        event.changes.forEach((value, id) => pending.current?.set(id, value));
        startTransition(() => setData(prev => prev?.key === key ? patchAssignments(prev, event.changes) : prev));
      } else refresh(n => n + 1);
    };
    window.addEventListener(materialsChanged, update);
    if (picking) window.addEventListener("focus", update);
    return () => {
      window.removeEventListener(materialsChanged, update);
      window.removeEventListener("focus", update);
    };
  }, [kind, picking, key]);

  useEffect(() => {
    const request = new AbortController();
    const changes = new Map<string, ScopeChange>();
    pending.current = changes;
    const scope = picking ? { quote, line, model, series } : undefined;
    const catalog = !picking && isModelKind(kind);
    const background = catalog && data?.key === key && !!data.materialCatalog;
    loadPrices(kind, scope, request.signal, catalog ? { background } : undefined).then(
      (value) => {
        if (request.signal.aborted) return;
        pending.current = null;
        const fresh = changes.size ? patchAssignments(value, changes) : value;
        const apply = () => setData(prev=>prev?.key===key&&!prev.syncIssue&&prev.items===fresh.items?prev:{ key, ...fresh });
        if (background) startTransition(apply); else apply();
      },
      (error) => {
        if (request.signal.aborted) return;
        pending.current = null;
        // A background network timeout must not unmount the last authorised
        // grid or close an in-progress edit. Never retain a rejected session.
        setData(prev => background && interrupted(error) && prev?.key === key && prev.materialCatalog
          ? { ...prev, syncIssue: true }
          : { key, items: [], configured: true, canMaintain: false, canReadHistory: false,
              error: error instanceof Error ? error.message : "价格库暂不可用。" });
      },
    );
    return () => { request.abort(); pending.current = null; };
  }, [kind, quote, line, picking, model, series, key, version]);

  const current = data?.key === key ? data : undefined;
  return {
    items: current?.items ?? [],
    busy: !current,
    configured: current?.configured,
    canMaintain: current?.canMaintain,
    canMaintainFaces: current?.canMaintainFaces,
    displayDefaults: current?.displayDefaults,
    canChooseDisplay: current?.canChooseDisplay,
    costLibrary: current?.costLibrary,
    canManage: current?.canManage,
    canInspect: current?.canInspect,
    materialCatalog: current?.materialCatalog,
    picking: current?.picking,
    canReadHistory: current?.canReadHistory,
    error: current?.error,
    syncIssue: current?.syncIssue,
    retrySync: () => {
      if (!current?.syncIssue || pending.current) return;
      setData(prev => prev?.key === key ? { ...prev, syncIssue: false } : prev);
      refresh(n => n + 1);
    },
    reload: () => { setData(undefined); refresh((value) => value + 1); },
    refresh: () => refresh((value) => value + 1),
    store: (item: PriceRecord) => setData((prev) => prev && {
      ...prev, configured: true, items: prev.items.some((row) => row.id === item.id)
        ? prev.items.map((row) => {
          if (row.id !== item.id) return row;
          // The edit response only contains the main record. A changed identity must
          // be rebound by the server before its old formula or rates can be displayed.
          return row.code === item.code && row.name === item.name && row.material === item.material &&
            row.unit === item.unit && row.specification === item.specification && row.version === item.version
            ? { ...row, ...item, salesPrice: item.salesPrice,
                freightMode: item.freightMode, freightUnitKg: item.freightUnitKg } : item;
        })
        : [...prev.items, item],
    }),
    remove: (id: string) => setData((prev) => prev && {
      ...prev, items: prev.items.filter((row) => row.id !== id),
    }),
  };
}

export type CatalogProps = {
  kind: PriceKind;
  data: ReturnType<typeof usePriceCatalog>;
  cabinetPicker?: { selectedId?: string };
  visibleOrder?: React.RefObject<string[]>;
  preferredSpecs?: React.RefObject<Map<string,string>>;
  reflectSpec?: React.RefObject<((item:PriceRecord, key:string)=>void)|null>;
  onOpen: (item: PriceRecord, order: string[], element: HTMLElement, edit?:boolean) => void;
  onCreate?: (element: HTMLElement) => void;
  toolbarHost?: HTMLDivElement | null;
};

const priceFilter = (item: PriceRecord) => item.price === null ? "待补价" : "已定价";
const assetFilter = (item: PriceRecord) => item.meshUrl ? "有三维" : "暂无三维";
const categoryLabel = (item: PriceRecord) => item.purpose === undefined ? item.category : item.purpose || "用途未分类";
const matches = (item: PriceRecord, chip: FilterChip) => chip.value === ({
  category: categoryLabel(item), price: priceFilter(item), mesh: assetFilter(item),
} as Record<string, string>)[chip.id];
const normalized = (value: string) => value.normalize("NFKC").toLowerCase();
const byCode = new Intl.Collator("zh-CN", { numeric: true });

export function comparePriceRecords(a: PriceRecord, b: PriceRecord, sort = "priced") {
  return (sort === "priced" ? Number(b.price !== null) - Number(a.price !== null) : 0) ||
    byCode.compare(a.code || a.name, b.code || b.name) || byCode.compare(a.specification, b.specification);
}

export function UnitPrice({ item }: { item: { price: string | null; unit: string; priceHidden?: boolean } }) {
  if (item.priceHidden) return <span className="price-value" data-missing><strong>单价不可见</strong></span>;
  return <span className="price-value" data-missing={item.price === null || undefined}>
    <strong>{amount(item.price)}</strong>{item.price !== null && <small> / {item.unit}</small>}
  </span>;
}

export function PriceCatalog(props: CatalogProps) {
  if (isModelKind(props.kind) && !props.data.picking && props.toolbarHost !== undefined) {
    return <MaterialCatalogView {...props} kind={props.kind} />;
  }
  return <OriginalCatalog {...props} />;
}

function OriginalCatalog({ kind, data, onOpen, onCreate, toolbarHost, cabinetPicker }: CatalogProps) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterChip[]>([]);
  const [mode, setMode] = useState<"grid" | "list">(cabinetPicker ? "list" : "grid");
  const [sort, setSort] = useState("priced");
  const models = isModelKind(kind);
  const sheet = kind === "sheet";
  const freight = kind === "freight";
  const searchLabel = sheet ? "搜索材质、牌号或来料状态" : "搜索名称、型号或规格";
  useEffect(() => {
    if (!models || data.busy || data.error) return;
    setFilters(previous => previous.some(f => f.id === "category" && !data.items.some(i => categoryLabel(i) === f.value))
      ? previous.filter(f => f.id !== "category") : previous);
  }, [data.items, data.busy, data.error, models]);
  const canCreate = !models && !freight && data.canMaintain && onCreate;
  const words = normalized(query).split(/\s+/).filter(Boolean);
  // Kits are installed by the parent rule, never by picking a single leg.
  const groups = models ? priceGroups(data.items) : undefined;
  const role = (item: PriceRecord) => {
    const group = groups?.get(item.id);
    return group?.paired ? group.labels[group.parts.indexOf(item)] : "";
  };
  const partLabel = (item: PriceRecord) => item.kitPartName || aeKitPartName(item.code,item.name);
  const filtered = data.items.filter((item) => {
    if(models&&(item.kitId||groups?.get(item.id)?.paired))return false;
    const haystack = normalized([item.name, item.code, item.modelCode, groups?.get(item.id)?.name, role(item), kitWords(item.code), ...(sheet
      ? [item.category, item.supplyCondition] : [item.specification]),
      ...(models ? [priceLabels[kind], categoryLabel(item)] : [])].join(" "));
    return words.every((word) => haystack.includes(word)) && filters.every((chip) => chip.id === "config" || statusFilter(chip) || matches(item, chip));
  });
  const manager = useMaterials(data, kind, query, filters, filtered);
  const rows = manager.rows.sort((a, b) => comparePriceRecords(a, b, sort));
  const categories = Array.from(new Set(data.items.map(categoryLabel).filter(Boolean))).sort(byCode.compare);
  const price = (item: PriceRecord) => models && !data.picking && item.editable && !manager.batch && !item.priceHidden && item.selectable !== false
    ? <QuickPrice item={item} done={manager.notice}><UnitPrice item={item}/></QuickPrice> : <UnitPrice item={item}/>;
  const hidden = data.items.some(item => item.priceHidden);
  const fields = [
    ...(manager.status ? [{ id: "config", label: "配置属性", options: ["标配", "条件标配", "选配", "待设置", "仅参考"] }, manager.status] : []),
    { id: "category", label: "分类", options: categories },
    { id: "price", label: "价格状态", options: hidden ? [] : ["已定价", "待补价"] },
    ...(models && data.items.some((item) => item.meshUrl) ? [
      { id: "mesh", label: "模型状态", options: ["有三维", "暂无三维"] },
    ] : []),
  ].filter((field) => field.options.length > 0);
  const open = (item: PriceRecord, trigger: HTMLElement) =>
    manager.batch ? manager.toggle(item.id) : onOpen(item, rows.map((row) => row.id), trigger);
  const create = (event: MouseEvent<HTMLButtonElement>) => canCreate && canCreate(event.currentTarget);

  const toolbar = <div className="price-toolbar">
      <label className="price-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label={searchLabel} placeholder={searchLabel}
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <FilterToolbar label="目录筛选" filters={filters}
        onRemove={(id) => setFilters(filters.filter((filter) => filter.id !== id))}
        onClearAll={() => setFilters([])}
        addFilter={data.items.length ? { fields, label: "筛选", align: "start",
          onAdd: (chip) => setFilters((old) => addFilter(old, chip)),
        } : undefined}
      />
      {!hidden && <label className="price-sort">
        <span className="price-sr">目录排序</span>
        <select aria-label="目录排序" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="priced">已定价优先</option><option value="code">{sheet ? "按材质排序" : "按型号排序"}</option>
        </select>
      </label>}
      {models && <div className="price-mode" role="group" aria-label="目录显示方式">
        <button type="button" title="宫格" aria-label="宫格" aria-pressed={mode === "grid"} onClick={() => setMode("grid")}>
          <LayoutGrid size={16} aria-hidden="true" />
        </button>
        <button type="button" title="列表" aria-label="列表" aria-pressed={mode === "list"} onClick={() => setMode("list")}>
          <List size={17} aria-hidden="true" />
        </button>
      </div>}
      {canCreate && data.items.length > 0 && <Button size="sm" onClick={create}><Plus size={15} aria-hidden="true" />新建价格</Button>}
    </div>;

  return <div className="price-catalog">
    {!freight && (toolbarHost ? createPortal(toolbar, toolbarHost) : toolbarHost === undefined && toolbar)}
    {models && manager.tools(rows)}
    {data.busy ? <div className="price-empty" role="status">正在读取{priceLabels[kind]}…</div>
      : data.error ? <div className="price-empty" role="alert"><p>{data.error}</p>
        <Button size="sm" variant="secondary" onClick={data.reload}>重新读取</Button></div>
        : !rows.length ? <div className="price-empty">
          <span role="status">{data.items.length ? "没有符合当前搜索和筛选的档案。" : canCreate || data.configured ? "暂无价格档案。" : "请先配置本机价格目录。"}</span>
          {canCreate && !data.items.length && <Button size="sm" onClick={create}><Plus size={15} aria-hidden="true" />新建{priceLabels[kind]}</Button>}
        </div>
          : models && mode === "grid" ? <div className="price-grid" aria-label={priceLabels[kind]}>
            {rows.map((item) => <Card key={item.id} className="price-card"
              title={partLabel(item)} description={[groups?.get(item.id)?.name, item.code, item.specification].filter(Boolean).join(" · ")}
              media={<div className="price-cover">
                {cabinetPicker ? <GridPoster key={posterKey(item)} item={item}/> : item.imageUrl ? <img alt="" width={320} height={216} loading="lazy" decoding="async"
                  src={assetUrl(item.imageUrl)}
                  srcSet={item.image2x ? assetUrl(item.image2x) + " 2x" : undefined} /> : <Box size={30} aria-hidden="true" />}
                {item.meshUrl && <span className="price-3d-mark" title="可预览三维"><Box size={13} aria-hidden="true" />3D</span>}
              </div>}>
              {data.picking ? <UnitPrice item={item} /> :
                <div className="zone-card-row">{price(item)}
                  <MaterialProgress item={item} info={data.materialCatalog} /></div>}
              <MaterialTags item={item} info={data.materialCatalog} />
              {manager.badge(item)}
              <button type="button" className="price-card-target" aria-label={(manager.batch ? "选择 " : "查看 ") + [item.name, item.code, item.specification].filter(Boolean).join(" ")}
                aria-pressed={manager.batch ? manager.selected.includes(item.id) : undefined}
                onClick={(event) => open(item, event.currentTarget)} />
              {manager.action(item)}
            </Card>)}
          </div>
            : cabinetPicker ? <CabinetPickList rows={rows} data={data} manager={manager} role={role}
                selectedId={cabinetPicker.selectedId} open={open} />
            : <div className="price-table-wrap"><WorkbenchTable className="price-table">
              <thead><tr><th>{sheet ? "材质 / 牌号" : kind === "coating" ? "纹理" : freight ? "项目" : "名称 / 型号"}</th>
                {kind !== "coating" && <th>{sheet ? "密度（g/cm³）" : freight ? "计费方式" : "规格"}</th>}
                <th>{kind === "coating" ? "喷涂参考单价（元/㎡）" : "单价"}</th>
                {sheet && <th>价格性质</th>}
                {kind !== "coating" && !freight && <th>{models ? "模型" : "生效日期"}</th>}
                {models && <th>适用柜型</th>}{data.canManage && <th>{manager.batch ? "选择" : "管理"}</th>}</tr></thead>
              <tbody>{rows.map((item) => <tr key={item.id} className="price-table-row" onClick={(event) => {
                const trigger = event.currentTarget.querySelector("button");
                if (trigger) open(item, trigger);
              }}>
                <td><button className="price-table-link" type="button"
                  aria-label={manager.batch ? "选择 " + [item.name, item.code, item.specification].filter(Boolean).join(" ") : undefined}
                  aria-pressed={manager.batch ? manager.selected.includes(item.id) : undefined}>
                  {sheet ? item.code || item.category : partLabel(item)}</button>
                  {sheet ? (item.code || item.supplyCondition) &&
                    <small>{[item.code && item.category, item.supplyCondition].filter(Boolean).join(" · ")}</small>
                    : item.code && item.code !== item.name && <small>{item.code}</small>}</td>
                {kind !== "coating" && <td>{sheet ? item.density ?? "待补" : [groups?.get(item.id)?.name,item.specification].filter(Boolean).join(" · ") || "—"}</td>}
                <td>{price(item)}</td>
                {sheet && <td>{item.basis}</td>}
                {kind !== "coating" && !freight && <td>{models ? (item.meshUrl ? "可预览三维" : modelStatus[item.modelStatus] || "—")
                  : item.effectiveFrom || "—"}</td>}
                {models && <td><MaterialTags item={item} info={data.materialCatalog} />{manager.badge(item)}
                  {!data.picking && <MaterialProgress item={item} info={data.materialCatalog} full />}</td>}
                {data.canManage && <td>{manager.action(item)}</td>}
              </tr>)}</tbody>
            </WorkbenchTable></div>}
  </div>;
}

function CabinetPickList({rows, data, manager, selectedId, open, role}: {
  role: (item: PriceRecord) => string;
  rows: PriceRecord[]; data: CatalogProps["data"]; manager: ReturnType<typeof useMaterials>;
  selectedId?: string; open: (item: PriceRecord, trigger: HTMLElement) => void;
}) {
  // Viewing the mesh is independent of the chooser's detail view and pending selection.
  const [previewId, preview] = useState("");
  const showPrice = data.items.some(item => !item.priceHidden);
  return <>
    <div className="pc-table price-pick-list">
      <table className="price-table" aria-label="整柜选料">
        <thead><tr>
          <th scope="col">名称 / 型号</th><th scope="col">规格 / 材质</th>
          {showPrice && <th scope="col">单价</th>}<th scope="col">适用柜型</th>
        </tr></thead>
        <tbody>{rows.map(item => <tr className="price-table-row" key={item.id} onClick={event => {
          if ((event.target as Element).closest("button,a,input,label")) return;
          const name = event.currentTarget.querySelector<HTMLButtonElement>(".md-name");
          if (name) open(item, name);
        }}>
          <td><Identity row={{p:item, warnings:[]}} manager={manager} manage={false} code
            selected={selectedId === item.id} open={open} preview={p=>preview(p.id)} /></td>
          <td>{[role(item),item.specification].filter(Boolean).join(" · ") || "—"}
            {!item.meshUrl && <small>{modelStatus[item.modelStatus] || "暂无三维模型"}</small>}
          </td>
          {showPrice && <td><UnitPrice item={item}/></td>}
          <td><MaterialTags item={item} info={data.materialCatalog}/>{manager.badge(item)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <Preview item={rows.find(p=>p.id === previewId)} close={()=>preview("")}/>
  </>;
}

export function ModelNavigation({ index, length, step, disabled = false }: {
  index: number; length: number; step: (by: number) => void; disabled?: boolean;
}) {
  return <div className="price-detail-nav" role="group" aria-label="浏览当前筛选结果">
    <Button size="sm" variant="secondary" disabled={disabled || index <= 0} onClick={() => step(-1)}>
      <ChevronLeft size={15} aria-hidden="true" />上一款
    </Button>
    {index >= 0 && <span>{index + 1} / {length}</span>}
    <Button size="sm" variant="secondary" disabled={disabled || index < 0 || index >= length - 1} onClick={() => step(1)}>
      下一款<ChevronRight size={15} aria-hidden="true" />
    </Button>
  </div>;
}
