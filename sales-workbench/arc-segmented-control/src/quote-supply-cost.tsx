import { ChevronDown } from "lucide-react";
import type { SupplyBreakdown, SupplyCostRow } from "./selection-api";
import { money } from "./quote-material-cost";
import "./quote-supply-cost.css";

const pending = (row: SupplyCostRow) => !row.included && (Boolean(row.issue) || row.amount == null);

export function supplyGroups(result?: SupplyBreakdown) {
  const groups = new Map<string, SupplyCostRow[]>();
  for (const row of result?.rows ?? []) {
    const rows = groups.get(row.group);
    if (rows) rows.push(row);
    else groups.set(row.group, [row]);
  }
  return Array.from(groups, ([name, rows]) => {
    // The server owns each line amount. An included part is visible for
    // inspection but contributes neither a second charge nor a missing price.
    const priced = rows.filter((row): row is SupplyCostRow & { amount: number } => !row.included && row.amount != null);
    const cents = priced.reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
    return { name, rows, cost: priced.length ? cents / 100 : null,
      trial: priced.some(row => row.reference), pending: rows.filter(pending).length };
  });
}

export function SupplyItem({ row, usageLabel = "每台用量" }: { row: SupplyCostRow; usageLabel?: string }) {
  const byLength = row.measure === "metre";
  const count = row.quantity == null ? "待核对" : row.quantity + " " + (byLength && /^(米|m)$/.test(row.unit) ? "件" : row.unit);
  const usage = byLength && row.metres != null ? row.metres + " 米" : count;
  const rate = row.unitPrice != null && !row.included ? row.unitPrice + " 元/" + (byLength ? "米" : row.unit) : "";
  const revision = row.priceRevision ? " · 第 " + row.priceRevision + " 版" : "";
  const priceSource = row.priceSource;
  return <details className="mat-item supply-item">
    <summary>
      <span><strong>{row.name}</strong>
        {row.specification && <small>{row.specification}</small>}
        {pending(row) && row.issue && <small className="supply-issue">{row.issue}</small>}
      </span>
      <span>{usage}</span>
      <span>{rate}</span>
      {row.included ? <strong className="supply-included">已含</strong> : row.amount == null
        ? <strong className="supply-issue">{/价|未绑定自制件成本公式/.test(row.issue ?? "") ? "待补价" : "待补"}</strong>
        : <strong>{money(row.amount)}</strong>}
      <ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      {row.code && <><dt>物料编码</dt><dd>{row.code}</dd></>}
      <dt>用量来源</dt><dd>{row.source}</dd>
      {row.companions && <><dt>随件配套</dt><dd>{row.companions}</dd></>}
      {byLength && <><dt>{usageLabel}</dt><dd>{count}</dd>
        {row.lengthMm != null && <><dt>单件长度</dt><dd>{row.lengthMm} mm</dd></>}
        {row.metres != null && <><dt>计价长度</dt><dd>{row.metres} 米</dd></>}</>}
      {row.included && <><dt>计价方式</dt><dd>随组件联动，不单计</dd></>}
      {priceSource && !row.included && <><dt>单价来源</dt><dd>{priceSource}{revision}</dd></>}
      {row.formula && <><dt>计算公式</dt><dd>{row.formula}</dd></>}
      {row.baseAmount != null && (row.sprayAmount != null || row.sprayFormula || row.issue) &&
        <><dt>基础金额</dt><dd>{money(row.baseAmount)}</dd></>}
      {row.sprayFormula && <><dt>喷塑公式</dt><dd>{row.sprayFormula}</dd></>}
      {row.sprayAmount != null && <><dt>喷塑费用</dt><dd>{money(row.sprayAmount)} · 仅计入辅材成本</dd></>}
    </dl>
  </details>;
}

type DetailProps = {
  result: SupplyBreakdown;
  groups: ReturnType<typeof supplyGroups>;
  group?: string;
  unit: string;
  purchase?: boolean;
};

export function SupplyDetails({ result, groups, group, unit, purchase }: DetailProps) {
  const visible = group ? groups.filter(item => item.name === group) : groups;
  if (!visible.length) return null;
  const selected = group ? visible[0] : undefined;
  const subtotal = selected ? selected.cost : result.subtotal;
  const total = subtotal == null ? null : Math.round(subtotal * 100) * result.quantity / 100;
  const trial = selected ? selected.trial : result.trial;
  const missing = visible.reduce((sum, item) => sum + item.pending, 0);
  const partial = selected ? missing > 0 : !result.complete;
  const usageLabel = "每" + unit + "用量";
  return <>
    <div className="mat-summary">
      <div aria-live="polite">
        {group}
        {subtotal != null && <>
          {(trial || partial) && <span className="mat-trial">{trial && "试算"}{partial && "小计"}</span>}
          <strong>{money(subtotal)}<small> / {unit}</small></strong>
          {result.quantity > 1 && total != null &&
            <span>{result.quantity} {unit}{partial ? "小计" : "合计"}　{money(total)}</span>}
        </>}
      </div>
      {missing > 0 && <span className="supply-issue">待补 {missing} 项</span>}
    </div>
    <div className="mat-columns" aria-hidden>
      <span>名称 / 规格</span><span>{usageLabel}</span><span>单价</span><span>金额</span>
    </div>
    {visible.map(item => <section key={item.name} className="mat-group">
      {!group && <h3><span>{item.name}</span>{(!purchase || visible.length > 1) && <strong>{money(item.cost)}</strong>}</h3>}
      {item.rows.map(row => <SupplyItem row={row} key={row.key} usageLabel={usageLabel} />)}
    </section>)}
    {!purchase && result.source && <div className="mat-basis">{result.source}</div>}
  </>;
}
