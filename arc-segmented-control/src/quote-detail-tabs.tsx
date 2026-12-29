import { liveCost, projectCategories, projectCost, type Category, type MaterialEstimate, type ProjectAudit } from "./quote-project-cost";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { createRoot } from "react-dom/client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { partLabels, partTypeLabel } from "./part-labels";
import { sheetCategories, type SheetCategory } from "./engineering-api";
import "./quote-detail-tabs.css";

export interface QuoteDetailLine {
  id: string;
  number?: number;
  name: string;
  series?: string;
  materialName?: string;
  specification?: string;
  material?: string;
  mountMaterial?: SheetCategory | "";
  cabinetMaterial?: SheetCategory | "";
  unit?: string;
  quantity?: string | number;
  type?: string;
  costUnit?: number;
  costTotal?: number;
  discount?: boolean | "partial";
  discountFactor?: number;
  unitPrice?: number;
  amount?: number;
}

export const costCategories = ["材料成本", "辅材成本", "制造成本", "人工成本", "自制件成本", "喷涂费用", "管理费用", "税费", "运费"] as const;

export interface QuoteCostLine {
  id: string;
  lineId?: string;
  category: typeof costCategories[number] | "附件成本" | "成本运费";
  name: string;
  specification?: string;
  formula?: string;
  unit?: string;
  unitPrice?: number;
  amount?: number;
  note?: string;
}

const accessoryComponents = ["材料成本", "喷塑成本", "辅材成本", "人工费用"] as const;

interface AccessoryCost {
  formula: string;
  amount: number;
}

export interface QuoteAccessory {
  id: string;
  lineId?: string;
  name: string;
  specification?: string;
  type?: "自制件" | "采购件" | "附件" | "辅料" | "外购件";
  cost?: number;
  price?: number;
  perUnit?: number;
  quantity?: number;
  costTotal?: number;
  quoteTotal?: number;
  factor?: number;
  included?: boolean;
  referencePrice?: boolean;
  components?: Partial<Record<typeof accessoryComponents[number], AccessoryCost>>;
}

export type CostInspection = { lineId: string; category: Category; trigger: HTMLButtonElement };

interface Props {
  salesDetail?: {
    audit?: Record<string, ProjectAudit>;
    materials?: Record<string, MaterialEstimate>;
    costReport?: ReturnType<typeof projectCost>;
    onCost?: (target: CostInspection) => void;
    renderCostProgress?: (line: QuoteDetailLine) => ReactNode;
    activeLineId?: string;
    selectedId?: string;
    onSelectProduct?: (lineId?: string) => void;
    stale?: boolean;
    costStatus?: string;
    freightPending?: boolean;
    partial?: boolean;
    showParts?: boolean;
    renderFactor?: (line: QuoteDetailLine) => ReactNode;
    actions?: ReactNode;
    accessoryPrices?: ReactNode;
  };
  lines: QuoteDetailLine[];
  accessories?: QuoteAccessory[];
  costs?: QuoteCostLine[];
  costEmptyMessage?: string;
  formatAmount: (amount: number) => string;
  total?: number;
  freight?: number;
  productFreightCents?: Record<string, number>;
  className?: string;
}

const salesColumns = ["序号", "产品名称", "产品系列", "规格型号", "数量", "运费", "成本单价", "成本总价", "报价", "报价总价", "折扣系数"];
const adjustmentColumns = [...salesColumns.slice(0, 4), "运费", partLabels.accessory, partLabels.auxiliary, "数量", ...salesColumns.slice(6)];
const quoteColumns = ["序号", "物料名称", "规格型号", "材质", "报价数量", "类型", "成本单价", "成本总价", "单价", "折扣总价", "折扣"];
const costColumns = ["序号", "物料名称", "规格型号", "计算公式", "单位", "单价", "金额", "备注"];
const accessoryLabel = "附件清单";
const accessoryColumns = ["序号", "附件名称", "规格型号", "类型", "报价", "成本", ...accessoryComponents];

interface DetailRow {
  id: string;
  cells: ReactNode[];
  part?: boolean;
}

