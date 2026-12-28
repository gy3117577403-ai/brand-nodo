import type { PriceRecord } from "./price-library-api";

// Remove only a standalone cabinet label. Model numbers such as JP760240 are part of the spec.
const cabinetMarker = /^(?:控制[柜箱](?:附件|用)?|AE(?:-101|-202)?|JA(?:\s*\/\s*JE)?|JC|JE|JK|JM|JP(?:\s*\/\s*JS)?|JQ|JS)(?:\s+(?=超宽|[宽高深]\s*\d)|$)/i;

export function specificationCategory(p: Pick<PriceRecord, "firstCategory" | "supplySource">) {
  const category = p.firstCategory?.trim();
  return category && !p.supplySource && cabinetMarker.test(category) ? "" : category;
}

export function specificationLabel(p: Pick<PriceRecord, "specification" | "kind" | "code" | "supplySource">) {
  const spec = p.specification || "";
  if ((p.kind !== "accessory" && p.kind !== "auxiliary") || p.supplySource) return spec;
  const label = spec.split("·").map(s => s.trim().replace(cabinetMarker, "").replace(/玻璃门(?=[宽高]\s*\d)/g, ""))
    .filter(Boolean).join(" · ");
  if (label || !spec.trim()) return label;
  return /^控制[柜箱]/.test(spec.trim()) ? "标准规格" : p.code || "标准规格";
}
