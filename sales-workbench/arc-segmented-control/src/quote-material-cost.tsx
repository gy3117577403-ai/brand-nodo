import { useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, RotateCw } from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { loadMaterial, revisedSelection, useMaterialRefresh } from "./quote-material-book";
import { type MaterialBreakdown, type MaterialCostRow, type SelectionLine, type Specs } from "./selection-api";
import "./quote-material-cost.css";

export type MaterialProps = {
  preview: boolean;
  quote: string; line: SelectionLine; fields: Specs; draft: boolean; cabinet?: SelectionLine; cabinetDraft?: boolean;
  remember: (line: SelectionLine, fields: Specs, cabinet: SelectionLine | undefined, data: MaterialBreakdown, suppliesOnly?: boolean) => void;
  grades: Map<string, string>;
};
const steelOptions = ["SUS304", "SUS316"].map(value => ({ value, label: value }));
const yuan = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (value?: number | null) => value == null || !Number.isFinite(value) ? "" : "¥" + yuan.format(value);
const kg = (weight: number) => Number(weight.toFixed(6)) + " kg";
const concise = (value: number) => Number(value.toFixed(3));
const quantity = (row: MaterialCostRow) => row.quantity + " " + row.unit;

function operands(row: MaterialCostRow, loss: number) {
  if (row.weightFormula) return row.weightFormula;
  if (row.length == null || row.width == null || row.density == null || row.weight == null) return null;
  return [row.length, row.width, row.thickness, row.density, row.quantity, 1 + loss / 100].join(" × ")
    + " ÷ 1,000,000 ≈ " + kg(row.weight);
}

function CostItem({ row, loss }: { row: MaterialCostRow; loss: number }) {
  const weight = operands(row, loss);
  const price = row.formula || (row.weight != null && row.unitPrice != null
    ? kg(row.weight) + " × " + row.unitPrice + " 元/kg ≈ " + money(row.amount) : null);
  const blank = row.length != null && row.width != null;
  return <details className="mat-item">
    <summary>
      <span><strong>{row.name}</strong><small>{row.grade}</small></span>
      <span>{blank ? concise(row.length!) + " × " + concise(row.width!) : row.code}</span>
      <span>{quantity(row)}</span>
      <span>{row.weight != null ? concise(row.weight) + " kg" : "—"}</span>
      <span>{row.unitPrice != null ? row.unitPrice + " 元/kg" : "—"}</span>
      <strong>{money(row.amount)}</strong><ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      <dt>取值来源</dt><dd>{[row.source, row.materialSource, row.assumed && "未指定牌号，按 " + row.grade + " 试算"].filter(Boolean).join(" · ")}</dd>
      {row.priceSource && <><dt>单价来源</dt><dd>{row.priceSource}{row.priceRevision ? " · 第 " + row.priceRevision + " 版" : ""}</dd></>}
      {blank && row.density != null && <><dt>计算依据</dt><dd>展开最大长 × 宽 × 板厚（{row.thickness} mm）× 密度（{row.density} g/cm³）× 件数 × {1 + loss / 100} ÷ 1,000,000</dd></>}
      {weight && <><dt>计料重量</dt><dd>{weight}</dd></>}
      {price && <><dt>材料金额</dt><dd>{price}</dd></>}
    </dl>
  </details>;
}

export function materialGroups(result: MaterialBreakdown) {
  return [
    { name: "柜体板件", rows: result.plates, cost: result.plateSubtotal },
    { name: "自制件", rows: result.parts, cost: result.partSubtotal },
  ].filter(group => group.rows.length > 0);
}

export function Breakdown({ result, group }: { result: MaterialBreakdown; group?: string }) {
  const groups = materialGroups(result).filter(item => !group || item.name === group);
  const missing = groups.flatMap(item => item.rows.filter(row => row.issue));
  return <>
    {missing.length > 0 && <section className="mat-missing" aria-label="待补项">
      <strong>待补 {missing.length} 项</strong>
      <ul>{missing.map(row => <li key={row.key}>
        <span>{row.name} × {quantity(row)}{row.code ? " · " + row.code : ""}
          {row.grade && " · " + row.grade}</span>
        <span>{row.issue}</span>
      </li>)}</ul>
    </section>}
    {groups.map(({ name, rows, cost }) => {
      const known = rows.filter(row => !row.issue);
      return known.length > 0 && <section className="mat-group" key={name}>
        {!group && <h3><span>{name}{known.length < rows.length && " · 已核算"}</span><strong>{money(cost)}</strong></h3>}
        <div className="mat-columns" aria-hidden>
          <span>名称 / 材质</span><span>{name === "柜体板件" ? "展开长 × 宽（mm）" : "物料编码"}</span>
          <span>用量</span><span>计料重量</span><span>单价</span><span>金额</span>
        </div>
        {known.map(row => <CostItem key={row.key} row={row} loss={result.lossPercent} />)}
      </section>;
    })}
    <div className="mat-basis">
      <span>{result.source}</span>
      {group !== "自制件" && result.plates.length > 0 && <span>板件按最大展开长宽计料，保留开孔面积，另加 {result.lossPercent}% 损耗。</span>}
      {group !== "柜体板件" && result.parts.some(row => row.amount != null) && <span>自制件只取绑定公式中的材料成本。</span>}
    </div>
  </>;
}