function columnProps(column: string) {
  return {
    "data-parts": column === partLabels.accessory || column === partLabels.auxiliary || undefined,
    "data-numeric": /数量|单价|总价|金额|运费|大小|^成本$|^报价$/.test(column) || undefined,
    "data-center": /^(序号|折扣|折扣系数)$/.test(column) || undefined,
    "data-wrap": /^(计算公式|备注)$/.test(column) || accessoryComponents.some(item => item === column) || undefined,
  };
}

interface ProductGroup {
  freight?: string;
  id: string;
  title: string;
  sections: { category?: string; rows: DetailRow[] }[];
}

function productRow(detail: Props["salesDetail"], id: string): React.HTMLAttributes<HTMLTableRowElement> {
  const pick = detail?.onSelectProduct;
  if (!pick) return {};
  const selected = detail.selectedId === id;
  return {
    tabIndex: 0, "aria-selected": selected,
    onClick: event => {
      const control = (event.target as Element).closest("input,button,a,select,textarea");
      if (!selected || !control) pick(selected ? undefined : id);
    },
    onKeyDown: event => {
      if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      pick(selected ? undefined : id);
    },
  };
}

function DetailTable({ label, columns, groups, empty, total, freight, partial, salesDetail }: {
  salesDetail?: Props["salesDetail"];
  partial?: boolean;
  label: string;
  columns: string[];
  groups: ProductGroup[];
  empty: string;
  total?: string;
  freight?: string;
}) {
  const flat = columns === salesColumns || columns === adjustmentColumns;
  const emptyRow = <tr><td colSpan={columns.length} className="quote-detail-empty">{empty}</td></tr>;
  return <div className="quote-detail-scroll" role="region" aria-label={label + "表格"} tabIndex={0}>
    <table data-workbench-table-off="" className="quote-detail-table">
      <thead><tr>{columns.map(column => <th scope="col" key={column} {...columnProps(column)}>{column}</th>)}</tr></thead>
      {groups.map(group => <tbody key={group.id} aria-label={group.title}>
        {!flat && <tr className="quote-detail-product"><th scope="rowgroup" colSpan={columns.length}>{group.title}</th></tr>}
        {group.sections.length ? group.sections.map(section => <Fragment key={section.category ?? group.id}>
          {section.category && <tr className="quote-detail-category"><th colSpan={columns.length}>{section.category}</th></tr>}
          {section.category && !section.rows.length && <tr className="quote-detail-group-empty">
            <td colSpan={columns.length}>暂无明细</td>
          </tr>}
          {section.rows.map(row => <tr key={row.id} {...(!row.part && productRow(salesDetail, group.id))} className={row.part ? "quote-part-row" : undefined}>
            {row.cells.map((cell, index) => <td key={index} {...columnProps(columns[index])}>{cell ?? "—"}</td>)}
          </tr>)}
        </Fragment>) : emptyRow}
        {group.freight !== undefined && <tr><th scope="row" colSpan={columns.length - 2}>产品运费</th>
          <td data-numeric>{group.freight}</td><td /></tr>}
      </tbody>)}
      {!groups.length && <tbody>{emptyRow}</tbody>}
      {(freight !== undefined || total !== undefined) && <tfoot>
        {freight !== undefined && <tr><th scope="row" colSpan={columns.length - 2}>运费</th>
          <td data-numeric>{freight}</td><td /></tr>}
        {total !== undefined && <tr onClick={() => salesDetail?.onSelectProduct?.()}><th scope="row" colSpan={columns.length - 2}>{partial ? "已选型产品小计" : "整单报价合计"}</th>
          <td data-numeric>{total}</td><td /></tr>}
      </tfoot>}
    </table>
  </div>;
}

function DiscountIndicator({ eligible, factor }: { eligible?: boolean | "partial"; factor?: number }) {
  if (factor !== undefined) {
    if (factor >= 0 && factor < 1) return <span className="tabular">{factor}</span>;
    return <span className="quote-discount-indicator" data-eligible={false} role="img" aria-label="未打折" title="未打折">×</span>;
  }
  if (eligible === undefined) return <span title="折扣资格待确认">—</span>;
  if (eligible === "partial") return <span title="部分金额参与折扣">部分</span>;
  const label = eligible ? "可打折" : "不可打折";
  return <span className="quote-discount-indicator" data-eligible={eligible} role="img" aria-label={label} title={label}>
    {eligible ? "✓" : "×"}
  </span>;
}

