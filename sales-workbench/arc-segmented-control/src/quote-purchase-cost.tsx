import { ChevronDown } from "lucide-react";
import { SupplyDetails, SupplyItem, type supplyGroups } from "./quote-supply-cost";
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
  const made = parts.filter(part => part.id && selected.has(part.id));
  return <div className="purchase-details">
    {charged ? <SupplyDetails purchase result={result} groups={groups} group={group} unit={unit} />
      : <p role="status" className="purchase-empty">无另计采购件</p>}
    {!group && made.length > 0 && <section className="purchase-made">
      <h3>自制件</h3>
      {made.map(part => <div key={part.key}>
        <span>{part.name} × {part.quantity} {part.unit}</span>
        <span>{part.issue || "已归入材料成本"}</span>
      </div>)}
    </section>}
    {!group && result.excluded.length > 0 &&
      <details className="purchase-excluded" key={String(charged)} open={!charged}>
        <summary>已归入辅材成本 <span>{result.excluded.length} 项</span><ChevronDown size={16} aria-hidden /></summary>
        <div className="mat-columns" aria-hidden>
          <span>名称 / 规格</span><span>每台用量</span><span>单价</span><span>辅材金额</span>
        </div>
        {result.excluded.map(row => <SupplyItem row={row} key={row.key} />)}
      </details>}
  </div>;
}
