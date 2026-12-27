import { Fragment, type ReactNode } from "react";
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
  category: typeof costCategories[number] | "附件成本";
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
  components?: Partial<Record<typeof accessoryComponents[number], AccessoryCost>>;
}

interface Props {
  salesDetail?: {
    renderFactor?: (line: QuoteDetailLine) => ReactNode;
    actions?: ReactNode;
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

const salesColumns = ["序号", "产品名称", "产品系列", "物料名称", "规格型号", "数量", "成本单价", "成本总价", "报价", "报价总价", "折扣系数"];
const quoteColumns = ["序号", "物料名称", "规格型号", "材质", "报价数量", "类型", "成本单价", "成本总价", "单价", "折扣总价", "折扣"];
const costColumns = ["序号", "物料名称", "规格型号", "计算公式", "单位", "单价", "金额", "备注"];
const accessoryLabel = "附件清单";
const accessoryColumns = ["序号", "附件名称", "规格型号", "类型", "报价", "成本", ...accessoryComponents];

interface DetailRow {
  id: string;
  cells: ReactNode[];
}

function columnProps(column: string) {
  return {
    "data-numeric": /数量|单价|总价|金额|大小|^成本$|^报价$/.test(column) || undefined,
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

function DetailTable({ label, columns, groups, empty, total, freight }: {
  label: string;
  columns: string[];
  groups: ProductGroup[];
  empty: string;
  total?: string;
  freight?: string;
}) {
  const flat = columns === salesColumns;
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
          {section.rows.map(row => <tr key={row.id}>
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
        {total !== undefined && <tr><th scope="row" colSpan={columns.length - 2}>整单报价合计</th>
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

export function QuoteDetailTabs({ salesDetail, lines, accessories = [], costs = [], costEmptyMessage, formatAmount, total, freight = 0, productFreightCents = {}, className = "" }: Props) {
  const money = (amount?: number) => amount === undefined ? null : formatAmount(amount);
  const products = lines.map((line, index) => ({
    id: line.id, title: `产品 ${String(line.number ?? index + 1).padStart(2, "0")} · ${line.name}`,
  }));
  const allocated = salesDetail ? Object.values(productFreightCents).reduce((sum, n) => sum + n, 0) / 100 : 0;
  const priceGroups = lines.map((line, index) => {
    if (salesDetail) {
      const { specification } = quoteSpecification(line);
      const cells = [index + 1, line.name, line.series || line.type || null, line.materialName || line.name,
        specification || null, line.quantity == null ? null : [line.quantity, line.unit].filter(Boolean).join(" "),
        money(line.costUnit), money(line.costTotal), money(line.unitPrice), money(line.amount),
        salesDetail.renderFactor?.(line) ?? line.discountFactor ?? 1];
      return { ...products[index], sections: [{ rows: [{ id: line.id, cells }] }] };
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
    <Tabs defaultValue="quote">
      <TabsList aria-label="底部明细页签">
        <TabsTrigger value="quote">报价明细</TabsTrigger>
        <TabsTrigger value="cost">成本明细</TabsTrigger>
        {!salesDetail && <TabsTrigger value="files">{accessoryLabel}</TabsTrigger>}
      </TabsList>
      <TabsContent value="quote">
        {salesDetail?.actions}
        <DetailTable label="报价明细" columns={salesDetail ? salesColumns : quoteColumns} groups={priceGroups} empty="暂无报价明细"
          freight={freight + allocated > 0 ? formatAmount(freight + allocated) : undefined}
          total={total === undefined ? undefined : formatAmount(total)} />
      </TabsContent>
      <TabsContent value="cost">
        <DetailTable label="成本明细" columns={costColumns}
          groups={costEmptyMessage && !costs.length ? [] : sectionsByProduct(costs, costSections)}
          empty={costEmptyMessage ?? "暂无成本数据"} />
      </TabsContent>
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
