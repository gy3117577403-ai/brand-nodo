import {aeBusinessName,kitWords} from "./ae-kits";
import {priceGroups} from "./price-material-groups";
import { MaterialCostTrial } from "./material-cost-trial";
import { WorkbenchTable } from "./workbench-table";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { materialsChanged, MaterialTags, useMaterials } from "./material-management";
import { QuickPrice } from "./material-pricing";
import { recent } from "./workspace-snapshot";
import { addFilter, MaterialProgress, statusFilter } from "./material-zone-controls";
import { createPortal } from "react-dom";
import { Box, ChevronLeft, ChevronRight, LayoutGrid, List, Plus, Search } from "lucide-react";
import Button from "./arc/button/button";
import { Card } from "./arc/card/card";
import { FilterToolbar, type FilterChip } from "./arc/filter-toolbar/filter-toolbar";
import {
  amount, assetUrl, isModelKind, loadPrices, modelStatus, priceLabels,
  type CostBinding, type ModelContext, type PriceKind, type PriceList, type PriceRecord,
} from "./price-library-api";

export function usePriceCatalog(kind: PriceKind, context?: ModelContext) {
  const quote = context?.quote;
  const line = context?.line;
  const model = context?.model;
  const series = context?.series;
  const picking = !!context;
  const key = JSON.stringify([kind, quote, line, picking, model, series]);
  const [version, refresh] = useState(0);
  const [data, setData] = useState<(PriceList & { key: string; error?: string })|undefined>(()=>{
    const value=!picking?recent<PriceList>("price:"+kind):undefined;
    return value?{key,...value}:undefined;
  });

  useEffect(() => {
    if (!isModelKind(kind) && kind !== "freight") return;
    const update = () => refresh(n => n + 1);
    window.addEventListener(materialsChanged, update);
    if (picking) window.addEventListener("focus", update);
    return () => {
      window.removeEventListener(materialsChanged, update);
      window.removeEventListener("focus", update);
    };
  }, [kind, picking]);

  useEffect(() => {
    const request = new AbortController();
    const scope = picking ? { quote, line, model, series } : undefined;
    loadPrices(kind, scope, request.signal).then(
      (value) => { if (!request.signal.aborted) setData(prev=>prev?.key===key&&prev.items===value.items?prev:{ key, ...value }); },
      (error) => {
        if (!request.signal.aborted) setData({ key, items: [], configured: true, canMaintain: false, canReadHistory: false,
          error: error instanceof Error ? error.message : "价格库暂不可用。" });
      },
    );
    return () => request.abort();
  }, [kind, quote, line, picking, model, series, key, version]);

  const current = data?.key === key ? data : undefined;
  return {
    items: current?.items ?? [],
    busy: !current,
    configured: current?.configured,
    canMaintain: current?.canMaintain,
    canManage: current?.canManage,
    canInspect: current?.canInspect,
    materialCatalog: current?.materialCatalog,
    costLibrary: current?.costLibrary,
    picking: current?.picking,
    configurationOnly: picking,
    canReadHistory: current?.canReadHistory,
    error: current?.error,
    reload: () => { setData(undefined); refresh((value) => value + 1); },
    refresh: () => refresh((value) => value + 1),
    store: (item: PriceRecord) => setData((prev) => prev && {
      ...prev, configured: true, items: prev.items.some((row) => row.id === item.id)
        ? prev.items.map((row) => row.id === item.id ? item : row)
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
  onOpen: (item: PriceRecord, order: string[], element: HTMLElement) => void;
  onCreate?: (element: HTMLElement) => void;
  toolbarHost?: HTMLDivElement | null;
  toolbarAction?: ReactNode;
  renderItemControl?: (item: PriceRecord) => ReactNode;
};

const firstCategory = (item: PriceRecord) => item.firstCategory || "待分类";
const priceFilter = (item: PriceRecord) => item.price === null ? "待补价" : "已定价";
const assetFilter = (item: PriceRecord) => item.meshUrl ? "有三维" : "暂无三维";
const categoryLabel = (item: PriceRecord) => item.purpose === undefined ? item.category : item.purpose || "用途未分类";
const matches = (item: PriceRecord, chip: FilterChip) => chip.value === ({
  formula: item.costRule ? "已匹配" : "待匹配",
  firstCategory: firstCategory(item), category: categoryLabel(item), price: priceFilter(item), mesh: assetFilter(item),
} as Record<string, string>)[chip.id];
const normalized = (value: string) => value.normalize("NFKC").toLowerCase();
const byCode = new Intl.Collator("zh-CN", { numeric: true });

export function UnitPrice({ item }: { item: { price: string | null; unit: string; priceHidden?: boolean; hasSalesPrice?: boolean } }) {
  if (item.hasSalesPrice !== undefined) return <span className="price-value">
    <strong>{item.hasSalesPrice ? "自动取销售价" : item.unit}</strong></span>;
  if (item.priceHidden) return <span className="price-value" data-missing><strong>单价不可见</strong></span>;
  return <span className="price-value" data-missing={item.price === null || undefined}>
    <strong>{amount(item.price)}</strong>{item.price !== null && <small> / {item.unit}</small>}
  </span>;
}

// 报价选料沿用原目录。工作台价格列表由独立的 NodoKnowledge 入口加载。
// The older sales price reader receives one stock kind at a time. Keep
// aggregation local to display and never submit a synthetic kit item.
export function kitTerms(parts:PriceRecord[]){
  const sum=(key:"price"|"salesPrice")=>{
    if(parts.length!==2||parts.some(p=>p.priceHidden||p.costRule||p.facePriceIssue||!(Number(p[key])>0)))return null;
    return (parts.reduce((n,p)=>n+Math.round(Number(p[key])*10000),0)/10000).toFixed(4);
  };
  return {price:sum("price"),salesPrice:sum("salesPrice"),unit:"套",priceHidden:parts.some(p=>p.priceHidden)};
}

export function PriceCatalog({ kind, data, onOpen, onCreate, toolbarHost, toolbarAction, renderItemControl }: CatalogProps) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterChip[]>([]);
  const [mode, setMode] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState("priced");
  const models = isModelKind(kind);
  const configuring = data.configurationOnly || !!data.picking;
  const showCategory = models && !configuring;
  const partPrices = showCategory && !data.items.some(item => item.priceHidden);
  const costTitle = kind === "accessory" ? "成本公式" : "进价";
  const groups=priceGroups(data.items);
  const terms=(item:PriceRecord)=>{
    const pair=groups.get(item.id);
    return pair?.paired?kitTerms(pair.parts):item;
  };
  const title=(item:PriceRecord)=>aeBusinessName(item.code,item.name);
  const sales = (item: PriceRecord) => <UnitPrice item={{...terms(item),price:terms(item).salesPrice??null}}/>;
  const [trial, setTrial] = useState<CostBinding>();
  const library = partPrices && kind === "accessory" && data.costLibrary?.rules.length && data.costLibrary.materials.length
    ? data.costLibrary : undefined;
  const factor = (item: PriceRecord) => {
    const binding = item.costRule;
    if (library && binding) {
      const rule = library.rules.find(r => r.id === binding.rule);
      const sample = Object.entries(binding.cabinet ?? rule?.defaults ?? {}).map(([key, n]) => key + " " + n + " mm").join(" · ");
      return <div className="cost-actions">
        {sample && <small>{binding.cabinet ? "柜体" : "示例"}{sample}</small>}
        <button type="button" className="price-table-link cost-link"
          onClick={e => { e.stopPropagation(); setTrial(binding); }}>
          {item.price == null ? "按尺寸试算" : "查看公式"}
        </button>
      </div>;
    }
    if (!partPrices || kind !== "accessory" || item.price == null) return null;
    return <small>{item.measure === "metre" ? " × 长度（米）" : " × 数量"}</small>;
  };
  useEffect(() => {
    if (!models || data.busy || data.error) return;
    setFilters(previous => previous.some(f => f.id === "category" && !data.items.some(i => categoryLabel(i) === f.value))
      ? previous.filter(f => f.id !== "category") : previous);
  }, [data.items, data.busy, data.error, models]);
  const canCreate = !models && kind !== "freight" && data.canMaintain && onCreate;
  const words = normalized(query).split(/\s+/).filter(Boolean);
  const filtered = data.items.filter((item) => {
    const group=groups.get(item.id);
    if((configuring&&item.kitId)||(group?.paired&&(configuring||group.head!==item)))return false;
    const haystack = normalized([title(item),item.name,kitWords(item.code), item.code, item.modelCode, item.specification,
      ...(models ? [priceLabels[kind], categoryLabel(item), showCategory ? firstCategory(item) : ""] : [])].join(" "));
    return words.every((word) => haystack.includes(word)) && filters.every((chip) => chip.id === "config" || statusFilter(chip) || matches(item, chip));
  });
  const manager = useMaterials(data, kind, query, filters, filtered);
  const rows = manager.rows.sort((a, b) =>
    (!configuring && sort === "priced" ? Number(b.price !== null) - Number(a.price !== null) : 0) ||
    byCode.compare(a.code || a.name, b.code || b.name) || byCode.compare(a.specification, b.specification));
  const categories = Array.from(new Set(data.items.map(categoryLabel).filter(Boolean))).sort(byCode.compare);
  const price = (item: PriceRecord) => models && !data.picking && !groups.get(item.id)?.paired && item.editable && !manager.batch && !item.priceHidden && item.selectable !== false
    ? <QuickPrice item={item} done={manager.notice}><UnitPrice item={item}/></QuickPrice> : <UnitPrice item={terms(item)}/>;
  const hidden = configuring || data.items.some(item => item.priceHidden);
  const fields = [
    ...(library ? [{ id: "formula", label: "成本公式", options: ["已匹配", "待匹配"] }] : []),
    ...(showCategory ? [{ id: "firstCategory", label: "分类",
      options: [...new Set(data.items.map(firstCategory))].sort(byCode.compare) }] : []),
    ...(manager.status ? [{ id: "config", label: "配置属性", options: ["标配", "条件标配", "选配", "待设置", "仅参考"] }, manager.status] : []),
    { id: "category", label: showCategory ? "用途分类" : "分类", options: categories },
    ...(hidden ? [] : [{ id: "price", label: "价格状态", options: ["已定价", "待补价"] }]),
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
        <input type="search" aria-label="搜索名称、型号或规格" placeholder="搜索名称、型号或规格"
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {(data.items.length > 0 || filters.length > 0) && <FilterToolbar label="目录筛选" filters={filters}
        onRemove={(id) => setFilters(filters.filter((filter) => filter.id !== id))}
        onClearAll={() => setFilters([])}
        addFilter={data.items.length ? { fields, label: "筛选", align: "start",
          onAdd: (chip) => setFilters((old) => addFilter(old, chip)),
        } : undefined}
      />}
      {library && <Button size="sm" variant="secondary"
        onClick={() => setTrial(rows.find(i => i.costRule && i.price != null)?.costRule ?? { rule: library.rules[0].id })}>
        成本试算
      </Button>}
      {!hidden && <label className="price-sort">
        <span className="price-sr">目录排序</span>
        <select aria-label="目录排序" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="priced">已定价优先</option><option value="code">按型号排序</option>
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
      {toolbarAction}
      {canCreate && data.items.length > 0 && <Button size="sm" onClick={create}><Plus size={15} aria-hidden="true" />新建价格</Button>}
    </div>;

  return <div className="price-catalog">
    {library && trial && <MaterialCostTrial library={library} initial={trial} close={() => setTrial(undefined)} />}
    {kind !== "freight" && (toolbarHost ? createPortal(toolbar, toolbarHost) : toolbarHost === undefined && toolbar)}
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
              title={showCategory ? firstCategory(item) + " · " + title(item) : title(item)} description={item.kitName?"1 套":[item.code, item.specification].filter(Boolean).join(" · ")}
              media={<div className="price-cover">
                {item.imageUrl ? <img alt="" width={320} height={216} loading="lazy" decoding="async"
                  src={assetUrl(item.imageUrl)}
                  srcSet={item.image2x ? assetUrl(item.image2x) + " 2x" : undefined} /> : <Box size={30} aria-hidden="true" />}
                {item.meshUrl && <span className="price-3d-mark" title="可预览三维"><Box size={13} aria-hidden="true" />3D</span>}
              </div>}>
              {configuring ? <span className="zone-card-row">{item.unit}</span> :
                <div className="zone-card-row">{partPrices && <span>{costTitle}</span>}{price(item)}{factor(item)}
                  <MaterialProgress item={item} info={data.materialCatalog} /></div>}
              {partPrices && <div className="zone-card-row"><span>销售价</span>{sales(item)}</div>}
              <MaterialTags item={item} info={data.materialCatalog} />
              {manager.badge(item)}
              <button type="button" className="price-card-target" aria-label={(manager.batch ? "选择 " : "查看 ") + [title(item), item.code, item.specification].filter(Boolean).join(" ")}
                aria-pressed={manager.batch ? manager.selected.includes(item.id) : undefined}
                onClick={(event) => open(item, event.currentTarget)} />
              {!item.kitId&&manager.action(item)}
              {renderItemControl?.(item)}
            </Card>)}
          </div>
            : <div className="price-table-wrap"><WorkbenchTable className="price-table">
              <thead><tr>{showCategory && <th className="price-level-one">分类</th>}<th>{kind === "coating" ? "纹理" : "名称 / 型号"}</th>{kind !== "coating" && <th>规格</th>}
                {partPrices && <th>销售价</th>}
                <th>{configuring ? "单位" : partPrices ? costTitle : kind === "coating" ? "喷涂参考单价（元/㎡）" : "单价"}</th>
                {kind !== "coating" && <th>{models ? "模型" : kind === "sheet" ? "板材类别" : "生效日期"}</th>}
                {models && <th>适用柜型</th>}{renderItemControl && <th>报价方式</th>}{data.canManage && <th>{manager.batch ? "选择" : "管理"}</th>}</tr></thead>
              <tbody>{rows.map((item) => <tr key={item.id} className="price-table-row" onClick={(event) => {
                const trigger = event.currentTarget.querySelector("button");
                if (trigger) open(item, trigger);
              }}>
                {showCategory && <td className="price-level-one">{firstCategory(item)}</td>}
                <td><button className="price-table-link" type="button"
                  aria-label={manager.batch ? "选择 " + [item.name, item.code, item.specification].filter(Boolean).join(" ") : undefined}
                  aria-pressed={manager.batch ? manager.selected.includes(item.id) : undefined}>{title(item)}</button>
                  {!item.kitId && item.code && item.code !== item.name && <small>{item.code}</small>}</td>
                {kind !== "coating" && <td>{item.kitId?"1 套":item.specification || "—"}</td>}
                {partPrices && <td>{sales(item)}</td>}
                <td>{configuring ? item.unit : <>{price(item)}{factor(item)}</>}</td>
                {kind !== "coating" && <td>{models ? (item.meshUrl ? "可预览三维" : modelStatus[item.modelStatus] || "—")
                  : (kind === "sheet" ? item.category : item.effectiveFrom) || "—"}</td>}
                {models && <td><MaterialTags item={item} info={data.materialCatalog} />{manager.badge(item)}
                  {!data.picking && <MaterialProgress item={item} info={data.materialCatalog} full />}</td>}
                {renderItemControl && <td>{renderItemControl(item)}</td>}
                {data.canManage && <td>{!item.kitId&&manager.action(item)}</td>}
              </tr>)}</tbody>
            </WorkbenchTable></div>}
  </div>;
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
