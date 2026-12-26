import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import Button from "./arc/button/button";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { type CabinetFacePrice, loadCabinetFaces } from "./price-library-api";
import { experienceSeries } from "./price-series";

type ExperienceRow = CabinetFacePrice & { id: string; model: string };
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

export function CabinetFaceLibrary() {
  const [series, setSeries] = useState("");
  const [material, setMaterial] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<ExperienceRow[]>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    loadCabinetFaces(controller.signal).then(({rows}) => {
      if (!controller.signal.aborted) setData(rows.map(row => ({
        ...row, id: row.series + ":" + row.serial, series: experienceSeries(row.series), model: row.model ?? ""
      })));
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "柜体面价暂时无法读取");
    });
    return () => controller.abort();
  }, [attempt]);
  const seriesOptions = useMemo(() => [...new Set(data?.map(row => row.series))], [data]);
  const materialOptions = useMemo(() => [...new Set(data?.flatMap(row => row.material.split("/")))], [data]);
  if (error) return <div className="price-target-error" role="alert">{error}
    <Button size="sm" variant="secondary" onClick={() => retry(n => n + 1)}>重新读取</Button></div>;
  if (!data) return <div role="status">正在读取柜体面价…</div>;
  const experienceRows = data;
  const terms = search.normalize("NFKC").split(/(?:\s+|[×*\/]|(?<=\d)[xX](?=\d))/).filter(Boolean).map(experienceSeries);
  const rows = experienceRows.filter((row) => {
    const searchable = [row.series, row.model, row.material, row.width, row.height, row.depth].join(" ").normalize("NFKC").toUpperCase();
    return (!series || row.series === series)
      && (!material || row.material.split("/").includes(material))
      && terms.every((term) => searchable.includes(term));
  });

  return <section className="price-experience" aria-label="柜体经验面价">
    <div className="price-quote-bar">
      <h2>柜体参考面价</h2>
      <div className="price-toolbar price-experience-toolbar" role="group" aria-label="经验报价筛选">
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
      </div>
    </div>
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
      <span role="status">{rows.length} 条柜体面价</span>
    </div>
  </section>;
}
