import type { QuoteDetailLine, QuoteCostLine } from "./quote-detail-tabs";
import type { QuotePriceAudit } from "./quote-price-audit";

export const projectCategories = ["材料成本", "辅材成本", "人工成本", "喷涂费用", "附件成本", "制造成本", "管理费用", "税费", "成本运费"] as const;

// Older cost snapshots used these keys before the sales and cost freight labels were separated.
export function legacyCostKey(label: string) {
  return label === "附件成本" ? "自制件成本" : label === "成本运费" ? "运费" : label;
}
export type Category = typeof projectCategories[number];

// The net selling price already includes the discount and accessories, but no project freight.
// Round each charge to a cent per unit before multiplying by the ordered quantity.
const chargeRates = { 制造成本: 4, 管理费用: 5 } as const;
type Charge = keyof typeof chargeRates;
function unitCharge(priceCents: number | undefined, category: Charge) {
  if (priceCents == null || !Number.isSafeInteger(priceCents) || priceCents < 0) return undefined;
  return Math.round(priceCents * chargeRates[category] / 100);
}
function chargeFormula(category: Charge, priceCents: number) {
  return "单台／单套报价 " + (priceCents / 100).toFixed(2) + " × " + chargeRates[category] + "%";
}

type PricedLine = { lineId?: string; key?: string; quantity: number; unitPriceCents: number };
export function quoteCostRows(summary?: Record<string, number>, costs?: QuoteCostLine[], lines?: PricedLine[]) {
  return projectCategories.map(label => {
    if (lines?.length && (label === "制造成本" || label === "管理费用")) {
      const details = lines.map((line, index): QuoteCostLine => {
        const fee = unitCharge(line.unitPriceCents, label);
        const valid = fee !== undefined && Number.isSafeInteger(line.quantity) && line.quantity > 0;
        return { id: index + ":" + label, lineId: line.lineId ?? line.key, category: label, name: label,
          formula: valid ? chargeFormula(label, line.unitPriceCents) + " × " + line.quantity : undefined,
          amount: valid ? fee * line.quantity / 100 : undefined };
      });
      const total = sum(details.map(item => cents(item.amount)));
      return { label, amount: total === undefined ? undefined : total / 100, details };
    }
    const key = legacyCostKey(label);
    const amount = summary?.[label] ?? summary?.[key];
    return {
      label,
      amount: Number.isFinite(amount) ? amount : undefined,
      details: costs?.filter(item => item.category === label || item.category === key),
    };
  });
}

const categoryNames = new Map<string, Category>(projectCategories.map(label => [legacyCostKey(label), label]));
const categoryOrder = new Map<string, number>(projectCategories.map((name, index) => [name, index]));
function categoryIndex(item: QuoteCostLine) {
  return categoryOrder.get(item.category) ?? projectCategories.length;
}

export type ProjectAudit = Pick<QuotePriceAudit, "standalone"> & {
  factor?: number;
  costCents?: number | null;
  attachments: { id: string; name: string; specification?: string; costCents?: number | null;
    trial?: { unitPrice: number; formula: string; usage: number } }[];
};
// Per unit in yuan. Even a part awaiting a price belongs to the materials ledger.
export type MaterialEstimate = {
  standalone?: boolean;
  weightKg?: number;
  partialWeight?: boolean;
  partCosts?: Record<string, number>;
  subtotal: number | null; complete: boolean; trial: boolean; partIds: string[]; partsOnly?: boolean;
  supplies?: { subtotal: number | null; complete: boolean; trial: boolean };
  labor?: { subtotal: number; trial: boolean; complete: boolean };
  coating?: { subtotal: number | null; complete: boolean; trial: boolean };
  purchases?: { subtotal: number | null; complete: boolean; trial: boolean; rows: { amount: number | null }[] };
  lookup?: "checking" | "failed";
};

// New projections supply this key even while checking a match. Older snapshots
// only know their audit lines and must keep their recorded amounts.
function hasPurchaseLedger(material?: MaterialEstimate) {
  return Boolean(material && ("purchases" in material || material.lookup));
}
function purchaseOnly(material?: MaterialEstimate) {
  return Boolean(material?.standalone && material.purchases?.rows.length);
}

// Confirmed empty ledgers do not make another product's amount partial.
// Unverified lines and selected items without prices still count as missing.
function appliesToLine(material: MaterialEstimate | undefined, category: Category) {
  if (category === "附件成本") return material?.purchases?.rows.length !== 0;
  if (!material?.standalone) return true;
  if (category === "材料成本") return !purchaseOnly(material);
  return category !== "辅材成本" && category !== "人工成本" && category !== "喷涂费用";
}

export function liveCost(material: MaterialEstimate | undefined, category: Category) {
  if (!appliesToLine(material, category)) return undefined;
  switch (category) {
    case "材料成本": return material;
    case "辅材成本": return material?.supplies;
    case "人工成本": return material?.labor;
    case "喷涂费用": return material?.coating;
    case "附件成本": return material?.purchases;
    default: return undefined;
  }
}

