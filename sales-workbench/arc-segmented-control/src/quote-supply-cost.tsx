import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Fragment } from "react";
import { ChevronDown } from "lucide-react";
import type { SupplyBreakdown, SupplyCostRow } from "./selection-api";
import { money } from "./quote-material-cost";
import { aeKitPartName, kitEntries, kitAmount } from "./quote-kits";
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
    const entries = kitEntries(rows);
    return { name, rows, entries, cost: priced.length ? cents / 100 : null,
      trial: priced.some(row => row.reference), pending: entries.filter(entry =>
        entry.kit ? entry.members.some(pending) : pending(entry.first)).length };
  });
}

export function SupplyItem({ row, usageLabel = "每台用量" }: { row: SupplyCostRow; usageLabel?: string }) {
  const byLength = row.measure === "metre";
  const count = row.quantity == null ? "待核对" : row.quantity + " " + (byLength && /^(米|m)$/.test(row.unit) ? "件" : row.unit);
  const usage = byLength ? row.metres == null ? "待取量" : row.metres + " 米" : count;
  const rate = row.unitPrice != null && !row.included ? row.unitPrice + " 元/" + (byLength ? "米" : row.unit) : "";
  const revision = row.priceRevision ? " · 第 " + row.priceRevision + " 版" : "";
  const priceSource = row.priceSource;
  return <details className="mat-item supply-item">
    <summary>
      <span><strong>{aeKitPartName(row.code,row.name)}</strong>
        {row.specification && <small>{row.specification}</small>}
        {pending(row) && row.issue && row.issue !== "待补公式" && row.issue !== "待补单价" && <small className="supply-issue">{row.issue}</small>}
      </span>
      <span>{usage}</span>
      <span>{rate}</span>
      {row.included ? <strong className="supply-included">已含</strong> : row.amount == null
        ? <strong className="supply-issue">{row.issue?.includes("待补公式") ? "待补公式"
          : /价|未绑定自制件成本公式/.test(row.issue ?? "") ? "待补单价" : "待补"}</strong>
        : <strong>{money(row.amount)}</strong>}
      <ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      {row.code && <><dt>物料编码</dt><dd>{row.code}</dd></>}
      {row.stockKind && <><dt>附件类型</dt><dd>{row.stockKind === "accessory" ? "自制件" : "采购件"}</dd></>}
      <dt>用量来源</dt><dd>{row.source}</dd>
      {row.companions && <><dt>随件配套</dt><dd>{row.companions}</dd></>}
      {byLength && <>
        {row.paths?.length ? row.paths.map(part=><Fragment key={part.name}>
          <dt>{part.name}轨迹</dt><dd>{part.mm} mm</dd></Fragment>) :
          <><dt>{usageLabel}</dt><dd>{count}</dd>
          {row.lengthMm != null && <><dt>单件长度</dt><dd>{row.lengthMm} mm</dd></>}</>}
        {row.metres != null && <><dt>计价长度</dt><dd>{row.metres} 米</dd></>}</>}
      {row.included && <><dt>计价方式</dt><dd>随组件联动，不单计</dd></>}
      {priceSource && !row.included && <><dt>单价来源</dt><dd>{priceSource}{revision}</dd></>}
      {row.costComponents?.map(part => <Fragment key={part.name}>
        <dt>{part.name}</dt><dd>{part.formula}</dd>
      </Fragment>)}
      {row.formula && (row.amount != null || byLength) && <><dt>计算公式</dt><dd>{row.formula}</dd></>}
      {row.baseAmount != null && (row.sprayAmount != null || row.sprayFormula || row.issue) &&
        <><dt>基础金额</dt><dd>{money(row.baseAmount)}</dd></>}
      {row.sprayFormula && <><dt>喷塑公式</dt><dd>{row.sprayFormula}</dd></>}
      {row.sprayAmount != null && <><dt>喷塑费用</dt><dd>{money(row.sprayAmount)} · 仅计入辅材成本</dd></>}
    </dl>
  </details>;
}

export function SupplyEntries({ entries, usageLabel }: {
  entries: ReturnType<typeof kitEntries<SupplyCostRow>>; usageLabel?: string;
}) {
  return <>{entries.map(entry => {
    if (!entry.kit) return <SupplyItem key={entry.first.key} row={entry.first} usageLabel={usageLabel} />;
    const amount = kitAmount(entry.members);
    const included = entry.members.every(row => row.included);
    return <details key={entry.first.key} className="mat-item mat-kit supply-item">
      <summary>
        <span><strong>{entry.kit.name}</strong></span>
        <span>{entry.quantity} 套</span>
        <span>{amount != null && Number.isInteger(Math.round(amount * 100) / entry.quantity)
          ? Math.round(amount * 100) / entry.quantity / 100 + " 元/套" : ""}</span>
        {included ? <strong className="supply-included">已含</strong> : amount == null
          ? <strong className="supply-issue">{entry.members.some(row => row.issue?.includes("待补公式"))
            ? "待补公式" : "待补单价"}</strong> : <strong>{money(amount)}</strong>}
        <ChevronDown size={15} aria-hidden />
      </summary>
      {entry.members.map(row => <SupplyItem key={row.key} row={row} usageLabel={usageLabel} />)}
    </details>;
  })}</>;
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
      <SupplyEntries entries={item.entries} usageLabel={usageLabel} />
    </section>)}
  </>;
}

export function unpricedSupplyGroups(result?: SupplyBreakdown) {
  if (!result || result.complete) return [];
  // Filter first so a priced kit member cannot surface in a missing-price group.
  const rows = result.rows.filter(row => pending(row) && row.unitPrice == null && row.amount == null &&
    (!row.issue || /待补单价|缺价|无单价|单价未|未.*单价|未维护.*价格/.test(row.issue)));
  return supplyGroups({ ...result, rows });
}

export function MissingSupplyPrices({ products, close }: {
  products: { key: string; name: string; unit: string; groups: ReturnType<typeof supplyGroups> }[];
  close: () => void;
}) {
  const count = products.reduce((n, row) => n + row.groups.reduce((m, group) => m + group.pending, 0), 0);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="sel-dialog arc-workbench-theme mat-dialog qa-batches" title={"待补辅材单价 · " + count + " 项"}
      closeLabel="关闭" description={products.length === 1 ? products[0].name : "本批报价"}>
      <div className="qa-batch-list">
        {products.map(row => <section key={row.key}>
          {products.length > 1 && <h3>{row.name}</h3>}
          <div className="mat-columns" aria-hidden><span>名称 / 规格</span><span>每{row.unit}用量</span>
            <span>单价</span><span>状态</span></div>
          {row.groups.map(group => <section className="mat-group" key={group.name}>
            <h3>{group.name}</h3>
            <SupplyEntries entries={group.entries} usageLabel={"每" + row.unit + "用量"} />
          </section>)}
        </section>)}
        {!count && <p>没有待补单价的辅材</p>}
      </div>
    </DialogContent>
  </Dialog>;
}
