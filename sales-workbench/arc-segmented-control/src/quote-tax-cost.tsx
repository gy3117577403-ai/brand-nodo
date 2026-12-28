import { ChevronRight } from "lucide-react";
import { money } from "./quote-material-cost";
import type { Category, InternalTax } from "./quote-project-cost";
import "./quote-tax-cost.css";

function amount(cents?: number) {
  return cents == null ? "—" : money(cents / 100);
}

function rowNote(row: InternalTax["rows"][number]) {
  if (row.exempt) return "无另计";
  if (row.pending) return row.cents == null ? "待补" : "小计 · 待补";
  if (row.category === "喷涂费用") return row.cents === 0 ? "免喷" : "自喷原料";
  if (row.category === "成本运费") return row.trial ? "按重试算" : "";
  return row.trial ? "参考价" : "";
}

export function TaxDetails({ tax, unit, inspect }: {
  tax: InternalTax;
  unit: string;
  inspect: (category: Category) => void;
}) {
  const { priceCents, deliveredCents, baseCents, quantity, subtotal, issue } = tax;
  const pending = tax.rows.filter(row => row.pending).length;
  const freight = deliveredCents != null && priceCents != null ? deliveredCents - priceCents : undefined;
  return <div className="price-panel tax-panel">
    <div className="tax-result" aria-live="polite">
      <div>
        {tax.trial && subtotal != null && <span className="mat-trial">试算</span>}
        <strong>{subtotal == null ? "待核对" : money(subtotal)}<small> / {unit}</small></strong>
        {quantity && quantity > 1 && subtotal != null &&
          <span>{quantity} {unit}合计　{amount(Math.round(subtotal * 100) * quantity)}</span>}
      </div>
      {issue ? <p role={tax.negative ? "alert" : "status"}>{issue}</p>
        : <p>税基 × {tax.rate}%</p>}
    </div>
    <div className="tax-price">
      <span>折后报价</span><strong>{amount(priceCents)}</strong>
      <span>报价运费{quantity && quantity > 1 && tax.freightCents > 0 &&
        <small>本行 {amount(tax.freightCents)} ÷ {quantity} {unit}</small>}</span>
      <strong>{freight ? "＋" : ""}{amount(freight)}</strong>
    </div>
    <div className="tax-caption"><span>扣减项{pending > 0 && <small>待补 {pending} 项</small>}</span>
      <span>金额（元 / {unit}）</span></div>
    <section className="price-list" aria-label="税基扣减">
      {tax.rows.map(row => {
        const note = rowNote(row);
        const value = <span className="price-amount">{row.cents ? "−" : ""}{amount(row.cents)}</span>;
        const label = <span className="price-label">{row.category}
          {note && <small className={row.pending ? "tax-pending" : undefined}>{note}</small>}</span>;
        return row.exempt && row.category !== "附件成本"
          ? <div key={row.category} className="price-row tax-exempt">{label}{value}</div>
          : <button type="button" className="price-row" data-deduction={row.category} key={row.category}
              aria-label={"查看" + row.category + "明细"} onClick={() => inspect(row.category)}>
              {label}{value}<ChevronRight size={15} aria-hidden />
            </button>;
      })}
    </section>
    <div className="tax-base">
      <span>{pending ? "暂算税基" : "税基"}</span>
      <strong>{amount(baseCents)}</strong>
    </div>
  </div>;
}
