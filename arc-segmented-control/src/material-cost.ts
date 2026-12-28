import type { CostLibrary, CostRule, CostStep, FacePrice, PriceRecord } from "./price-library-api";

type Reference = NonNullable<CostRule["references"]>[number];
type Material = CostLibrary["materials"][number];
type Rate = Material & { density: number; price: number };
export type Dimensions = Record<string, number>;
export type CostResult = {
  total: number | null;
  reason: string;
  rows: (CostStep & { result: number })[];
  rate?: Rate;
  reference?: Reference;
  referenceIssue?: string;
  face?: FacePrice;
  sale?: string;
  sameSpec: boolean;
  faceIssue?: string;
};

const empty = (reason: string): CostResult => ({ reason, total: null, rows: [], sameSpec: false });
const positive = (n: number) => Number.isFinite(n) && n > 0;
function priced(rate: Material): rate is Rate {
  return !rate.rateIssue && rate.density != null && positive(rate.density) &&
    rate.price != null && positive(rate.price);
}
export const validDimension = (n: number) => positive(n) && n <= 100000 && Number(n.toFixed(3)) === n;
export const readDimension = (value?: string) => value && /^(?:\d+|\d*\.\d{1,3})$/.test(value.trim()) ?
  Number(value) : NaN;
export const validSale = (s?: string | null): s is string =>
  typeof s === "string" && /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?$/.test(s) && positive(Number(s));

export function needsMaterial(rule: CostRule) {
  return rule.steps.some(s => s.tokens.includes("材质密度"));
}

export function complete(rule: CostRule, dims: Dimensions) {
  return !!dims && Object.keys(dims).length === rule.dimensions.length &&
    rule.dimensions.every(k => Object.hasOwn(dims, k) && validDimension(dims[k]));
}

export function sameDims(rule: CostRule, a: Dimensions, b: Dimensions) {
  return complete(rule, a) && complete(rule, b) && rule.dimensions.every(k => a[k] === b[k]);
}

// Only the imported postfix tokens are data for the evaluator. Never run the workbook expression.
export function computeCostStep(step: CostStep, values: ReadonlyMap<string, number>) {
  const stack: number[] = [];
  for (const token of step.tokens) {
    if (typeof token === "number") stack.push(token);
    else if (values.has(token)) stack.push(values.get(token)!);
    else {
      if (stack.length < 2) return NaN;
      const b = stack.pop()!, a = stack.pop()!;
      switch (token) {
        case "+": stack.push(a + b); break;
        case "-":
          if (step.unit !== "元" && a < b) return NaN;
          stack.push(a - b);
          break;
        case "*": stack.push(a * b); break;
        case "/": stack.push(a / b); break;
        default: return NaN;
      }
    }
    if (!Number.isFinite(stack[stack.length - 1])) return NaN;
  }
  const n = stack[0];
  if (stack.length !== 1 || n < 0) return NaN;
  // Preserve the original sales trial's component rounding. Never round weight or area.
  return step.unit === "元" ? Math.round((Math.round(n * 1e8) / 1e8 + 1e-9) * 100) / 100 : n;
}

export function selectedRule(library?: CostLibrary, id?: number) {
  const rules = library?.rules.filter(r => r.id === id);
  return rules?.length === 1 ? rules[0] : undefined;
}

export function faceReferences(item: PriceRecord, library?: CostLibrary) {
  if (item.priceHidden || !item.costRule || item.facePriceIssue) return [];
  const rule = selectedRule(library, item.costRule.rule);
  return rule && rule.unit === item.unit ? rule.references ?? [] : [];
}

export function currentFaces(item: PriceRecord | undefined, rule: CostRule) {
  if (!item?.costRuleVersion || item.priceHidden || item.facePriceIssue ||
      item.costRule?.rule !== rule.id || !rule.unit || rule.unit !== item.unit) return [];
  return (item.facePrices ?? []).filter(f => f.rule === rule.id && f.ruleVersion === item.costRuleVersion &&
    f.unit === item.unit && f.material === (needsMaterial(rule) ? item.costRule?.material : "") && complete(rule, f.dims));
}

// Input dimensions are deliberately explicit. Sample defaults are allowed only in a free trial.
export function evaluateCost(library: CostLibrary, rule: CostRule, dims: Dimensions, material: string): CostResult {
  if (!complete(rule, dims)) return empty("请补全有效尺寸");
  const metal = needsMaterial(rule);
  const rates = library.materials.filter(r => r.code === material);
  const rate = metal && rates.length === 1 ? rates[0] : undefined;
  if (metal && (!material || !rate)) return empty(material ? "材质未唯一匹配" : "请选择材质");
  if (rate && !priced(rate)) return empty("板料待补 · " + (rate.rateIssue || "请核对材质单价和密度"));
  if (rate && (!Number.isFinite(rate.spray) || rate.spray < 0))
    return empty("材质费率待核");
  const values = new Map<string, number>(Object.entries(dims));
  if (rate) {
    values.set("材质密度", rate.density);
    values.set("材质单价", rate.price);
    values.set("喷塑单价", rate.spray);
  } else {
    // Some non-metal rules specify zero area or weight explicitly. No material rate is implied.
    const zero = (key: string) => rule.steps.some(s => s.label === key && s.tokens.length === 1 && s.tokens[0] === 0);
    if (zero("喷塑面积")) values.set("喷塑单价", 0);
    if (zero("材料重量")) values.set("材质单价", 0);
  }
  let cents = 0;
  const rows = rule.steps.map(step => {
    const result = values.has(step.label) ? NaN : computeCostStep(step, values);
    values.set(step.label, result);
    if (step.unit === "元") cents += Math.round(result * 100);
    return { ...step, result };
  });
  if (!Number.isSafeInteger(cents) || !rows.some(s => s.unit === "元") ||
      rows.some(s => !Number.isFinite(s.result) || (s.unit !== "元" && s.expression !== "0" && s.result === 0))) {
    return { ...empty("请核对尺寸和公式"), rate };
  }
  const result: CostResult = { total: cents / 100, rows, rate, reason: "", sameSpec: false };
  if (!rule.references?.length) return result;
  if (metal && (!library.referenceMaterial || library.referenceMaterial !== material)) {
    result.referenceIssue = "当前材质无对应参考面价";
    return result;
  }
  const matches = rule.references.filter(r => sameDims(rule, dims, r.dims));
  const ref = matches[0];
  if (matches.length === 1 && validSale(ref.sale) && ref.unit && (!rule.unit || rule.unit === ref.unit))
    result.reference = ref;
  else if (matches.length) result.referenceIssue = "参考面价有重复或单位、金额待核";
  return result;
}