const cents = (value?: number) => Number.isFinite(value) ? Math.round(value! * 100) : undefined;
const recorded = (value?: number | null) => value != null && Number.isSafeInteger(value) ? value : undefined;
function sum(items: (number | undefined)[]) {
  if (!items.length || items.some(value => value === undefined)) return undefined;
  return items.reduce<number>((total, value) => total + value!, 0);
}
// Material rows already include the quantity within one set and any applicable loss.
export function quoteWeight(lines: QuoteDetailLine[], materials?: Record<string, MaterialEstimate>) {
  let kg = 0, known = false, partial = false;
  for (const line of lines) {
    const item = materials?.[line.id];
    if (purchaseOnly(item)) continue;
    const count = Number(line.quantity);
    if (item?.weightKg == null || !Number.isFinite(item.weightKg) || item.weightKg < 0 || !Number.isFinite(count) || !(count > 0)) {
      partial = true;
      continue;
    }
    known = true;
    partial ||= !!item.partialWeight;
    kg += item.weightKg * count;
  }
  return known ? (partial ? "已知 " : "") + Number(kg.toFixed(3)) + " kg" : "待核算";
}

export function margin(revenue?: number, cost?: number) {
  if (!revenue || revenue < 0 || cost === undefined) return "—";
  return ((revenue - cost) / revenue * 100).toFixed(2) + "%";
}

// Keep sales freight and cost freight in different ledgers. The audit already includes
// the number of accessories per cabinet. Only the ordered quantity remains to apply.
export function projectCost(lines: QuoteDetailLine[], costs: QuoteCostLine[],
  audit: Record<string, ProjectAudit>, freight: Record<string, number>, total?: number,
  materials?: Record<string, MaterialEstimate>) {
  const groups = new Map(lines.map(line => [line.id, [] as QuoteCostLine[]]));
  const unassigned: QuoteCostLine[] = [];
  for (const item of costs) {
    const id = item.lineId ?? item.id.split(":", 1)[0];
    const category = categoryNames.get(item.category);
    (groups.get(id) ?? unassigned).push(category && category !== item.category ? { ...item, category } : item);
  }
  for (const items of groups.values()) items.sort((a, b) => categoryIndex(a) - categoryIndex(b));
  const quantities = new Map<string, number>();
  const rows = lines.map(line => {
    const count = Number(line.quantity);
    const qty = Number.isSafeInteger(count) && count > 0 ? count : undefined;
    if (qty) quantities.set(line.unit || "", (quantities.get(line.unit || "") ?? 0) + qty);
    const times = (amount?: number) => qty && amount !== undefined ? amount * qty : undefined;
    const items = groups.get(line.id)!;
    const snapshot = audit[line.id];
    const stored = cents(line.costTotal);
    const savedUnit = cents(line.costUnit);
    const material = !items.length && stored === undefined && savedUnit === undefined ? materials?.[line.id] : undefined;
    const livePurchases = hasPurchaseLedger(material);
    const attachments = livePurchases ? [] : snapshot?.attachments ?? [];
    const parts = material ? attachments.filter(part => !material.partIds.includes(part.id)) : attachments;
    const amounts = new Map<Category, number | undefined>();
    for (const category of projectCategories) {
      const details = items.filter(item => item.category === category);
      amounts.set(category, sum(details.map(row => cents(row.amount))));
    }
    const price = cents(line.unitPrice);
    const charges: QuoteCostLine[] = [];
    for (const category of Object.keys(chargeRates) as Charge[]) {
      const fee = unitCharge(price, category);
      if (fee === undefined) continue;
      amounts.set(category, fee);
      charges.push({ id: line.id + ":" + category, lineId: line.id, category, name: category,
        formula: chargeFormula(category, price!), amount: fee / 100 });
    }
    const breakdown = sum([...amounts.values()]);
    // Live categories are partial ledgers. They cannot supply a complete unit cost.
    if (material) {
      for (const category of projectCategories) {
        const estimate = liveCost(material, category);
        if (category === "附件成本" && !material.purchases?.rows.some(row => Number.isFinite(row.amount))) continue;
        if (estimate) amounts.set(category, cents(estimate.subtotal ?? undefined));
      }
    }
    // A standalone self-made part may have an older, all-in cost in the audit.
    const standaloneCost = snapshot?.standalone && !material ? recorded(snapshot.costCents) : undefined;
    if (!items.length && snapshot && !livePurchases) {
      amounts.set("附件成本", snapshot.standalone ? standaloneCost : sum(parts.map(part => recorded(part.costCents))));
    }
    const recordedParts = parts.map(part => recorded(part.costCents)).filter(value => value !== undefined);
    const knownParts = !items.length && recordedParts.length < parts.length ? sum(recordedParts) : undefined;
    const unit = savedUnit ?? (stored !== undefined && qty ? Math.round(stored / qty) : breakdown ?? standaloneCost);
    const conflict = stored !== undefined && savedUnit !== undefined && times(unit) !== stored;
    const cost = conflict || !qty ? undefined : stored ?? times(unit);
    const fees = sum([amounts.get("管理费用"), amounts.get("税费")]);
    const grossCost = cost !== undefined && fees !== undefined && qty ? cost - fees * qty : undefined;
    const shipping = freight[line.id] ?? 0;
    const base = cents(line.amount);
    const revenue = base === undefined ? undefined : base + shipping;
    // Calculated charges must not hide material estimates or duplicate the recorded fee rows.
    const details = charges.length ? [...items.filter(item => !(item.category in chargeRates)), ...charges]
      .sort((a, b) => categoryIndex(a) - categoryIndex(b)) : items;
    return { line, qty, items, details, parts, material, amounts, unit, cost, grossCost, shipping, revenue, conflict, knownParts,
      totals: projectCategories.map(category => times(amounts.get(category))) };
  });
  const revenue = cents(total) ?? sum(rows.map(row => row.revenue));
  const cost = unassigned.length ? undefined : sum(rows.map(row => row.cost));
  const grossCost = unassigned.length ? undefined : sum(rows.map(row => row.grossCost));
  const knownAttachments = sum(rows.flatMap(row => {
    const amount = row.amounts.get("附件成本") ?? row.knownParts;
    return amount !== undefined && row.qty ? [amount * row.qty] : [];
  }));
  const totals = projectCategories.map((category, i) =>
    sum(rows.filter(row => appliesToLine(row.material, category)).map(row => row.totals[i])));
  function liveSummary(category: Category) {
    const index = projectCategories.indexOf(category);
    const estimates = rows.map(row => liveCost(row.material, category));
    const trial = estimates.some((item, i) => item?.trial && rows[i].totals[index] !== undefined);
    if (estimates.some(item => item && !item.complete)) totals[index] = undefined;
    const known = totals[index] === undefined && estimates.some(Boolean)
      ? sum(rows.map(row => row.totals[index]).filter(value => value !== undefined)) : undefined;
    return { trial, known };
  }
  const { trial: materialTrial, known: knownMaterials } = liveSummary("材料成本");
  const { trial: supplyTrial, known: knownSupplies } = liveSummary("辅材成本");
  const { trial: laborTrial, known: knownLabor } = liveSummary("人工成本");
  const { trial: coatingTrial, known: knownCoating } = liveSummary("喷涂费用");
  const { trial: purchaseTrial, known: knownPurchases } = liveSummary("附件成本");
  return { rows, unassigned, revenue, cost, grossCost, quantities, knownAttachments, knownMaterials, materialTrial,
    knownSupplies, supplyTrial, knownLabor, laborTrial, knownCoating, coatingTrial, knownPurchases, purchaseTrial,
    missing: rows.filter(row => row.cost === undefined).length, totals };
}

