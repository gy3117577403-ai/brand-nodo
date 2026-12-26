import standard from "./ae-standard.json" with {type:"json"};
import linkage from "./ae-linkage.json" with {type:"json"};
import type {Spec} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";

export const policy=standard.doorLocks;
type Cabinet={model:string;height:number};
export const leafHeight=(s:Cabinet)=>s.height-policy.doorDeduction;
export const usesRods=(s:Cabinet)=>leafHeight(s)>policy.rodAbove;
export const pointCount=(s:Cabinet)=>s.model==="AE-202"||leafHeight(s)>=policy.singlePairAt?2:1;
export const stockLock=(s:Cabinet)=>usesRods(s)?"MS821 × 1 · 上下锁杆":"MS813 × "+pointCount(s);
export function lockDatum(s:Spec,kind:"MS813"|"MS821") {
  const rule=s.structure?.lockBraceRule??linkage.lockBraceRule;
  return (s.model==="AE-202"?rule.double:rule.single)[kind];
}
export const trialCode=(code:string)=>/^JN-MS(?:705-1|713-3A|830)-(?:STEEL|STAINLESS)$/.test(code);

// Only these lock families are approved for new selections. Catalogue
// matching and an available mesh alone do not constitute that approval.
export const confirmedLocks = {
  MS813:{code:"30102000002",steel:"JN-MS813-ZINC",stainless:"JN-MS813-STAINLESS"},
  MS821:{code:"30104000002",steel:"JN-MS821-PLASTIC",stainless:"JN-MS821-STAINLESS"},
} as const;
export type ConfirmedLock = keyof typeof confirmedLocks;
export type LockChoiceKind = ConfirmedLock | "stock" | "none";
export const confirmedLockKind=(kind:string):kind is ConfirmedLock=>Object.hasOwn(confirmedLocks,kind);
export function permitsLockSelection(p:Pick<PriceRecord,"code"|"modelCode"|"fitting"|"standard">){
  if(p.fitting?.trialLock)return false;
  const lock=Object.values(confirmedLocks).find(v=>v.code===p.code);
  if(lock)return !p.modelCode||lock.steel===p.modelCode||lock.stainless===p.modelCode;
  return p.fitting?.template!=="lock"&&!/^JN-MS/i.test(p.code)&&!/^JN-MS/i.test(p.modelCode)&&
    !p.standard?.rules?.some(r=>r.group==="门锁");
}
type InstalledPart={id:string;code?:string};
export const installedTrialIds=(items?:readonly InstalledPart[])=>items?.filter(p=>p.code&&trialCode(p.code)).map(p=>p.id)??[];
export const upperEnd=(p:{end:number;topEnd?:number})=>p.topEnd??p.end;