export function boundCost(item: PriceRecord, library?: CostLibrary, dims?: Dimensions, material?: string): CostResult {
  if (item.priceHidden) return empty("单价不可见");
  if (!item.id) return empty("档案标识待核");
  const binding = item.costRule;
  if (!binding) {
    const sameSpec = !dims && !material && !item.facePriceIssue;
    return { ...empty(item.facePriceIssue || "公式待匹配"), sameSpec,
      sale: sameSpec && validSale(item.salesPrice) ? item.salesPrice : undefined };
  }
  if (item.facePriceIssue) return empty(item.facePriceIssue);
  const rule = selectedRule(library, binding.rule);
  if (!rule || !library) return empty("公式未唯一匹配");
  if (!rule.unit || rule.unit !== item.unit) return empty("公式与档案单位待核");
  const original = binding.cabinet ?? {};
  const metal = needsMaterial(rule);
  if (metal && !binding.material) return empty("档案材质待核");
  const source = metal ? binding.material! : "";
  const choice = material ?? source;
  const size = dims ?? original;
  const result = evaluateCost(library, rule, size, choice);
  if (result.reason || choice !== source) return result;
  result.sameSpec = sameDims(rule, original, size);
  const matches = currentFaces(item, rule).filter(f => sameDims(rule, f.dims, size));
  if (matches.length === 1 && validSale(matches[0].sale)) {
    result.face = matches[0];
    result.sale = matches[0].sale;
  } else if (matches.length) {
    result.faceIssue = "规格面价有重复或金额待核";
  } else if (result.sameSpec && validSale(item.salesPrice)) {
    result.sale = item.salesPrice;
  }
  return result;
}

// One row per exact set of dimensions. In particular, duplicate references never win by row order.
function specifications(rule: CostRule, material: string, item?: PriceRecord) {
  const sizes = new Map<string, Dimensions>();
  const add = (dims: Dimensions) => {
    if (complete(rule, dims)) sizes.set(rule.dimensions.map(k => dims[k]).join("/"), dims);
  };
  if (item?.priceHidden) return { sizes, matching: false };
  const matching = !item || (item.costRule?.rule === rule.id && !item.facePriceIssue &&
    rule.unit === item.unit && (!needsMaterial(rule) || material === item.costRule.material));
  if (item && matching) {
    if (validSale(item.salesPrice)) add(item.costRule?.cabinet ?? {});
    for (const face of currentFaces(item, rule)) add(face.dims);
  }
  for (const ref of rule.references ?? []) add(ref.dims);
  return { sizes, matching };
}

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

// Only archived prices and valid, maintained overrides belong to the family list.
export function modelPriceRows(items: PriceRecord[], library?: CostLibrary) {
  return items.filter(p => !p.priceHidden).flatMap(p => {
    const rule = selectedRule(library, p.costRule?.rule);
    const material = p.costRule?.material || p.material || "";
    const original = p.costRule?.cabinet ?? {};
    const archive = { p, spec: specificationLabel(p) || p.name, material, sale: p.salesPrice, issue: p.facePriceIssue };
    if (!rule) return [archive];
    const sizes = new Map<string, FacePrice[]>();
    for (const face of currentFaces(p, rule)) {
      const key = rule.dimensions.map(k => face.dims[k]).join("/");
      sizes.set(key, [...(sizes.get(key) ?? []), face]);
    }
    const rows = [archive];
    for (const matches of sizes.values()) {
      const [face] = matches;
      const sale = matches.length === 1 && validSale(face.sale) ? face.sale : undefined;
      const issue = sale ? undefined : "规格面价有重复或金额待核";
      if (sameDims(rule, face.dims, original)) Object.assign(archive, { sale, issue });
      else rows.push({ p, material, sale, issue,
        spec: rule.dimensions.map(k => k + " " + face.dims[k]).join(" × ") + " mm" });
    }
    return rows;
  });
}

export function specificationCount(item: PriceRecord, library?: CostLibrary) {
  const rule = selectedRule(library, item.costRule?.rule);
  return rule ? specifications(rule, item.costRule?.material ?? "", item).sizes.size : 0;
}

export function specificationRows(library: CostLibrary, rule: CostRule, material: string, item?: PriceRecord) {
  const { sizes, matching } = specifications(rule, material, item);
  return Array.from(sizes.values(), dims => {
    const cost = item && matching ? boundCost(item, library, dims, material) : evaluateCost(library, rule, dims, material);
    const references = rule.references?.filter(ref => sameDims(rule, dims, ref.dims)) ?? [];
    return { dims, cost, model: references.length === 1 ? references[0].model : "" };
  });
}