type ProductRow = ReturnType<typeof projectCost>["rows"][number];
export type RecordedCost = Pick<QuoteCostLine, "id" | "name" | "specification" | "formula" | "unitPrice" | "unit" | "note"> & {
  source: string; amountCents?: number; trial?: boolean;
};

// The selection panel and the whole-quote report use the same per-unit ledger.
// Aggregate costs and allocated freight are never used as per-unit charge bases.
export function productCostSections(row: ProductRow) {
  return projectCategories.map(category => {
    const details: RecordedCost[] = row.details.filter(item => item.category === category)
      .map(item => ({ ...item, source: "产品核算明细", amountCents: cents(item.amount) }));
    const amount = row.amounts.get(category);
    if (category === "附件成本" && !row.items.length && !hasPurchaseLedger(row.material)) {
      for (const part of row.parts) {
        const trial = part.trial;
        details.push({
          id: part.id, name: part.name, specification: part.specification, amountCents: recorded(part.costCents),
          source: trial ? "附件成本公式" : "附件核算记录", trial: Boolean(trial),
          formula: trial && trial.formula + " · " + trial.unitPrice + " 元 × " + trial.usage,
        });
      }
      if (!details.length && amount !== undefined) {
        details.push({ id: row.line.id, name: row.line.name, specification: row.line.specification,
          source: "独立附件核算记录", amountCents: amount });
      }
    }
    const known = amount === undefined ? sum(details.map(item => item.amountCents)
      .filter(value => value !== undefined)) : undefined;
    const live = liveCost(row.material, category);
    return { category, details, amountCents: amount ?? known,
      partial: known !== undefined || Boolean(live && !live.complete && amount !== undefined),
      trial: live ? live.trial && amount !== undefined : details.some(item => item.trial) };
  });
}
