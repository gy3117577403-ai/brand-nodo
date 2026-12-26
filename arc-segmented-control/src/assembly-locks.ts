import type { Sheet } from "./bom-data";
import type { PriceRecord } from "./price-library-api";
import {trialCode} from "./door-lock-policy";
import { baseRule, eligible, getSpec, isAE } from "./fitting-layout";
import { drawings, type LockKind } from "./panel-layout";
import { isLock, lockMode, rootsOf } from "./assembly-choices";

export type LockOption = {
  kind: LockKind | "trial";
  count: number;
  label: string;
  caption: string;
  value: string;
  article?: PriceRecord;
};

export const isDrawingLock = (kind: LockOption["kind"]): kind is keyof typeof drawings.templates =>
  Object.hasOwn(drawings.templates, kind);

const option = (kind: LockKind, label: string, caption: string, count = 1): LockOption =>
  ({kind, count, label, caption, value: count === 2 ? kind + "-pair" : kind});

// Match the same article + model pairs as ae_lockcuts.MODELS. Height determines
// the standard BOM, not whether a manual replacement is allowed.
export function lockOptions(sheet: Sheet, records: PriceRecord[], adaptedOnly=false) {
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
    if (candidates.length !== 1) return;
    const item = candidates[0];
    const row = rootsOf(sheet).find(r => r.id === item.id);
    const fitting = row?.fitting ?? item.fitting;
    const rule = fitting && baseRule(spec, fitting.rules, 0);
    if (item.meshUrl && fitting?.template === "lock" && fitting.size && rule && eligible(rule, spec)) return item;
  }
  const choices: LockOption[] = [];
  const small = matches("30102000002", "MS813", "ZINC");
  if (small) {
    if(model==="AE-101")choices.push({...option("MS813", "MS813", "单锁"), article:small});
    choices.push({...option("MS813", "MS813", "上下双锁", 2), article:small});
  }
  const large = matches("30104000002", "MS821", "PLASTIC");
  if (large) choices.push({...option("MS821", "MS821", "大锁与上下杆"), article:large});
  if(adaptedOnly){
    for(const article of records){
      const label=article.fitting?.trialLock;
      if(!label||!trialCode(article.code)||!article.meshUrl||article.applicable===false||
          article.code.endsWith("-STAINLESS")!==(material==="stainless"))continue;
      choices.push({kind:"trial",label,caption:"仅定位",value:article.id,count:1,article});
    }
  }else for (const kind of Object.keys(drawings.templates) as (keyof typeof drawings.templates)[]) {
    choices.push(option(kind, kind, "图纸试装"));
  }
  choices.push(option("stock", "随规格", "按本柜规则选锁"), option("none", "本柜不装锁", "改尺寸也不装"));
  return choices;
}

export type LockFilter = "all" | "catalog" | "drawing";

export function lockSelectOptions(variants:LockOption[]){
  return variants.map(({kind,count,label,caption,value})=>({
    value,label:kind==="trial"?label:kind==="stock"?"恢复随规格选锁":kind==="MS813"?(count===2?"MS813 双锁":"MS813 小方锁"):
      kind==="MS821"?"MS821 大锁":kind==="none"?label:kind+" · "+caption
  }));
}
const normalize = (s:string) => s.normalize("NFKC").toLowerCase().replace(/[-\s]/g, "");

// Browse the already eligible options only. A search must never add an
// incompatible material, or turn a drawing into a purchasable part.
export function lockDirectory(variants: LockOption[], query: string, filter: LockFilter) {
  const words = query.trim().split(/\s+/).map(normalize);
  const results = variants.filter(v => {
    if (v.kind === "none" || v.kind === "stock") return false;
    const item = v.article;
    const text = normalize([v.label, v.caption, item?.name, item?.code, item?.specification].join(" "));
    return words.every(word => text.includes(word));
  });
  const drawing = results.filter(v => isDrawingLock(v.kind)).length;
  const counts = {all:results.length, drawing, catalog:results.length - drawing};
  const rows = filter === "all" ? results : results.filter(v => isDrawingLock(v.kind) === (filter === "drawing"));
  return {rows, counts};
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
// MS813 single and paired share an article, trial locks share a kind.
export function matchingLock(current:ReturnType<typeof installedLock>,variants:LockOption[]){
  return variants.find(v=>current.kind===v.kind&&current.count===v.count&&
    (current.kind!=="trial"||v.article?.id===current.row.id));
}
