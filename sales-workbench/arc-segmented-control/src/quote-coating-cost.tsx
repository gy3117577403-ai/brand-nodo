import { TimedLoad } from "./quote-cost-progress";
import { ChevronDown } from "lucide-react";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Select } from "./arc/select/select";
import { money } from "./quote-material-cost";
import type { CoatingBreakdown, CoatingMode, CoatingRow } from "./selection-api";

export type CoatingControl = {
  mode: CoatingMode; finish: string; disabled: boolean; saving: boolean; issue?: string;
  change: (mode: CoatingMode) => void;
};

export function PlateCoating({ control, plate }: { control: CoatingControl; plate?: CoatingRow }) {
  const { mode, finish, disabled, saving, change, issue } = control;
  const follow = !finish ? "随柜体" : "随柜体 · " + (finish === "无" ? "不喷塑" : finish);
  return <div className="plate-coating" aria-busy={saving}>
    {saving && <TimedLoad label="保存" compact />}
    <Checkbox label="安装板喷涂" checked={mode !== "off"} disabled={disabled || saving}
      onCheckedChange={checked => change(checked === true ? "follow" : "off")} />
    {mode !== "off" && <Select label="安装板表面处理" hideLabel value={mode} disabled={disabled || saving}
      options={[{ value: "follow", label: follow }, { value: "平光", label: "平光" }, { value: "橘纹", label: "橘纹" }]}
      onValueChange={value => { if (value === "follow" || value === "平光" || value === "橘纹") change(value); }} />}
    {mode !== "off" && plate?.active && <span className="plate-fee" aria-live="polite">
      {plate.amount == null ? "待补" : (plate.basis === "参考价" ? "试算 " : "") + money(plate.amount) + " / 台"}
    </span>}
    {issue && <small role="alert">{issue}</small>}
  </div>;
}

const compact = (value: number, decimals = 3) => Number(value.toFixed(decimals));
const area = (value: number) => compact(value, 6) + " ㎡";

function CoatingItem({ row, source }: { row: CoatingRow; source: string }) {
  const { length, width, quantity, active, unitPrice, amount } = row;
  const dimensions = length != null && width != null;
  return <details className="mat-item">
    <summary>
      <span><strong>{row.name}</strong><small>{active ? row.finish : "不喷塑"}</small></span>
      <span>{dimensions ? compact(length) + " × " + compact(width) : "—"}</span>
      <span>{row.key==="color_extra"?"随柜体":quantity+" 件"}</span>
      <span>{active && row.area != null ? area(row.area) : "—"}</span>
      <span>{unitPrice != null ? unitPrice + " 元/㎡" : "—"}</span>
      <strong>{amount == null ? "待补" : money(amount)}</strong><ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      <dt>展开来源</dt><dd>{source}</dd>
      {row.key==="color_extra"&&<><dt>计费方式</dt><dd>按随柜体喷涂的面积汇总一次，安装板单独指定纹理时不计入。总面积不重复累加。</dd></>}
      {dimensions && row.area != null && <><dt>单面展开</dt>
        <dd>{length} × {width} × {quantity} ÷ 1,000,000 ≈ {area(row.area)}</dd></>}
      {!active ? <><dt>计费方式</dt><dd>未喷塑，不计入喷涂面积和费用。</dd></> : <>
        {row.source && <><dt>单价来源</dt><dd>{row.source}{row.basis && !row.source.includes(row.basis) && " · " + row.basis}</dd></>}
        {row.area != null && unitPrice != null && amount != null && <><dt>喷涂费用</dt>
          <dd>{area(row.area)} × {unitPrice} 元/㎡ ≈ {money(amount)}</dd></>}
        {row.issue && <><dt>待补</dt><dd>{row.issue}</dd></>}
      </>}
    </dl>
  </details>;
}

export function CoatingDetails({ result, control }: { result: CoatingBreakdown; control?: CoatingControl }) {
  const { trial, complete, rows, subtotal, total, quantity } = result;
  const missing = rows.filter(row => row.issue);
  return <>
    <div className="mat-summary">
      <div aria-live="polite">
        {(trial || !complete) && <span className="mat-trial">{trial && "试算"}{!complete && (subtotal == null ? "待补" : "小计")}</span>}
        {subtotal != null && <strong>{money(subtotal)}<small> / 台</small></strong>}
        <span>计费面积 {area(result.area)}</span>
        {quantity > 1 && total != null && <span>{quantity} 台{complete ? "合计" : "小计"} {money(total)}</span>}
      </div>
      {control && <PlateCoating control={control} />}
    </div>
    {missing.length > 0 && <div className="mat-missing" role="status">
      <strong>待补 {missing.length} 项</strong>
      <ul>{missing.map(row => <li key={row.key}><span>{row.name}</span><span>{row.issue}</span></li>)}</ul>
    </div>}
    <section className="mat-body" aria-label="板件喷涂">
      <div className="mat-columns" aria-hidden>
        <span>板件 / 表面处理</span><span>展开长 × 宽（mm）</span><span>用量</span><span>计费面积</span><span>单价</span><span>金额</span>
      </div>
      {rows.map(row => <CoatingItem key={row.key} row={row} source={result.source} />)}
      <div className="mat-basis">
        <span>按单面最大展开长宽计费，开孔和切角不扣，不加损耗。每行取到分后汇总。</span>
        <span>辅材喷塑计入辅材成本。</span>
      </div>
    </section>
  </>;
}
