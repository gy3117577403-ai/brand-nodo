import type { PriceRecord } from "./price-library-api";

type Material = Pick<PriceRecord, "category" | "code">;
type SheetDraft = Material & Pick<PriceRecord, "effectiveFrom" | "supplyCondition"> & { density: string };

export function sheetDensity({ category, code }: Material) {
  const grade = code.trim().toUpperCase().replaceAll(" ", "");
  if (/^(?:SUS|AISI)?316$/.test(grade)) return { value: "7.98", fixed: true };
  if (/^(?:SUS|AISI)?304$/.test(grade)) return { value: "7.93", fixed: false };
  return { value: ["冷轧板", "镀锌板", "碳钢"].includes(category) ? "7.85" : "", fixed: false };
}

export function sheetDetails(draft: SheetDraft) {
  const { category, effectiveFrom } = draft;
  const code = draft.code.trim();
  if (!category) throw new Error("请选择板材类别。");
  if (category === "不锈钢板" && !code) throw new Error("请填写不锈钢牌号。");
  const { value, fixed } = sheetDensity(draft);
  const text = fixed ? value : draft.density.trim();
  if (!/^(?:0|[1-9]\d?)(?:\.\d{1,4})?$/.test(text) || Number(text) <= 0)
    throw new Error("密度须大于 0 且小于 100，最多四位小数。");
  return { category, code, supplyCondition: draft.supplyCondition?.trim() ?? "", density: Number(text), effectiveFrom };
}
