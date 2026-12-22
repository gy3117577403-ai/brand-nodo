import standard from "./ae-standard.json" with {type:"json"};

export const policy=standard.doorLocks;
type Cabinet={model:string;height:number};
export const leafHeight=(s:Cabinet)=>s.height-policy.doorDeduction;
export const usesRods=(s:Cabinet)=>leafHeight(s)>policy.rodAbove;
export const pointCount=(s:Cabinet)=>s.model==="AE-202"||leafHeight(s)>=policy.singlePairAt?2:1;
export const stockLock=(s:Cabinet)=>usesRods(s)?"MS821 × 1 · 上下锁杆":"MS813 × "+pointCount(s);
export const trialCode=(code:string)=>/^JN-MS(?:705-1|713-3A|830)-(?:STEEL|STAINLESS)$/.test(code);
