import type { CabinetMaterial, SelectionDoc, SelectionLine, Specs } from "./selection-api";

export const cabinetMaterials: { value: CabinetMaterial; label: string }[] = [
  { value: "cold_rolled", label: "冷轧板" },
  { value: "galvanized", label: "镀锌板" },
  { value: "stainless", label: "不锈钢板" },
];

// A category controls hardware. Only an explicit, listed stainless grade sets the sheet price.
export function cabinetOptions(items: { value: string }[]) {
  const available = new Set(items.map(item => item.value.trim().toUpperCase()));
  const cold = ["冷轧板", "SPCC", "SECC"].some(code => available.has(code));
  return [
    ...(cold ? [{ value: "cold_rolled", label: "冷轧板" }] : []),
    ...["SUS304", "SUS316"].filter(code => available.has(code)).map(value => ({ value, label: "不锈钢板 · " + value })),
  ];
}

export function cabinetValue(fields: Specs) {
  const category = cabinetCategory(fields);
  const grade = fields.material?.trim().toUpperCase();
  return category === "stainless" && (grade === "SUS304" || grade === "SUS316") ? grade : category ?? "";
}

export function isSalesAE(fields: Specs) {
  return fields.kind === "cabinet" && (!fields.series || fields.series === "AE") &&
    (fields.model === "AE_SINGLE" || fields.model === "AE_DOUBLE" || (!fields.model && fields.series === "AE"));
}

export function cabinetLabel(value: Specs["cabinetMaterial"]) {
  return cabinetMaterials.find(option => option.value === value)?.label ?? "";
}

export function cabinetCategory(fields: Specs): Specs["cabinetMaterial"] {
  if (fields.cabinetMaterial !== undefined) return fields.cabinetMaterial;
  const body = fields.sheetStock?.body as { category?: string } | undefined;
  const explicit = cabinetMaterials.find(item => item.value === body?.category);
  if (explicit) return explicit.value;
  switch (fields.material?.trim().toUpperCase()) {
    case "冷轧板": case "SPCC": case "SECC": return "cold_rolled";
    case "镀锌板": case "SGCC": return "galvanized";
    case "不锈钢板": case "SUS304": case "SUS316": case "SUS304/SUS316": return "stainless";
    case "": return "";
    default: return undefined;
  }
}

// A .10 plate selection alone is not an engineering exception.
export function mountingPlate(line: SelectionLine): CabinetMaterial {
  const f = line.fields;
  const plate = f.sheetStock?.mount as Record<string, unknown> | undefined;
  if (f.cabinetMaterial !== undefined || f.mountMaterial === undefined || f.materialBom || line.engineering || line.receipt ||
    ["id", "grade", "condition", "finish", "note"].some(key => plate?.[key])) {
    return cabinetMaterials.find(option => option.value === plate?.category)?.value ?? "galvanized";
  }
  return "galvanized";
}

// Display unconfirmed, plate-only drafts with no cabinet choice. Never infer a
// billable enclosure from the old .08 field, or mutate persisted and priced data.
export function draftCabinetFields(doc: SelectionDoc, edits: Record<string, { fields: Specs; unitPrice?: string }>) {
  const mapped = new Map<string, Specs>();
  if (doc.hasOfficialVersion || doc.review || doc.draftQuoteGenerated) return mapped;
  for (const item of doc.lines) {
    const edit = edits[item.key];
    const fields = edit?.fields ?? item.fields;
    if ((item.status !== "draft" && item.status !== "missing") || item.receipt || item.engineering || item.unitPriceCents != null ||
      edit?.unitPrice != null || doc.draftQuoteOutput?.edits[item.key]?.unitPriceCents != null ||
      !isSalesAE(fields) || [fields, item.fields].some(source => source.cabinetMaterial !== undefined ||
        source.materialBom || source.salesAssembly || source.sheetStock?.body || source.sheetStock?.door ||
        (source.mountMaterial !== undefined && source.material?.trim()))) continue;
    if (cabinetCategory(fields) !== undefined) {
      mapped.set(item.key, { ...fields, material: "", cabinetMaterial: "", mountMaterial: mountingPlate(item) });
    }
  }
  return mapped;
}
