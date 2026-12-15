import type { CabinetTarget, MaterialCatalog, PriceRecord } from "./price-library-api";

/** Keep catalog browsing separate from the server's quote and engineering eligibility checks. */
export function cabinetName(item: CabinetTarget) {
  return (!item.parent && item.code === item.displayCode) || item.name.includes(item.displayCode)
    ? item.name : item.displayCode + " " + item.name;
}

export function inZone(item: PriceRecord, info: MaterialCatalog, scope: string) {
  const tags = item.targets ?? [];
  switch (scope) {
    case "": return true;
    case "readonly": return item.selectable === false;
    case "pending": return !tags.length;
    case "noPurpose": return !item.purpose;
    case "*": return tags.includes("*");
    case "single":
    case "multiple": {
      if (!tags.length || tags.includes("*")) return false;
      const count = tags.reduce((n, tag) => n + (info.families.find(f => f.code === tag)?.models.length || 1), 0);
      return scope === "single" ? count === 1 : count > 1;
    }
  }
  const cabinet = info.cabinetIndex[scope];
  if (!cabinet?.active) return false;
  return tags.includes("*") || tags.includes(scope) || (cabinet.parent
    ? tags.includes(cabinet.parent)
    : tags.some(tag => info.cabinetIndex[tag]?.parent === scope && info.cabinetIndex[tag].active));
}

export const progressOptions = ["待建模", "待定价", "待配置", "待核对", "已完成"] as const;
export type Progress = typeof progressOptions[number];

// A revision of zero is a trial preset. It must never count as a saved installation rule.
function configured(item: PriceRecord, info: MaterialCatalog, scope: string) {
  const fit = item.fitting;
  if (!fit?.revision) return false;
  const cabinet = info.cabinetIndex[scope];
  const models = cabinet?.parent ? [cabinet] : info.families
    .filter(f => !cabinet || f.code === scope)
    .flatMap(f => f.models)
    .filter(m => inZone(item, info, m.code));
  if (!models.length) return false;
  return models.every(({ code }) => {
    const rules = fit.rules;
    if (code === "AE-101") return ["left", "right"].every(side =>
      (rules[code + ":" + side] ?? rules[code])?.enabled);
    return rules[code]?.enabled;
  });
}

export function progress(item: PriceRecord, info: MaterialCatalog, scope: string): Progress[] {
  const result: Progress[] = [];
  const restricted = item.modelStatus === "restricted";
  // A name match is insufficient to link an engineering reference to a priced part.
  if (!item.meshUrl && item.modelStatus === "unmatched") result.push("待核对");
  if (!item.meshUrl && !restricted) result.push("待建模");
  if (!item.priceHidden && item.selectable !== false && item.price === null) result.push("待定价");
  if (item.meshUrl && item.selectable !== false && !configured(item, info, scope)) result.push("待配置");
  if (!result.includes("待核对") && (!item.targets?.length || item.selectable === false || item.modelStatus === "pending" ||
      item.modelStatus === "retired" || item.targets.some(key => key !== "*" && !info.cabinetIndex[key]?.active)))
    result.push("待核对");
  // A hidden price is not a missing price. Do not disclose its presence through completion.
  if (!result.length && !restricted && !item.priceHidden) result.push("已完成");
  return result;
}
