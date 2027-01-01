import { ChevronDown, RotateCw } from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { CostProgress, TimedLoad } from "./quote-cost-progress";
import { revisedSelection, type MaterialBook } from "./quote-material-book";
import { aeKitPartName, kitEntries, kitAmount } from "./quote-kits";
import { type MaterialBreakdown, type MaterialCostRow, type SelectionLine, type Specs } from "./selection-api";
import "./quote-material-cost.css";

export type MaterialProps = {
  preview: boolean;
  quote: string; line: SelectionLine; fields: Specs; draft: boolean; book: MaterialBook;
};
const steelOptions = ["SUS304", "SUS316"].map(value => ({ value, label: value }));
const yuan = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (value?: number | null) => value == null || !Number.isFinite(value) ? "" : "¥" + yuan.format(value);
const kg = (weight: number) => Number(weight.toFixed(6)) + " kg";
const concise = (value: number) => Number(value.toFixed(3));
const quantity = (row: MaterialCostRow) => row.quantity + " " + row.unit;
const pending = (row: MaterialCostRow) => !!row.issue || row.amount == null;
const reason = (row: MaterialCostRow) => !row.issue || /价|未绑定自制件成本公式/.test(row.issue) ? "待补价" : row.issue;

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
      <span><strong>{aeKitPartName(row.code,row.name)}</strong><small>{row.grade}</small></span>
      <span>{blank ? concise(row.length!) + " × " + concise(row.width!) : row.code}</span>
      <span>{quantity(row)}</span>
      <span>{row.weight != null ? concise(row.weight) + " kg" : "—"}</span>
      <span>{row.unitPrice != null ? row.unitPrice + " 元/kg" : "—"}</span>
      <strong>{money(row.amount) || reason(row)}</strong><ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      {row.issue && <><dt>待补原因</dt><dd>{row.issue}</dd></>}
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
  const groups = materialGroups(result).filter(item => !group || item.name === group)
    .map(item => ({ ...item, entries: kitEntries(item.rows) }));
  const missing = groups.flatMap(item => item.entries.filter(entry =>
    entry.kit ? entry.members.some(pending) : pending(entry.first)));
  return <>
    {missing.length > 0 && <section className="mat-missing" aria-label="待补项">
      <strong>待补 {missing.length} 项</strong>
      <ul>{missing.map(entry => {
        const row = entry.first;
        return <li key={row.key}>{entry.kit
          ? <details className="mat-kit-missing">
            <summary>{entry.kit.name} × {entry.quantity} 套 <span>{reason(entry.members.find(pending)!)}</span></summary>
            {entry.members.map(part => <CostItem key={part.key} row={part} loss={result.lossPercent} />)}
          </details>
          : <><span>{aeKitPartName(row.code,row.name)} × {quantity(row)}{row.code ? " · " + row.code : ""}
            {row.grade && " · " + row.grade}</span><span title={row.issue}>{reason(row)}</span></>}
        </li>;
      })}</ul>
    </section>}
    {groups.map(({ name, entries, cost }) => {
      const known = entries.filter(entry => !missing.includes(entry));
      return known.length > 0 && <section className="mat-group" key={name}>
        {!group && <h3><span>{name}{known.length < entries.length && " · 已核算"}</span><strong>{money(cost)}</strong></h3>}
        <div className="mat-columns" aria-hidden>
          <span>名称 / 材质</span><span>{name === "柜体板件" ? "展开长 × 宽（mm）" : "物料编码"}</span>
          <span>用量</span><span>计料重量</span><span>单价</span><span>金额</span>
        </div>
        {known.map(entry => {
          if (!entry.kit) return <CostItem key={entry.first.key} row={entry.first} loss={result.lossPercent} />;
          const [a, b] = entry.members;
          return <details key={a.key} className="mat-item mat-kit">
            <summary>
              <span><strong>{entry.kit.name}</strong><small>{a.grade === b.grade && a.grade}</small></span>
              <span /><span>{entry.quantity} 套</span>
              <span>{a.weight != null && b.weight != null ? concise(a.weight + b.weight) + " kg" : "—"}</span>
              <span>{a.unitPrice != null && a.unitPrice === b.unitPrice ? a.unitPrice + " 元/kg" : "—"}</span>
              <strong>{money(kitAmount(entry.members))}</strong><ChevronDown size={15} aria-hidden />
            </summary>
            {entry.members.map(part => <CostItem key={part.key} row={part} loss={result.lossPercent} />)}
          </details>;
        })}
      </section>;
    })}
    <div className="mat-basis">
      <span>{result.source}</span>
      {group !== "自制件" && result.plates.length > 0 && <span>板件按最大展开长宽计料，保留开孔面积，另加 {result.lossPercent}% 损耗。</span>}
      {group !== "柜体板件" && result.parts.some(row => row.amount != null) && <span>随柜自制件按材料分项归集，额外选配按成品计入附件成本。</span>}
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
  { line, fields, draft, book }: MaterialProps,
  mode?: "materials" | "supplies" | "coating" | "purchases",
) {
  const message = draft && revisedSelection(line, fields) ? "交接后的选型有改动，请先保存并核对技术版本。"
    : prompt(fields) || (!book.eligible(line.key) ? "请先完成选型。" : "");
  const { data, timing } = book.job(line.key).material ?? {};
  const grade = book.grades.get(line.key) ?? "SUS304";
  const issue = timing?.state === "failed" ? timing.issue : !data ? undefined
    : mode === "supplies" && !data.supplies ? data.supplyIssue || "未取得装配清单，请重试。"
    : mode === "purchases" && !data.purchases ? data.supplyIssue || "未取得附件明细，请重试。"
    : mode === "coating" && !data.partsOnly && !data.coating ? "未取得喷涂明细，请重试。" : undefined;
  const result = !mode || message || !data ? undefined
    : mode === "purchases" ? data.purchases ? data : undefined
    : mode === "supplies" ? data.supplies ? data : undefined : !data.partsOnly && !issue ? data : undefined;
  const options = mode === "materials" && (data?.grade || book.grades.has(line.key)) && <div className="mat-grade">
    <span>试算牌号</span>
    <SegmentedControl variant="workbench" options={steelOptions} value={grade} label="试算不锈钢牌号"
      onValueChange={value => book.setGrade(line.key, value)} />
  </div>;
  const status = <div className="mat-status">
    {message ? <p role="status">{message}</p> : timing ? <CostProgress timing={timing} />
      : issue ? <p role="alert">{issue}</p> : <TimedLoad label="核对成本明细" />}
    {!message && issue && <Button type="button" size="sm" variant="secondary" onClick={() => book.retry(line.key, "material")}>
      <RotateCw size={14} aria-hidden />重试</Button>}
  </div>;
  return { result, options, status };
}