function quoteSpecification(line: QuoteDetailLine) {
  const specification = line.specification?.trim();
  const material = line.material?.trim();
  // Earlier sales calculations saved cabinet dimensions and the material code together.
  const legacy = specification?.match(/^(\d+(?:\.\d+)? × \d+(?:\.\d+)? × \d+(?:\.\d+)? mm) · (SECC|SUS304|SUS316)$/i);
  if (line.cabinetMaterial && sheetCategories[line.cabinetMaterial]) {
    return { specification: legacy?.[1] ?? specification, material: material || sheetCategories[line.cabinetMaterial] };
  }
  if (line.mountMaterial && sheetCategories[line.mountMaterial]) {
    const enclosure = material || legacy?.[2];
    const plate = "安装板 " + sheetCategories[line.mountMaterial];
    return { specification: legacy?.[1] ?? specification, material: enclosure ? "箱体 " + enclosure + " · " + plate : plate };
  }
  if (legacy) return { specification: legacy[1], material: material || legacy[2] };
  return { specification, material };
}

function groupByProduct<T extends { id: string; lineId?: string }>(lines: QuoteDetailLine[], items: T[]) {
  const groups = new Map(lines.map(line => [line.id, [] as T[]]));
  const unassigned: T[] = [];
  for (const item of items) {
    const owner = item.lineId ?? item.id.split(":", 1)[0];
    (groups.get(owner) ?? unassigned).push(item);
  }
  return { groups, unassigned };
}

