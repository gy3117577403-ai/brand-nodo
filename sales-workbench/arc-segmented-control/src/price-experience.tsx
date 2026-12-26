import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { QuoteHistory, type QuoteHistoryProps } from "./home-quote-followup";
import experience from "./price-experience-data.json";
import { experienceSeries } from "./price-experience-series";
import { loadFaceCatalog, type FaceCatalogRow } from "./price-library-api";

const experienceRows = experience.rows.map((row) => ({
  ...row,
  // JA 和 JE 的原始序号有重叠，行标识仍使用来源系列。
  id: `${row.series}:${row.serial}`,
  series: experienceSeries(row.series),
  model: row.model ?? "",
}));
type ExperienceRow = (typeof experienceRows)[number];
const seriesOptions = [...new Set(experienceRows.map((row) => row.series))];
const materialOptions = [...new Set(experienceRows.flatMap((row) => row.material.split("/")))];
const priceFormat = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const rawPriceFormat = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  maximumFractionDigits: 8,
});
const columns: DataColumn<ExperienceRow>[] = [
  { key: "series", label: "产品系列" },
  { key: "serial", label: "序号", numeric: true },
  { key: "model", label: "型号", render: (_, row) => row.model || "—" },
  { key: "width", label: "宽度（mm）", numeric: true },
  { key: "height", label: "高度（mm）", numeric: true },
  { key: "depth", label: "深度（mm）", numeric: true },
  { key: "material", label: "材质" },
  {
    key: "unitPrice",
    label: "柜体面价（元/台）",
    numeric: true,
    render: (_, row) => <span className="price-experience-amount" title={`原始面价 ${rawPriceFormat.format(row.unitPrice)}`}>
      {priceFormat.format(row.unitPrice)}
    </span>,
  },
];

function dimensions(row: FaceCatalogRow) {
  return [row.width && "宽" + row.width, row.height && "高" + row.height, row.depth && "深" + row.depth]
    .filter(Boolean).join(" × ");
}

const catalogColumns: DataColumn<FaceCatalogRow>[] = [
  { key: "category", label: "类别" },
  { key: "name", label: "产品名称" },
  { key: "model", label: "型号", render: (_, row) => row.model || "—" },
  { key: "width", label: "规格（mm）", render: (_, row) => dimensions(row) || "—" },
  { key: "material", label: "材质 / 颜色", render: (_, row) => [row.material, row.color].filter(Boolean).join(" · ") || "—" },
  { key: "unit", label: "单位", render: (_, row) => row.unit || "未标注" },
  { key: "unitPrice", label: "面价（元）", numeric: true, render: (_, row) =>
    <span className="price-experience-amount" title={String(row.unitPrice)}>{priceFormat.format(row.unitPrice)}</span> },
  { key: "basis", label: "价格来源", render: (_, row) =>
    <span className="price-catalog-basis" data-review={row.basis === "待核对"} title={row.source}>{row.basis}</span> },
];

