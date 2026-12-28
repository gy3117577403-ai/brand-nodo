import type { Sheet } from "./bom-data";
import type { PriceRecord } from "./price-library-api";
import {confirmedLocks,permitsLockSelection,trialCode,type ConfirmedLock,type LockChoiceKind} from "./door-lock-policy";
import { baseRule, eligible, getSpec, isAE } from "./fitting-layout";
import { drawings, type LockKind } from "./panel-layout";
import { isLock, lockMode, rootsOf } from "./assembly-choices";

export type LockOption = {
  kind: LockChoiceKind;
  count: number;
  label: string;
  caption: string;
  value: string;
  article?: PriceRecord;
};

export const isDrawingLock = (kind: LockKind | "trial"): kind is keyof typeof drawings.templates =>
  Object.hasOwn(drawings.templates, kind);

const option = (kind: LockChoiceKind, label: string, caption: string, count = 1): LockOption =>
  ({kind, count, label, caption, value: count === 2 ? kind + "-pair" : kind});

// Match the same article + model pairs as ae_lockcuts.MODELS. Height determines
// the standard BOM, not whether a manual replacement is allowed.
export function lockOptions(sheet: Sheet, records: PriceRecord[]) {
  const {model, material, hinge} = sheet.spec;
  if (!isAE(model)||sheet.configuration?.replaceable===false) return [];
  const spec = getSpec({model, dimensions: sheet.spec, doorHinge: hinge});
  function matches(kind: ConfirmedLock) {
    const lock=confirmedLocks[kind];
    const modelCode=material==="stainless"?lock.stainless:lock.steel;
    const candidates = records.filter(item => {
      if (item.code !== lock.code || item.modelCode !== modelCode || !permitsLockSelection(item) || item.applicable === false ||
          item.selectable === false || !item.targets?.some(t => t === "*" || t === "AE" || t === model)) return false;
      if(sheet.configuration)return true;
      const rules = item.standard?.rules ?? [];
      const exact = rules.filter(r => r.target === model);
      const scope = exact.length ? exact : rules.filter(r => r.target === "AE");
      return !scope.length || scope.some(r => !r.variant || r.variant === material);
    });
    if (candidates.length !== 1) return;
    const item = candidates[0];
    const row = rootsOf(sheet).find(r => r.id === item.id);
    const fitting = row?.fitting ?? item.fitting;
    const rule = fitting && baseRule(spec, fitting.rules, 0);
    if (item.meshUrl && fitting?.template === "lock" && fitting.size && rule && eligible(rule, spec)) return item;
  }
  const choices: LockOption[] = [];
  const small = matches("MS813");
  if (small) {
    if(model==="AE-101")choices.push({...option("MS813", "MS813", "单锁"), article:small});
    choices.push({...option("MS813", "MS813", "上下双锁", 2), article:small});
  }
  const large = matches("MS821");
  if (large) choices.push({...option("MS821", "MS821", "大锁与上下杆"), article:large});
  choices.push(option("stock", "随规格", "按本柜规则选锁"), option("none", "本柜不装锁", "改尺寸也不装"));
  return choices;
}

export function lockSelectOptions(variants:LockOption[]){
  return variants.map(({kind,count,label,value})=>({
    value,label:kind==="stock"?"恢复随规格选锁":kind==="MS813"?(count===2?"MS813 双锁":"MS813 小方锁"):
      kind==="MS821"?"MS821 大锁":label
  }));
}
const normalize = (s:string) => s.normalize("NFKC").toLowerCase().replace(/[-\s]/g, "");

// Browse the already eligible options only. A search must never add an
// incompatible material, or turn a drawing into a purchasable part.
export function lockDirectory(variants: LockOption[], query: string) {
  const words = query.trim().split(/\s+/).map(normalize);
  return variants.filter(v => {
    const item = v.article;
    if(!item||!permitsLockSelection(item))return false;
    const text = normalize([v.label, v.caption, item?.name, item?.code, item?.specification].join(" "));
    return words.every(word => text.includes(word));
  });
}

export function installedLock(sheet: Sheet) {
  const row = rootsOf(sheet).find(r => isLock(r.code));
  const trial=rootsOf(sheet).find(r=>trialCode(r.code));
  if(trial)return {kind:"trial",count:trial.perUnit,row:trial} as const;
  const mode = lockMode(sheet);
  if (row) return {kind: row.code === "30102000002" ? "MS813" : "MS821", count: row.perUnit, row} as const;
  return {kind: isDrawingLock(mode) ? mode : "none", count: 1, row: undefined} as const;
}

// One door-lock row even when the fitted assembly includes rods and guides.
// MS813 single and paired share an article. An archived trial lock is
// displayed by installedLock but has no selectable option.
export function matchingLock(current:ReturnType<typeof installedLock>,variants:LockOption[]){
  return variants.find(v=>current.kind===v.kind&&current.count===v.count);
}
