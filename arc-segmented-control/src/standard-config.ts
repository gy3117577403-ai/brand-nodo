import type { MaterialCatalog, PriceRecord } from "./price-library-api";

export type Pricing = "fixed" | "metre" | "spec";
export type Condition = { field: string; op: string; value: string | number; max?: number };
export type Quantity = { type: "fixed" | "door" | "follow" | "length"; value: number; axis?: string; source?: string; offset?: number };
export type StandardRule = {
  tree?: string;
  target: string; mode: "standard" | "conditional" | "optional"; groups: Condition[][];
  variant: string; group: string; exclusive: boolean; qty: Quantity;
};
export type Standard = { revision: number; rules: StandardRule[]; trees?: Record<string,string> };
export const modes = { standard: "标配", conditional: "条件标配", optional: "选配" };
export const rateModes = { fixed: "固定单价", metre: "按长度", spec: "按规格" };
export const dimensions: Record<string,string> = {
  width: "柜宽", height: "柜高", depth: "柜深", baseHeight: "底座高度", thickness: "板厚", doors: "门扇数",
};
export const captions: Record<string,string> = { ...dimensions,
  door: "门型", hinge: "铰链位置", base: "配底座", material: "柜体材质", has: "已选物料" };
export const options: Record<string,Record<string,string>> = {
  material: { steel: "普钢", stainless: "不锈钢", galvanized: "镀锌板" },
  base: { yes: "有", no: "无" }, door: { single: "单开门", double: "双开门" },
  hinge: { left: "左侧", right: "右侧", both: "两侧" },
};
export const operators: Record<string,string> = { "<=": "≤", "<": "＜", "=": "＝", ">=": "≥", ">": "＞", range: "区间" };
export const axes: Record<string,string> = { width: "柜宽", height: "柜高", depth: "柜深", perimeter: "正面周长" };
export const pricing = (item: PriceRecord): Pricing => item.measure === "metre" ? "metre" : item.pricing || "fixed";
export const methods = { fixed: "固定用量", door: "每扇门", follow: "跟随物料", length: "按尺寸算长度" };
export const titleOf = (p: PriceRecord) => [p.name, p.specification || p.code].filter(Boolean).join(" · ");
export const errorText = (e: unknown) => e instanceof Error ? e.message : "暂时无法完成，请重试。";
export function rulesIn(item: PriceRecord, info: MaterialCatalog, scope: string) {
  const rules = (item.standard?.rules ?? []).filter(r => {
    const entry = info.cabinetIndex[r.target];
    return entry?.active && (item.targets ?? []).some(t => t === "*" || t === r.target || t === entry.parent);
  });
  const target = info.cabinetIndex[scope];
  if (!target) return rules;
  if (!target.parent) return rules.filter(r => r.target === scope || info.cabinetIndex[r.target]?.parent === scope);
  const exact = rules.filter(r => r.target === scope);
  return exact.length ? exact : rules.filter(r => r.target === target.parent);
}

export function configuration(item: PriceRecord, info: MaterialCatalog, scope: string) {
  const rules = rulesIn(item, info, scope);
  if (item.selectable === false) return ["仅参考"];
  if (!rules.length) return item.standard?.trees ? ["待设置"] : ["选配", "待设置"];
  return [...new Set(rules.map(r => modes[r.mode]))];
}
export function describeRule(rule: StandardRule, items: Pick<PriceRecord, "id" | "name">[]) {
  if(rule.tree) return rule.tree;
  const part = (id?: string | number) => items.find(i => i.id === id)?.name || "关联物料";
  const q = rule.qty;
  const when = rule.groups.map(group => group.map(c => {
    if (c.field === "has") return "已选" + part(c.value);
    if (options[c.field]) return captions[c.field] + " " + options[c.field][c.value];
    return captions[c.field] + (c.op === "range" ? c.value + "–" + c.max : operators[c.op] + c.value)
      + (c.field === "doors" ? " 扇" : " mm");
  }).join(" 且 ")).join(" 或 ");
  const count = q.type === "length" ? axes[q.axis!] + (q.offset ? (q.offset > 0 ? "+" : "") + q.offset + " mm" : "")
    : q.type === "follow" ? "随" + part(q.source) : q.type === "door" ? "每扇门" : "每台";
  return [options.material[rule.variant], when, count + " × " + q.value].filter(Boolean).join(" · ");
}

export function splitColumn(text: string) {
  if (text.includes("\t")) throw new Error("请只粘贴一列单价。");
  return text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map(v => v.trim());
}
// Compute in ten-thousandths to round percentage changes exactly, including half cents.
export function adjustedPrice(original: string, percent: string) {
  const scale = (s: string) => {
    const [whole, fraction = ""] = s.split(".");
    return BigInt(whole + fraction.padEnd(4, "0"));
  };
  const delta = scale(percent.trim().replace(/^[+-]/, "")) * (percent.trim().startsWith("-") ? -1n : 1n);
  const rounded = (scale(original) * (1000000n + delta) + 500000n) / 1000000n;
  const digits = rounded.toString().padStart(5, "0");
  return digits.slice(0, -4) + "." + digits.slice(-4);
}
export const validPrice = (v: string) => /^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$/.test(v.trim()) && Number(v) > 0;
