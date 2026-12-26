import { useState } from "react";
import { Search } from "lucide-react";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { QuoteHistory, type QuoteHistoryProps } from "./home-quote-followup";
import experience from "./price-experience-data.json";
import { experienceSeries } from "./price-experience-series";

const experienceRows = experience.rows.map((row) => ({
  ...row,
  id: `${row.series}:${row.serial}`,
  sourceSeries: row.series,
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
  { key: "series", label: "产品系列", render: (_, row) =>
    row.series === row.sourceSeries ? row.series : `${row.series} · ${row.sourceSeries}` },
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

export function QuotePriceLibrary({ history }: { history: QuoteHistoryProps }) {
  const [active, setActive] = useState("experience");
  const [series, setSeries] = useState("");
  const [material, setMaterial] = useState("");
  const [search, setSearch] = useState("");
  const terms = search.normalize("NFKC").toUpperCase().split(/[\s×X*\/]+/).filter(Boolean);
  const rows = experienceRows.filter((row) => {
    const searchable = [row.series, row.sourceSeries, row.model, row.material, row.width, row.height, row.depth].join(" ");
    return (!series || row.series === series)
      && (!material || row.material.split("/").includes(material))
      && terms.every((term) => searchable.includes(term));
  });

  return <Tabs value={active} onValueChange={setActive} className="price-quote-tabs">
    <div className="price-quote-bar">
      <TabsList aria-label="面价来源" variant="workbench">
        <TabsTrigger value="experience">经验报价</TabsTrigger>
        <TabsTrigger value="history">历史报价</TabsTrigger>
      </TabsList>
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
    <TabsContent value="history">
      <section className="queue-panel" aria-label="历史报价查询">
        <QuoteHistory {...history} />
      </section>
    </TabsContent>
  </Tabs>;
}
