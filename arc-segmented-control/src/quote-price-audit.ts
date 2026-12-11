export interface QuotePriceAudit {
  cabinetCents: number;
  cabinetDiscountedCents: number;
  factor: number;
  attachments: {
    id: string; name: string; specification?: string;
    amountCents: number; discountedCents: number; discountable: boolean;
  }[];
}

type ComponentPrices = Record<string, number>;
interface QuoteAuditSource {
  lines: { key?: string; name: string; unitPriceCents: number; componentPrices?: ComponentPrices }[];
  priceAudit?: Record<string, QuotePriceAudit>;
}

type AuditRow = {
  label: string; kind: "amount" | "original-unit" | "sale-unit" | "factor";
  values: (number | undefined)[];
  component?: string;
};

const attachmentKey = (id: string) => "attachment:" + id;

function discountedCents(cents: number, factor: number) {
  // Match the quote calculator's decimal half-up rounding in cents.
  const [coefficient, exponent = "0"] = String(factor).split("e");
  const [integer, fraction = ""] = coefficient.split(".");
  const denominator = 10n ** BigInt(fraction.length - Number(exponent));
  const numerator = BigInt(cents) * BigInt(integer + fraction);
  return Number((2n * numerator + denominator) / (2n * denominator));
}

export function quoteComponentPricing(audit: QuotePriceAudit, prices?: ComponentPrices) {
  const cabinetCents = prices?.cabinet ?? audit.cabinetCents;
  const cabinetTotal = cabinetCents === audit.cabinetCents ? audit.cabinetDiscountedCents : discountedCents(cabinetCents, audit.factor);
  const attachments = audit.attachments.map(part => {
    const amountCents = prices?.[attachmentKey(part.id)] ?? part.amountCents;
    return { ...part, amountCents, discountedCents: amountCents === part.amountCents ? part.discountedCents
      : part.discountable ? discountedCents(amountCents, audit.factor) : amountCents };
  });
  return {
    cabinetCents, attachments,
    originalUnitCents: attachments.reduce((amount, part) => amount + part.amountCents, cabinetCents),
    finalUnitCents: attachments.reduce((amount, part) => amount + part.discountedCents, cabinetTotal),
  };
}

export function quotePriceAuditTable({ lines, priceAudit }: QuoteAuditSource) {
  const audits = lines.map(line => priceAudit?.[line.key ?? ""]);
  const pricing = audits.map((audit, index) => audit && quoteComponentPricing(audit, lines[index].componentPrices));
  const attachmentById = new Map(pricing.flatMap(entry => entry?.attachments.map(part => [part.id, part] as const) ?? []));
  const names = new Map<string, number>();
  for (const { name } of attachmentById.values()) names.set(name, (names.get(name) ?? 0) + 1);
  const labels = [...attachmentById.values()].map(part => ({
    id: part.id,
    label: names.get(part.name) === 1 ? part.name : `${part.name} · ${part.specification || part.id}`,
  }));
  const labelCounts = new Map<string, number>();
  for (const { label } of labels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const attachments = labels.map(({ id, label }) => ({
    key: attachmentKey(id), id, label: labelCounts.get(label) === 1 ? label : `${label} · ${id}`,
  })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN", { numeric: true, sensitivity: "base" }));
  const attachmentAmounts = pricing.map(entry => {
    return new Map(entry?.attachments.map(part => [part.id, part.amountCents]));
  });
  const rows: AuditRow[] = [
    { label: "原价单价", kind: "original-unit", values: pricing.map(entry => entry?.originalUnitCents) },
    { label: "折后单价", kind: "sale-unit", values: lines.map(line => line.unitPriceCents) },
    { label: "柜体", kind: "amount", component: "cabinet", values: pricing.map(entry => entry?.cabinetCents) },
    ...attachments.map(({ label, key, id }) => ({
      label, kind: "amount" as const, component: key, values: attachmentAmounts.map(amounts => amounts.get(id)),
    })),
    { label: "运费", kind: "amount", values: [] },
    { label: "折扣", kind: "factor", values: audits.map(audit => audit?.factor) },
  ];
  return {
    headings: lines.map((line, index) => `${String(index + 1).padStart(2, "0")} · ${line.name}`),
    attachmentNames: attachments.map(part => part.label), rows, incomplete: audits.some(audit => !audit),
  };
}