function useFaceCatalog(active: boolean) {
  const [rows, setRows] = useState<FaceCatalogRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active || rows) return;
    const controller = new AbortController();
    setFailed(false);
    loadFaceCatalog(controller.signal).then(data => {
      if (!Array.isArray(data)) throw new Error("目录面价格式错误");
      if (!controller.signal.aborted) setRows(data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [active, rows, attempt]);
  return { rows, failed, retry: () => setAttempt(value => value + 1) };
}

export function QuotePriceLibrary({ history }: { history: QuoteHistoryProps }) {
  const [active, setActive] = useState("experience");
  const catalog = useFaceCatalog(active === "catalog");
  const [category, setCategory] = useState("");
  const [basis, setBasis] = useState("");
  const [catalogSearch, setCatalogSearch] = useState("");
  const catalogTerms = catalogSearch.normalize("NFKC").toUpperCase().split(/[\s×*\/]+|(?<=\d)X(?=\d)/).filter(Boolean);
  const catalogRows = (catalog.rows ?? []).filter(row => {
    if ((category && category !== row.category) || (basis && basis !== row.basis)) return false;
    const text = [row.category, row.name, row.model, row.series, row.color, row.material,
      row.width, row.height, row.depth, dimensions(row), row.unit].join(" ").normalize("NFKC").toUpperCase();
    return catalogTerms.every(term => text.includes(term));
  });
  const [series, setSeries] = useState("");
  const [material, setMaterial] = useState("");
  const [search, setSearch] = useState("");
  const terms = search.normalize("NFKC").split(/[\s×x*\/]+/i).filter(Boolean).map(experienceSeries);
  const rows = experienceRows.filter((row) => {
    const searchable = [row.series, row.model, row.material, row.width, row.height, row.depth].join(" ");
    return (!series || row.series === series)
      && (!material || row.material.split("/").includes(material))
      && terms.every((term) => searchable.includes(term));
  });

  return <Tabs value={active} onValueChange={setActive} className="price-quote-tabs">
    <div className="price-quote-bar">
      <TabsList aria-label="面价来源" variant="workbench">
        <TabsTrigger value="experience">经验报价</TabsTrigger>
        <TabsTrigger value="catalog">目录面价</TabsTrigger>
        <TabsTrigger value="history">历史报价</TabsTrigger>
      </TabsList>
      {active === "catalog" && <div className="price-toolbar price-experience-toolbar" role="group" aria-label="目录面价筛选">
        <div className="price-sort">
          <select aria-label="产品类别" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">全部类别</option>
            {[...new Set(catalog.rows?.map(row => row.category))].map(item => <option key={item}>{item}</option>)}
          </select>
        </div>
        <div className="price-sort">
          <select aria-label="价格来源" value={basis} onChange={event => setBasis(event.target.value)}>
            <option value="">全部来源</option>
            {[...new Set(catalog.rows?.map(row => row.basis))].map(item => <option key={item}>{item}</option>)}
          </select>
        </div>
        <label className="price-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" value={catalogSearch} onChange={event => setCatalogSearch(event.target.value)}
            aria-label="搜索目录面价" placeholder="产品、型号、材质或规格" />
        </label>
      </div>}
      {active === "experience" && <div className="price-toolbar price-experience-toolbar" role="group" aria-label="经验报价筛选">
        <div className="price-sort">
          <select aria-label="产品系列" value={series} onChange={(event) => setSeries(event.target.value)}>
            <option value="">全部系列</option>
            {seriesOptions.map((option) => <option key={option}>{option}</option>)}
          </select>
        </div>
        <div className="price-sort">
          <select aria-label="材质" value={material} onChange={(event) => setMaterial(event.target.value)}>
            <option value="">全部材质</option>
            {materialOptions.map((option) => <option key={option}>{option}</option>)}
          </select>
        </div>
        <label className="price-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="搜索系列、型号、材质或规格" placeholder="如 600 × 800 × 210" />
        </label>
      </div>}
    </div>
    <TabsContent value="experience">
      <section className="price-experience" aria-label="经验报价">
        <div className="price-experience-table">
          <SortableDataTable
            rows={rows}
            columns={columns}
            rowKey={(row) => row.id}
            caption="柜体面价明细"
            emptyMessage={experienceRows.length ? "没有符合条件的柜体面价" : "经验面价数据未接入"}
          />
        </div>
        <div className="price-experience-footer">
          {experience.source && <span>来源：{experience.source}</span>}
          <span role="status">{rows.length} 条柜体面价</span>
        </div>
      </section>
    </TabsContent>
    <TabsContent value="catalog">
      <section className="price-experience" aria-label="目录面价">
        {catalog.failed ? <div role="alert">目录面价加载失败。<button type="button" onClick={catalog.retry}>重试</button></div>
          : !catalog.rows ? <div role="status">正在加载目录面价…</div>
          : <>
            <div className="price-experience-table price-catalog-table">
              <SortableDataTable rows={catalogRows} columns={catalogColumns} rowKey="id" caption="目录面价明细"
                emptyMessage={catalog.rows.length ? "没有符合条件的目录面价" : "当前工作区暂无目录面价"} />
            </div>
            <div className="price-experience-footer">
              <span>仅供查阅，不参与自动核价。悬停价格来源可查原始记录。</span>
              <span role="status">{catalogRows.length} 条目录面价</span>
            </div>
          </>}
      </section>
    </TabsContent>
    <TabsContent value="history">
      <section className="queue-panel" aria-label="历史报价查询">
        <QuoteHistory {...history} />
      </section>
    </TabsContent>
  </Tabs>;
}