function ProjectCostTable({ lines, costs = [], salesDetail, formatAmount, total, freight = 0, productFreightCents = {} }: Props) {
  const [expanded, setExpanded] = useState<string>();
  const [summary, setSummary] = useState<{ category: Category; trigger: HTMLButtonElement }>();
  const table = useRef<HTMLTableElement>(null);
  const onCost = salesDetail?.onCost;
  // Only the visible cost tab owns the shortcuts. A different row can have keyboard focus.
  useEffect(() => {
    if (!onCost || !table.current || summary) return;
    const root = table.current;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey ||
          event.shiftKey || event.metaKey || !root.getClientRects().length) return;
      const category = ({ m: "材料成本", f: "辅材成本", l: "人工成本" } as const)[event.key.toLowerCase() as "m" | "f" | "l"];
      if (!category || (event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox]'))) return;
      // The sales shell also mounts hidden contract panels and an error dialog.
      const overlays = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]');
      if (Array.from(overlays).some(el => el.getClientRects().length)) return;
      const row = document.activeElement?.closest("tr[data-cost-product]");
      const product = row && root.contains(row) ? row :
        Array.from(root.rows).find(tr => tr.dataset.costProduct === salesDetail?.activeLineId && tr.hasAttribute("data-cost-product"));
      const button = product?.querySelector<HTMLButtonElement>('button[data-cost="' + category + '"]');
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onCost, summary, salesDetail?.activeLineId, salesDetail?.stale, lines.length]);
  const data = salesDetail?.costReport ?? projectCost(lines, costs, salesDetail?.audit ?? {}, productFreightCents, total, salesDetail?.materials);
  if (!lines.length) return <p className="quote-detail-empty">暂无产品</p>;
  if (salesDetail?.stale) return <p role="status">报价数据已变更，请更新报价后再核对整单成本。</p>;
  const money = (n?: number) => n === undefined ? "—" : formatAmount(n / 100);
  const materialAmount = (amount: number, trial: boolean, partial: boolean) =>
    (trial ? "试算" : "") + (partial ? "小计" : "") + (trial || partial ? " " : "") + money(amount);
  const totals = projectCategories.map((category, index) => {
    const value = data.totals[index];
    const known = category === "材料成本" ? data.knownMaterials : category === "辅材成本" ? data.knownSupplies
      : category === "人工成本" ? data.knownLabor : category === "喷涂费用" ? data.knownCoating
      : category === "附件成本" ? data.knownPurchases : category === "税费" ? data.knownTax
      : category === "成本运费" ? data.knownCostFreight : undefined;
    const trial = category === "材料成本" ? data.materialTrial : category === "辅材成本" ? data.supplyTrial
      : category === "人工成本" ? data.laborTrial : category === "喷涂费用" ? data.coatingTrial
      : category === "附件成本" ? data.purchaseTrial : category === "税费" ? data.taxTrial
      : category === "成本运费" && data.freightTrial;
    const amount = value ?? known;
    return { category, label: amount === undefined ? "—" : materialAmount(amount, trial, value === undefined) };
  });
  const summaryIndex = summary && projectCategories.indexOf(summary.category);
  function entry(line: QuoteDetailLine, category: Category, label: string, caption = false) {
    const text = (caption ? category + " " : "") + label;
    if (!onCost) return text;
    const shortcut = category === "材料成本" ? "M" : category === "辅材成本" ? "F" : category === "人工成本" ? "L" : undefined;
    return <button type="button" className="cost-entry" data-cost={category} aria-haspopup="dialog"
      aria-label={line.name + category + " " + (label === "—" ? "待核算" : label)}
      aria-keyshortcuts={shortcut} title={"查看" + category + "明细" + (shortcut ? " (" + shortcut + ")" : "")}
      onClick={e => {
        e.stopPropagation();
        onCost({ lineId: line.id, category, trigger: e.currentTarget });
      }}>{text}</button>;
  }
  const totalFreight = data.rows.reduce((sum, row) => sum + row.shipping, Math.round(freight * 100));
  const quantity = [...data.quantities].map(([unit, qty]) => qty + " " + unit).join("、");
  const columns = ["序号", "产品名称", "规格型号", "数量", "报价运费", "报价总价", "成本单价", "成本总价",
    ...projectCategories];
  const details = (items: QuoteCostLine[], line?: QuoteDetailLine) => <table className="quote-detail-table">
    <thead><tr>{["成本类型", "明细项目", "规格 / 说明", "计算公式", "单位", "单价", "金额", "备注"].map(name =>
      <th scope="col" key={name}>{name}</th>)}</tr></thead>
    <tbody>{items.map((item, index) => <tr key={index}><td>{item.category}</td><td>{item.name}</td>
      <td>{item.specification || "—"}</td><td>{item.formula || "—"}</td><td>{item.unit || "—"}</td>
      <td>{moneyValue(item.unitPrice)}</td><td>{line && projectCategories.includes(item.category as Category)
        ? entry(line, item.category as Category, moneyValue(item.amount)) : moneyValue(item.amount)}</td><td>{item.note || "—"}</td></tr>)}</tbody>
  </table>;
  function moneyValue(value?: number) { return value == null || !Number.isFinite(value) ? "—" : formatAmount(value); }
  return <div className="quote-cost-report">
    <div className="quote-cost-heading">
      <strong>{salesDetail?.partial ? "已选型产品成本" : "整单成本"}　{money(data.cost)}</strong>
      {data.knownAttachments !== undefined && <span>已知附件成本 {materialAmount(data.knownAttachments, data.purchaseTrial, data.knownPurchases !== undefined)}</span>}
    </div>
    <div className="quote-detail-scroll" role="region" aria-label="整单成本表格" tabIndex={0}>
      <table ref={table} className="quote-detail-table quote-project-cost" data-workbench-table-off="">
        <thead><tr>{columns.map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{data.rows.map(({ line, qty, items, details: ledger, parts, material, unit, amounts, cost, revenue, shipping, conflict, knownParts }, index) => {
          const open = expanded === line.id;
          const cell = (name: Category, caption = false) => {
            const value = amounts.get(name);
            const estimate = liveCost(material, name);
            let label = money(value);
            if (name === "材料成本" && material && estimate) {
              label = material.lookup === "checking" ? "核对中…" : material.lookup === "failed" ? "重新查价"
                : value === undefined ? (onCost ? "查价" : "—")
                : material.partsOnly ? "自制件小计 " + money(value) : materialAmount(value, material.trial, !material.complete);
            } else if (name === "税费" && material?.tax?.negative) label = "税基为负";
            else if (estimate && value !== undefined) {
              label = materialAmount(value, estimate.trial, name !== "税费" && !estimate.complete);
            } else if (name === "附件成本" && knownParts !== undefined) label = "已知 " + money(knownParts);
            return entry(line, name, label, caption);
          };
          return <Fragment key={line.id}><tr {...productRow(salesDetail, line.id)} data-cost-product={line.id}>
            <td>{line.number ?? index + 1}</td>
            <td>{line.name} <button type="button" aria-expanded={open} aria-label={line.name + "成本明细"}
              onClick={() => setExpanded(open ? undefined : line.id)}>{open ? "收起" : "明细"}</button>
              {salesDetail?.renderCostProgress?.(line)}</td>
            <td>{line.specification || "—"}</td><td>{qty ?? "—"} {line.unit}</td>
            <td>{money(shipping)}</td><td>{money(revenue)}</td>
            <td>{unit === undefined ? "未核算" : money(unit)}</td>
            <td>{conflict ? "待核对" : cost === undefined ? "待完善" : money(cost)}</td>
            {projectCategories.map(name => <td key={name}>{cell(name)}</td>)}
          </tr>
          {open && <tr className="quote-cost-expanded"><td colSpan={columns.length}>
            <div><strong>{line.name} · 单件成本明细</strong>
              {material && <div className="cost-inline">
                {liveCost(material, "材料成本") && cell("材料成本", true)}
                {material.supplies && cell("辅材成本", true)}{material.labor && cell("人工成本", true)}
                {material.coating && cell("喷涂费用", true)}
                {"purchases" in material && cell("附件成本", true)}
                {material.tax && cell("税费", true)}
              </div>}
              {!material && cost === undefined && <p>{conflict ? "成本单价与保存的总价不一致，请核对原单。" :
                "本项成本尚未核算完整，以下仅列已知费用。"}</p>}
              {!!ledger.length && details(ledger, line)}
              {!items.length && (parts.length ? details(parts.map(part => ({
                ...part, category: "附件成本", amount: part.costCents == null ? undefined : part.costCents / 100,
                formula: part.trial?.formula, unit: part.trial ? "根" : undefined, unitPrice: part.trial?.unitPrice,
                note: part.trial ? "按尺寸试算 · 每台 " + part.trial.usage + " 根" : part.costCents == null ? "待完善" : "已含每台用量",
              })), line) : !material && <p>{salesDetail?.audit?.[line.id]?.standalone ? "独立附件成本 " + money(unit) : "本版未记录其他成本分项。"}</p>)}
            </div>
          </td></tr>}
          </Fragment>;
        })}</tbody>
        <tfoot><tr onClick={() => salesDetail?.onSelectProduct?.()}><th scope="row" colSpan={3}>{salesDetail?.partial ? "已选型产品小计" : "整单汇总"}</th><td>{quantity || "—"}</td>
          <td>{money(totalFreight)}</td><td>{money(data.revenue)}</td>
          <td>—</td><td>{money(data.cost)}</td>
          {totals.map(({ category, label }) => <td key={category}>{onCost
            ? <button type="button" className="cost-entry" aria-haspopup="dialog"
                aria-label={(salesDetail?.partial ? "已选型产品小计" : "整单汇总") + category + " " + label}
                title={"查看" + category + "汇总"} onClick={e => {
                  e.stopPropagation();
                  setSummary({ category, trigger: e.currentTarget });
                }}>{label}</button>
            : label}</td>)}
        </tr></tfoot>
      </table>
    </div>
    {summary && summaryIndex !== undefined && onCost && <Dialog open onOpenChange={open => { if (!open) setSummary(undefined); }}>
      <DialogContent title={summary.category + "汇总"} closeLabel="关闭成本汇总"
        description={(salesDetail?.partial ? "已选型产品小计" : "整单汇总") + " · " + totals[summaryIndex].label}
        className="arc-workbench-theme sel-dialog cost-summary-dialog" onCloseAutoFocus={e => {
          e.preventDefault();
          summary.trigger.focus({ preventScroll: true });
        }}>
        <div className="cost-summary-list">
          <div><span>产品</span><span>单价</span><span>数量</span><span>金额</span></div>
          {data.rows.map(row => {
            const value = row.amounts.get(summary.category);
            const estimate = liveCost(row.material, summary.category);
            const badge = summary.category === "税费" && row.material?.tax?.negative ? "税基为负"
              : estimate && value !== undefined
              ? (estimate.trial ? "试算" : "") + (estimate.complete || summary.category === "税费" ? "" : "小计") : "";
            return <div key={row.line.id}>
              <span>{row.line.name}{badge && <small>{badge}</small>}</span>
              <span>{money(value)}</span><span>{row.qty ?? "—"} {row.line.unit}</span>
              <strong>{money(row.totals[summaryIndex])}</strong>
            </div>;
          })}
        </div>
      </DialogContent>
    </Dialog>}
    {data.unassigned.length > 0 && <details><summary>归属待核对 · {data.unassigned.length} 项，暂不合计</summary>
      {details(data.unassigned)}</details>}
  </div>;
}



