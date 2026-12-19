import type { Sheet } from "./bom-data";
import type { PriceRecord } from "./price-library-api";
import { baseRule, eligible, getSpec, isAE } from "./fitting-layout";
import { drawings, type LockKind } from "./panel-layout";
import { isLock, lockMode, rootsOf } from "./assembly-choices";

export type LockOption = {
  kind: LockKind;
  count: number;
  label: string;
  caption: string;
  value: string;
};

export const isDrawingLock = (kind: LockKind): kind is keyof typeof drawings.templates =>
  Object.hasOwn(drawings.templates, kind);

const option = (kind: LockKind, label: string, caption: string, count = 1): LockOption =>
  ({kind, count, label, caption, value: count === 2 ? kind + "-pair" : kind});

// Match the same article + model pairs as ae_lockcuts.MODELS. Height determines
// the standard BOM, not whether a manual replacement is allowed.
export function lockOptions(sheet: Sheet, records: PriceRecord[]) {
  const {model, material, hinge} = sheet.spec;
  if (!isAE(model)) return [];
  const spec = getSpec({model, dimensions: sheet.spec, doorHinge: hinge});
  function matches(code: string, kind: "MS813" | "MS821", finish: string) {
    const modelCode = "JN-" + kind + "-" + (material === "stainless" ? "STAINLESS" : finish);
    const candidates = records.filter(item => {
      if (item.code !== code || item.modelCode !== modelCode || item.applicable === false ||
          item.selectable === false || !item.targets?.some(t => t === "*" || t === "AE" || t === model)) return false;
      const rules = item.standard?.rules ?? [];
      const exact = rules.filter(r => r.target === model);
      const scope = exact.length ? exact : rules.filter(r => r.target === "AE");
      return !scope.length || scope.some(r => !r.variant || r.variant === material);
    });
    if (candidates.length !== 1) return false;
    const item = candidates[0];
    const row = rootsOf(sheet).find(r => r.id === item.id);
    const fitting = row?.fitting ?? item.fitting;
    const rule = fitting && baseRule(spec, fitting.rules, 0);
    return item.meshUrl && fitting?.template === "lock" && fitting.size && rule && eligible(rule, spec);
  }
  const choices: LockOption[] = [];
  if (matches("30102000002", "MS813", "ZINC")) {
    choices.push(option("MS813", "MS813", "单锁"), option("MS813", "MS813", "上下双锁", 2));
  }
  if (matches("30104000002", "MS821", "PLASTIC")) choices.push(option("MS821", "MS821", "大锁与上下杆"));
  for (const kind of Object.keys(drawings.templates) as (keyof typeof drawings.templates)[]) {
    choices.push(option(kind, kind, "图纸试装"));
  }
  choices.push(option("stock", "随规格", "按本柜规则选锁"), option("none", "本柜不装锁", "改尺寸也不装"));
  return choices;
}

export function installedLock(sheet: Sheet) {
  const row = rootsOf(sheet).find(r => isLock(r.code));
  const mode = lockMode(sheet);
  if (row) return {kind: row.code === "30102000002" ? "MS813" : "MS821", count: row.perUnit, row} as const;
  return {kind: isDrawingLock(mode) ? mode : "none", count: 1, row: undefined} as const;
}