function prompt(fields: Specs) {
  if (fields.kind === "accessory") return "";
  if (!fields.model || !fields.frontDoor) return "请选择门型。";
  if (!fields.cabinetMaterial) return "请选择柜体材质。";
  if (![fields.width, fields.height, fields.depth, fields.thickness].every(n => Number(n) > 0)) {
    return "请填写宽、高、深和箱体料厚。";
  }
  return "";
}

export function useMaterialPreview(
  { quote, line, fields, draft, cabinet, cabinetDraft, grades, remember }: MaterialProps,
  mode?: "materials" | "supplies" | "coating",
) {
  const message = draft && revisedSelection(line, fields) ? "交接后的选型有改动，请先保存并核对技术版本。" : prompt(fields);
  const refresh = useMaterialRefresh(Boolean(mode && !message));
  const [grade, setGrade] = useState(() => grades.get(line.key) ?? "SUS304");
  const [attempt, retry] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [response, setResponse] = useState<{ key: string; data?: MaterialBreakdown; issue?: string }>();
  const source = cabinet && JSON.stringify({
    key: cabinet.key, revision: cabinet.revision,
    fields: cabinetDraft && cabinet.status !== "submitted" && !cabinet.receipt ? cabinet.fields : undefined,
  });
  const body = draft && line.status !== "submitted" && !line.receipt ? JSON.stringify(fields) : "";
  const suppliesOnly = mode === "supplies";
  const key = JSON.stringify([mode, quote, line.key, line.revision, body, source, refresh, attempt, grade,
    line.coatingSetting?.version]);
  useEffect(() => {
    if (!mode || message) return;
    const controller = new AbortController();
    const { signal } = controller;
    setWaiting(false);
    const timer = window.setTimeout(() => setWaiting(true), 15000);
    loadMaterial(quote, line.key, line.revision, body ? JSON.parse(body) : undefined,
      grade, signal, source ? JSON.parse(source) : undefined, suppliesOnly).then(data => {
      if (signal.aborted) return;
      if (suppliesOnly && !data.supplies) {
        setResponse({ key, issue: data.supplyIssue || "未取得装配清单，请重试。" });
        return;
      }
      if (mode === "coating" && !data.coating) {
        setResponse({ key, issue: "未取得喷涂明细，请重试。" });
        return;
      }
      // A dismissed dialog or a failed trial must never clear a previously priced row.
      if (!suppliesOnly) grades.set(line.key, grade);
      remember(line, fields, cabinet, data, suppliesOnly);
      setResponse({ key, data });
    }).catch(err => {
      if (!signal.aborted) setResponse({ key, issue: err instanceof Error ? err.message : "成本读取失败。" });
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mode, key, quote, line, body, source, grade, message, grades, remember, suppliesOnly]);

  const current = response?.key === key && !message ? response : undefined;
  const result = current?.data;
  const options = mode === "materials" && (result?.grade || response?.data?.grade) && <div className="mat-grade">
    <span>试算牌号</span>
    <SegmentedControl variant="workbench" options={steelOptions} value={grade} label="试算不锈钢牌号"
      onValueChange={setGrade} />
  </div>;
  const progress = suppliesOnly ? "正在核对辅材…" : fields.kind !== "cabinet" ? "正在计算材料成本…" : waiting
    ? "板件仍在展开，可先查看其他产品。" : "正在展开本柜板件…";
  const problem = message || current?.issue;
  const status = problem ? <div className="mat-status">
    <p role={current?.issue ? "alert" : "status"}>{problem}</p>
    {current?.issue && <Button type="button" size="sm" variant="secondary" onClick={() => retry(n => n + 1)}>
      <RotateCw size={14} aria-hidden />重试</Button>}
  </div> : <div className="mat-status" role="status">
    <LoaderCircle size={18} aria-hidden />{progress}
  </div>;
  return { result, options, status };
}
