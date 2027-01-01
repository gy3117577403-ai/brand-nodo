import { ChevronDown } from "lucide-react";
import { SupplyDetails, SupplyEntries, type supplyGroups } from "./quote-supply-cost";
import { aeKitPartName, kitEntries } from "./quote-kits";
import type { MaterialCostRow, PurchaseBreakdown, Specs } from "./selection-api";
import "./quote-purchase-cost.css";

type Props = {
  result: PurchaseBreakdown;
  groups: ReturnType<typeof supplyGroups>;
  group?: string;
  unit: string;
  fields: Specs;
  parts: MaterialCostRow[];
};

export function PurchaseDetails({ result, groups, group, unit, fields, parts }: Props) {
  const charged = result.rows.length > 0;
  const selected = new Set([...(fields.catalogParts?.auxiliary ?? []),
    ...(fields.catalogParts?.accessory ?? [])].map(part => part.id));
  const made = result.finishedOptions ? [] : kitEntries(parts.filter(part => part.id && selected.has(part.id)));
  const excluded = kitEntries(result.excluded);
  return <div className="purchase-details">
    {charged ? <SupplyDetails purchase result={result} groups={groups} group={group} unit={unit} />
      : <p role="status" className="purchase-empty">无另计附件</p>}
    {!group && made.length > 0 && <section className="purchase-made">
      <h3>自制件</h3>
      {made.map(entry => <div key={entry.first.key}>
        <span title={entry.kit && entry.members.map(part => part.code).join("、")}>{entry.kit
          ? entry.kit.name + " × " + entry.quantity + " 套"
          : aeKitPartName(entry.first.code,entry.first.name) + " × " + entry.first.quantity + " " + entry.first.unit}</span>
        <span>{entry.kit ? entry.members.some(part => part.issue || part.amount == null)
          ? "待补价" : "已归入材料成本" : entry.first.issue || "已归入材料成本"}</span>
      </div>)}
    </section>}
    {!group && result.excluded.length > 0 &&
      <details className="purchase-excluded" key={String(charged)} open={!charged}>
        <summary>已归入辅材成本 <span>{excluded.length} 项</span><ChevronDown size={16} aria-hidden /></summary>
        <div className="mat-columns" aria-hidden>
          <span>名称 / 规格</span><span>每台用量</span><span>单价</span><span>辅材金额</span>
        </div>
        <SupplyEntries entries={excluded} />
      </details>}
  </div>;
}
