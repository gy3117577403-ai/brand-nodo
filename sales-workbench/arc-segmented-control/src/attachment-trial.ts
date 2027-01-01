import type { CostStep, PriceList, QuoteParts } from "./price-library-api";
import type { ProjectAudit } from "./quote-project-cost";

// Evaluate only arithmetic tokens. Workbook text is for display, never executable.
export function compute(step: CostStep, values: Map<string, number>) {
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
  }
  const n = stack[0];
  if (stack.length !== 1 || !Number.isFinite(n) || n < 0) return NaN;
  // Monetary components round separately. Weight and area retain full precision.
  return step.unit === "元" ? Math.round((Math.round(n * 1e8) / 1e8 + 1e-9) * 100) / 100 : n;
}

type Line = { key: string; fields: { width: string; catalogParts?: QuoteParts } };

// This is a trial on an editable draft only. The cost in a saved audit always takes precedence.
export function withCableTrials(audit: Record<string, ProjectAudit> | undefined, lines: Line[], prices?: PriceList) {
  const library = prices?.costLibrary;
  if (!audit || !prices || !library) return audit;
  const rules = library.rules.filter(rule => rule.id === 10 && rule.name === "绑线条" && rule.unit === "根");
  if (rules.length !== 1) return audit;
  const rule = rules[0];
  const catalog = new Map(prices.items.map(item => [item.id, item]));
  const result = { ...audit };
  for (const { key, fields } of lines) {
    const entry = audit[key];
    const width = Number(fields.width);
    if (!entry || entry.finishedOptions || entry.standalone || !(width > 113 && width <= 100000)) continue;
    const attachments = entry.attachments.map(part => {
      if (part.costCents != null || part.name !== rule.name) return part;
      const item = catalog.get(part.id);
      const saved = fields.catalogParts?.accessory?.find(p => p.id === part.id);
      if (!item || item.priceHidden || item.costRule?.rule !== rule.id || !saved ||
          item.specification !== part.specification || saved.specification !== item.specification ||
          item.name !== part.name || saved.name !== item.name || saved.code !== item.code ||
          saved.unit !== item.unit || !(item.unit === "根" || item.unit === "件" && item.code === "JN-ATT-006") ||
          !Number.isSafeInteger(saved.perUnit) || saved.perUnit <= 0) return part;
      const rates = library.materials.filter(m => m.code === item.costRule?.material);
      const rate = rates[0];
      if (rates.length !== 1 || rate.rateIssue || !rate.density || !rate.price ||
          rate.density < 0 || rate.price < 0) return part;
      const values = new Map<string, number>([["宽度", width], ["材质密度", rate.density],
        ["材质单价", rate.price], ["喷塑单价", rate.spray]]);
      let cents = 0;
      for (const step of rule.steps) {
        const value = compute(step, values);
        if (!Number.isFinite(value) || values.has(step.label)) return part;
        values.set(step.label, value);
        if (step.unit === "元") cents += Math.round(value * 100);
      }
      if (!values.has("材料成本") || !values.has("人工") || !Number.isSafeInteger(cents) || cents <= 0) return part;
      return { ...part, costCents: cents * saved.perUnit, trial: {
        unitPrice: cents / 100, formula: rate.code + " · 柜宽 " + width + " mm · 材料 " +
          values.get("材料成本") + " + 人工 " + values.get("人工"), usage: saved.perUnit,
      } };
    });
    result[key] = { ...entry, attachments };
  }
  return result;
}