export function QuoteDetailTabs({ salesDetail, lines, accessories = [], costs = [], costEmptyMessage, formatAmount, total, freight = 0, productFreightCents = {}, className = "" }: Props) {
  const money = (amount?: number) => amount === undefined ? null : formatAmount(amount);
  const products = lines.map((line, index) => ({
    id: line.id, title: `产品 ${String(line.number ?? index + 1).padStart(2, "0")} · ${line.name}`,
  }));
  const [tab, setTab] = useState("quote");
  const [pricesVisited, setPricesVisited] = useState(false);
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const parts = salesDetail?.showParts ? groupByProduct(lines, accessories).groups : undefined;
  const priceGroups = lines.map((line, index) => {
    if (salesDetail) {
      const { specification } = quoteSpecification(line);
      const pendingCost = <span className="quote-cost-state">{salesDetail.costStatus ?? "—"}</span>;
      const children: DetailRow[] = [];
      function partCell(label: string) {
        const items = parts?.get(line.id)?.filter(item => partTypeLabel(item.type) === label && item.name.trim());
        if (!items?.length) return null;
        const key = line.id + ":" + label;
        const open = Boolean(expandedParts[key]);
        if (open) items.forEach((part, i) => {
          const count = part.quantity ?? (part.perUnit && Number(line.quantity) > 0 ? part.perUnit * Number(line.quantity) : undefined);
          const cost = part.costTotal ?? (count && part.cost != null ? count * part.cost : undefined);
          const amount = part.quoteTotal ?? (count && part.price != null ? count * part.price : undefined);
          children.push({ id: key + ":" + part.id + ":" + i, part: true, cells: [
            "", "", "", part.specification || null, "",
            label === partLabels.accessory ? part.name : "", label === partLabels.auxiliary ? part.name : "",
            count == null ? null : Number(count.toFixed(6)), money(part.cost), money(cost),
            part.referencePrice ? <span title="取自当前价格库销售面价，按本行系数折算">{money(part.price)} <small>参考</small></span>
              : money(part.price) ?? "待补价",
            money(amount) ?? "待补价", part.factor,
          ] });
        });
        return <div className="quote-part-cell">
          <span>{items.map(item => item.name).join("、")}</span>
          <button type="button" aria-expanded={open} aria-label={(open ? "收起" : "查看") + line.name + "的" + label}
            onClick={() => setExpandedParts(old => ({...old, [key]: !old[key]}))}>{open ? "收起" : "查看"}</button>
        </div>;
      }
      const share = productFreightCents[line.id] ?? 0;
      const shipping = salesDetail.freightPending ? "待计算" : freight > 0 && productFreightCents[line.id] === undefined
        ? "—" : formatAmount(share / 100);
      // Only the displayed selling figures include shipping. Costs and discounts use the original quote.
      const gross = parts && !salesDetail.freightPending && line.amount != null ? Math.round(line.amount * 100) + share : undefined;
      const unit = gross != null && Number(line.quantity) > 0 ? Math.round(gross / Number(line.quantity)) / 100 : line.unitPrice;
      const size = parts ? specification?.replace(/(\d)\s*mm$/i, "$1") : specification;
      const cells = [index + 1, line.name, line.series || line.type || null,
        size || null, ...(parts ? [shipping, partCell(partLabels.accessory), partCell(partLabels.auxiliary), line.quantity]
          : [line.quantity, shipping]),
        line.costUnit == null ? pendingCost : money(line.costUnit),
        line.costTotal == null ? pendingCost : money(line.costTotal), money(unit), money(gross == null ? line.amount : gross / 100),
        salesDetail.renderFactor?.(line) ?? line.discountFactor ?? 1];
      return { ...products[index], sections: [{ rows: [{ id: line.id, cells }, ...children] }] };
    }
    const { specification, material } = quoteSpecification(line);
    const row = {
      id: line.id, cells: [
        line.number ?? index + 1, line.materialName ?? line.name, specification || undefined, material || undefined,
        line.quantity === undefined ? undefined : [line.quantity, line.unit].filter(value => value != null).join(" "),
        partTypeLabel(line.type), money(line.costUnit), money(line.costTotal), money(line.unitPrice), money(line.amount),
        <DiscountIndicator eligible={line.discount} factor={line.discountFactor} />,
      ],
    };
    const productFreight = productFreightCents[line.id];
    return { ...products[index], sections: [{ rows: [row] }],
      freight: productFreight ? formatAmount(productFreight / 100) : undefined };
  });
  function costSections(items: QuoteCostLine[]) {
    let number = 0;
    return costCategories.map(category => {
      const rows = items.filter(line => (line.category === "附件成本" ? "自制件成本" : line.category) === category).map(line => ({
        id: line.id, cells: [++number, line.name, line.specification, line.formula, line.unit,
          money(line.unitPrice), money(line.amount), line.note],
      }));
      return { category, rows };
    });
  }
  function accessorySections(items: QuoteAccessory[]) {
    const rows = items.map((item, index) => {
      const type = partTypeLabel(item.type);
      return { id: item.id, cells: [
        index + 1, item.name, item.specification, type, money(item.price), money(item.cost),
        ...accessoryComponents.map(name => {
          if (type === partLabels.auxiliary) return <span aria-label="不适用" />;
          const detail = type === partLabels.accessory ? item.components?.[name] : undefined;
          return detail?.formula.trim() ? <div className="quote-formula-value">
            <span>{detail.formula}</span><strong>{formatAmount(detail.amount)}</strong>
          </div> : null;
        }),
      ] };
    });
    return rows.length ? [{ rows }] : [];
  }
  function sectionsByProduct<T extends { id: string; lineId?: string }>(
    items: T[], sections: (items: T[]) => ProductGroup["sections"],
  ) {
    const { groups, unassigned } = groupByProduct(lines, items);
    const result = products.map(product => ({ ...product, sections: sections(groups.get(product.id)!) }));
    if (unassigned.length) result.push({ id: "unassigned", title: "归属待核对", sections: sections(unassigned) });
    return result;
  }
  return <section className={"quote-detail-section arc-workbench-theme " + className} aria-label="底部明细">
    <Tabs value={tab} onValueChange={key => {
      setTab(key);
      if (key === "prices") setPricesVisited(true);
    }}>
      <TabsList aria-label="底部明细页签">
        <TabsTrigger value="quote">报价明细</TabsTrigger>
        <TabsTrigger value="cost">成本明细</TabsTrigger>
        {salesDetail?.accessoryPrices && <TabsTrigger value="prices">附件价格明细</TabsTrigger>}
        {!salesDetail && <TabsTrigger value="files">{accessoryLabel}</TabsTrigger>}
      </TabsList>
      <TabsContent value="quote">
        {salesDetail?.actions}
        <DetailTable label="报价明细" salesDetail={salesDetail} partial={salesDetail?.partial} columns={parts ? adjustmentColumns : salesDetail ? salesColumns : quoteColumns} groups={priceGroups} empty="暂无报价明细"
          freight={!parts && freight > 0 ? formatAmount(freight) : undefined}
          total={total === undefined ? undefined : formatAmount(total)} />
      </TabsContent>
      <TabsContent value="cost">
        {salesDetail ? <ProjectCostTable lines={lines} costs={costs} salesDetail={salesDetail}
          formatAmount={formatAmount} total={total} freight={freight} productFreightCents={productFreightCents} />
          : <DetailTable label="成本明细" columns={costColumns}
          groups={costEmptyMessage && !costs.length ? [] : sectionsByProduct(costs, costSections)}
          empty={costEmptyMessage ?? "暂无成本数据"} />}
      </TabsContent>
      {salesDetail?.accessoryPrices && pricesVisited && <TabsContent value="prices" forceMount
        style={tab === "prices" ? undefined : { display: "none" }}>
        {salesDetail.accessoryPrices}
      </TabsContent>}
      {!salesDetail && <TabsContent value="files">
        <DetailTable label={accessoryLabel} columns={accessoryColumns} groups={sectionsByProduct(accessories, accessorySections)}
          empty="暂无附件" />
      </TabsContent>}
    </Tabs>
  </section>;
}

export function mountQuoteDetailTabs(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  root.render(<QuoteDetailTabs {...props} />);
  return { dispose: () => root.unmount() };
}
