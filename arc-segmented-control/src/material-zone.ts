import type { CabinetTarget, MaterialCatalog, ModelKind, PriceRecord } from "./price-library-api";

// Stable AE keys still drive assignments, door hands, rule versions and historical documents.
export const isAeDoor = (code: string) => code === "AE-101" || code === "AE-202";
export const cabinetShortName = (item: CabinetTarget) => isAeDoor(item.code) ? item.name : item.displayCode;

/** Keep catalog browsing separate from the server's quote and engineering eligibility checks. */
export function cabinetName(item: CabinetTarget) {
  return isAeDoor(item.code) || (!item.parent && item.code === item.displayCode) || item.name.includes(item.displayCode)
    ? item.name : item.displayCode + " " + item.name;
}

export function removalTarget(item: CabinetTarget) {
  if (item.code === "AE") return "AE 箱";
  if (item.code === "AE-101") return "AE 箱单门";
  if (item.code === "AE-202") return "AE 箱双开门";
  return cabinetName(item);
}

// Only the service resolves model and legacy catalogue aliases. A missing
// identity (for example an old quote snapshot) never merges unrelated items.
export const cabinetGroup = (item: Pick<PriceRecord, "id" | "cabinetGroup">) => item.cabinetGroup || item.id;
export function distinctGroups(items: PriceRecord[]) {
  const groups = new Map<string, PriceRecord>();
  for (const p of items) if (!groups.has(cabinetGroup(p))) groups.set(cabinetGroup(p), p);
  return Array.from(groups.values());
}

// Browsing a legacy group must show the same cabinets on every specification.
// Do not project this union into sales eligibility, matching or price records.
export function cabinetView(items: PriceRecord[], info: MaterialCatalog) {
  const targets = new Map<string, Set<string>>();
  for (const item of items) {
    const key = cabinetGroup(item);
    let group = targets.get(key);
    if (!group) targets.set(key, group = new Set());
    for (const code of item.targets ?? []) group.add(code);
  }
  const view = new Map<string, string[]>();
  for (const [key, group] of targets) {
    view.set(key, group.has("*") ? ["*"] : [...group].filter(code => {
      const parent = info.cabinetIndex[code]?.parent;
      return !parent || !group.has(parent);
    }).sort());
  }
  return (item: PriceRecord) => {
    const tags = view.get(cabinetGroup(item));
    return !tags || (tags.length === (item.targets?.length ?? 0) &&
      tags.every((tag, index) => tag === item.targets?.[index])) ? item : {...item, targets: tags};
  };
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
  return matchesCabinet(tags, info.cabinetIndex, scope);
}

type CabinetIndex = Record<string, Pick<CabinetTarget, "active" | "parent">>;
function matchesCabinet(tags: string[], index: CabinetIndex, scope: string) {
  const cabinet = index[scope];
  if (!cabinet?.active) return false;
  return tags.includes("*") || tags.includes(scope) || (cabinet.parent
    ? tags.includes(cabinet.parent)
    : tags.some(tag => index[tag]?.parent === scope && index[tag].active));
}

// Count each product once per visible scope, regardless of how many doors it fits.
// Build from the directory's own revision so refresh does not depend on an older price tab.
export function directoryTotals(
  entries: { key: string; name: string; kind: "family" | "model" | "category"; parent: string; status: string }[],
  items: { cabinetGroup?: string; kind: ModelKind; targets: string[]; category: string }[],
): Record<string, Record<ModelKind, number>> {
  const active = new Set(entries.filter(e => e.status === "active").map(e => e.key));
  const index: CabinetIndex = Object.fromEntries(entries.filter(e => e.kind !== "category").map(e =>
    [e.key, { parent: e.parent, active: active.has(e.key) && (!e.parent || active.has(e.parent)) }]));
  return Object.fromEntries(entries.map(e => {
    const count = { accessory: 0, auxiliary: 0 };
    const seen = new Set<string>();
    for (const item of items) {
      const matches = e.kind === "category" ? item.category === e.name
        : matchesCabinet(item.targets, index, e.key);
      if (!matches) continue;
      if (item.cabinetGroup) {
        if (seen.has(item.cabinetGroup)) continue;
        seen.add(item.cabinetGroup);
      }
      count[item.kind]++;
    }
    return [e.key, count];
  }));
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
