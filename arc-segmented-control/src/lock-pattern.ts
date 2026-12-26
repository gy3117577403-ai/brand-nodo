import type { CabinetHole, CutContour } from "./engineering-api";
import type { LinkSettings } from "./ae-linkage";
import { lockDatum } from "./door-lock-policy";
import { braceLockOverlap, lockRails } from "./door-brace";
import { lockEdge, panelSize, type Hand, type Mount, type Rule, type Spec } from "./fitting-layout";

export type LockPlan = {
  frame?:"top"|"bottom";
  id:string; face:string; keeperReview?:string; kind:"MS813"|"MS821"; hand:Hand; rule:Rule; x:number; y:number; u:number; edge:number;
  reused?:string[];issue:string; overlap?:number; holes:CabinetHole[]; check?:string; confirmed?:boolean;
};
export type LockRules=Record<string,{rule:Rule;confirmed?:string}>;
export const kindOf=(m?:Mount)=>m?.profile!=="lock" ? undefined :
  m.material.modelCode?.startsWith("JN-MS821-") ? "MS821" :
  m.material.modelCode?.startsWith("JN-MS813-") ? "MS813" : undefined;

export function recommended(m:Mount,spec:Spec):Rule {
  const kind=kindOf(m);
  return {...m.rule,side:"outside",face:"right",across:"latch",x:kind?lockDatum(spec,kind).edge:lockEdge(spec.model,m.material.modelCode),turn:0};
}

// Drawing coordinates. Keep signed semicircular bulges all the way to the door sketch.
export function lockPattern(m:Mount,spec:Spec):CabinetHole[] {
  const kind=kindOf(m), c=m.rule.allowance??0;
  if (!kind || m.rule.cut===false) return [];
  const right=m.hand==="right", width=panelSize(spec).width;
  const reach=spec.structure?.panels?.config.lock.keeper;
  if(kind==="MS813"&&spec.model==="AE-202"&&!m.lockFrame&&reach&&39+reach<=(right?m.x:width-m.x))return [];
  return stockCuts(kind,spec.model==="AE-202"&&right?"door_right":"door",right?width-m.x:m.x,m.y,m.id,c);
}
export function stockCuts(kind:"MS813"|"MS821",face:string,u:number,v:number,id:string,c=0):CabinetHole[]{
  const p = {face,anchor:"left" as const,anchorV:"bottom" as const,u,v,id:id+"/0"};
  if (kind==="MS813") return [{...p,type:"rectangle",width:21.2+2*c,height:21.2+2*c}];
  const w=9.25+c, r=3+c;
  const path:CutContour=[[-w,4-c,0],[w,4-c,0],[w,46+c,0],[r,46+c,0],[r,50,1],[-r,50,0],[-r,46+c,0],[-w,46+c,0]];
  const halves=[1,-1].map((d,i):CabinetHole=>({...p,id:id+"/"+(i+1),v:v+28.5*d,type:"profile",
    width:2*w,height:49+2*c,contour:path.map(([x,y,b])=>[d*x,d*(y-28.5),b])}));
  return [...halves,{...p,type:"circle",diameter:5.2+2*c}];
}

export function lockFit(m:Mount,spec:Spec,foam?:LinkSettings) {
  const dual=spec.model==="AE-202", big=kindOf(m)==="MS821";
  const {width,height}=panelSize(spec), edge=m.hand==="right"?m.x:width-m.x, c=m.rule.allowance??0;
  const seam=dual&&!m.lockFrame;
  const reach=seam?spec.structure?.panels?.config.lock.keeper??15:22;
  const distance=m.lockFrame?(m.lockFrame==="top"?height-m.y:m.y):edge;
  const gap=m.lockFrame?(spec.height-height)/2:seam?5:2.5;
  const overlap=Math.min(reach,44+reach-gap-distance);
  const fit=(issue="")=>({edge,overlap,issue});
  if (m.rule.side!=="outside") return fit("锁面须在门外");
  if (dual && m.hand!=="right") return fit("请移至右侧主动门");
  if (m.rotation%2 || (!big && m.rule.turn)) return fit(big?"请竖装大锁":"锁舌应朝锁边");
  const radius=big?16.7:13;
  const b=spec.structure?.panels?.brace??spec.structure?.config.panels?.brace;
  const auto=!b?lockRails(dual,big?"MS821":"MS813",spec.structure?.lockBraceRule,spec.structure?.doorBraceRule):undefined;
  const inset=b?.inset??auto?.inset??31;
  const latch=b?.seam??auto?.seam??inset+(dual?35:0);
  const cfg=spec.structure?.panels?.config??spec.structure?.config.panels;
  if (!cfg?.braceDisabled && (braceLockOverlap(cfg?.braceVariant,edge,latch,big)||
    braceLockOverlap(cfg?.braceVariant,width-edge,inset,big))) return fit("与门内加强件重叠");
  const meeting=dual?foam?.foamRule?.meeting:undefined;
  const half=Math.max((big?9.25:10.6)+c,meeting&&!big?meeting.plateWidth/2:0);
  const side=foam?.inset??17,seal=foam?.radius??6;
  if ((!foam || foam.foam) && ((!meeting?.rightOpen&&edge-half<(meeting?.rightInset??side)+seal)||
      Math.min(width-edge-radius,m.y-m.h/2,height-m.y-m.h/2)<side+seal)) return fit("与发泡密封带重叠");
  if (!big && !seam && distance+gap<44) return fit("锁舌伸出柜框");
  if (!big && overlap<=0) return fit(seam?"锁舌未搭接中缝折边":"锁舌未搭接柜框");
  return fit();
}

export function bounds(h:CabinetHole) {
  const [a,b]=h.type==="circle" ? [h.diameter/2,h.diameter/2] : [h.width/2,h.height/2];
  return {a,b};
}
export function touches(h:CabinetHole,other:CabinetHole) {
  const s=bounds(h),t=bounds(other);
  return h.face===other.face && Math.abs(h.u-other.u)<=s.a+t.a+1e-6 && Math.abs(h.v-other.v)<=s.b+t.b+1e-6;
}
