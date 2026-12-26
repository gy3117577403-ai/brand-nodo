import type { MountMaterial, SelectionDoc, Specs } from "./selection-api";

export const mountMaterials: { value: MountMaterial; label: string }[] = [
  { value: "cold_rolled", label: "冷轧板" },
  { value: "galvanized", label: "镀锌板" },
  { value: "stainless", label: "不锈钢板" },
];

export function isSalesAE(fields: Specs) {
  return fields.kind === "cabinet" && (!fields.series || fields.series === "AE") &&
    (fields.model === "AE_SINGLE" || fields.model === "AE_DOUBLE" || (!fields.model && fields.series === "AE"));
}

export function mountLabel(value: Specs["mountMaterial"]) {
  return mountMaterials.find(option => option.value === value)?.label ?? "";
}

export function mountFromGrade(material: string): Specs["mountMaterial"] {
  switch ((material ?? "").trim().toUpperCase()) {
    case "冷轧板": case "SPCC": case "SECC": return "cold_rolled";
    case "镀锌板": case "SGCC": return "galvanized";
    case "不锈钢板": case "SUS304": case "SUS316": return "stainless";
    case "": return "";
    default: return undefined;
  }
}

// Adapt the former single material field for display only. Leave stored drafts,
// confirmed enclosures, engineering stock and all quoted versions untouched.
export function draftMountFields(doc: SelectionDoc, edits: Record<string, { fields: Specs; unitPrice?: string }>) {
  const mapped = new Map<string, Specs>();
  if (doc.hasOfficialVersion || doc.review || doc.draftQuoteGenerated) return mapped;
  for (const item of doc.lines) {
    const edit = edits[item.key];
    const fields = edit?.fields ?? item.fields;
    if ((item.status !== "draft" && item.status !== "missing") || item.receipt || item.engineering || item.unitPriceCents != null ||
      edit?.unitPrice != null || doc.draftQuoteOutput?.edits[item.key]?.unitPriceCents != null ||
      !isSalesAE(fields) || [fields, item.fields].some(source => source.mountMaterial !== undefined ||
        source.materialBom || source.salesAssembly || Object.keys(source.sheetStock ?? {}).length)) continue;
    const mountMaterial = mountFromGrade(fields.material);
    if (mountMaterial !== undefined) mapped.set(item.key, { ...fields, material: "", mountMaterial });
  }
  return mapped;
}
