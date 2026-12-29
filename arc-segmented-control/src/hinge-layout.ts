import { mm } from "./ae-linkage";
import profile from "./ae-linkage.json" with {type:"json"};
import { panelSize, type Hand, type Mount, type Spec } from "./fitting-layout";

export type HoleSide="installed"|"both"|"none";
export type TubeLength=25|21.2;
export type HingeJoint={rule:typeof profile.hingeJointRule;length:TubeLength;manual:boolean;perLeaf:number;endGap:number};
export type HingeSettings={tubeLength?:TubeLength;sides?:HoleSide;middle?:number[];hingeTop:number;hingeBottom:number;confirmed?:string};
export type HingeAxis={revision:number;edge:number;front:number;previewLimit?:number;pending:boolean};
export type HingePlan={joint?:HingeJoint;axis?:HingeAxis;detached?:boolean;sides?:HoleSide;middle?:number[];version:number;count:number;tubeCount:number;top:number;bottom:number;
  levels:number[];issue:string;check?:string;confirmed?:boolean};
export type HingeView="cabinet"|"joint"|"holes"|"axis";
export type HingeEnd = "hingeTop" | "hingeBottom";
export const isJoint=(m?:Mount)=>m?.hardware==="hinge"||m?.hardware==="tube";
// Revisions without a stored axis retain their original gauge-dependent pivot.
export const axisOf=(s:Spec)=>s.hingeAxis?.edge??(9.1+(s.gauge??2)-2);
export const frontOf=(s:Spec)=>s.hingeAxis?.front??8.5;
// Playback also applies to archived cabinets. Never substitute a new pivot for their saved one.
export const doorLimit=profile.hingeAxis.previewLimit;
export const previewLimit=(s:Spec,maximum=doorLimit)=>Math.min(maximum,doorLimit,s.hingeAxis?.previewLimit??doorLimit);
export const axisLabel=(a:HingeAxis,applied=false)=>`距侧边 ${a.edge.toFixed(2)} · 距前沿 ${a.front.toFixed(2)} mm${a.pending&&!applied?" · 试装待核":""}`;
// AE return drilling drawing. These are nominal dimensions, not fit tolerances.
export const returnBores={edge:10.5,front:20,diameter:5,pitch:17.5} as const;
export const returnPattern="2 × Ø"+returnBores.diameter+" · 孔距 "+returnBores.pitch+" mm";
export const positionName=(i:number,n:number)=>i===0?"下":i===n-1?"上":n===3?"中":"中"+i;
export const limits=(height:number,n:number,opposite:number)=>Math.min(5000,height-opposite-60*(n-1));
export function stations(spec:Spec, count:number, gaps: HingeSettings) {
  const n=count/(spec.model==="AE-202"?2:1);
  const {hingeBottom:b,hingeTop:t}=gaps;
  const span=spec.height-t-b;
  const issue=!Number.isInteger(n)?"双门铰链数量须左右对称":
    n<2||count>12?"每扇至少 2 个铰链，单台最多 12 个":
    t<30||b<30||span<60*(n-1)||spec.depth<45?"检查边距 · 相邻铰链中心至少相距 60 mm":"";
  const levels=Array.from({length:Math.ceil(n)},(_,i)=>n===1?spec.height/2:
    Number((b+span*i/(n-1)).toFixed(6)));
  if(gaps.middle?.length===levels.length-2)levels.splice(1,levels.length-2,...gaps.middle);
  return {n,levels,issue:issue||(levels.some((z,i)=>i>0&&z-levels[i-1]<59.999999)?"相邻铰链中心至少相距 60 mm":"")};
}

export function moveMiddle(spec:Spec,gaps:HingeSettings,n:number,rank:number,z:number){
  const {levels}=stations(spec,spec.model==="AE-202"?n*2:n,gaps);
  if(!rank||rank>=levels.length-1)return gaps;
  levels[rank]=mm(Math.max(levels[rank-1]+60,Math.min(levels[rank+1]-60,z)));
  return {...gaps,confirmed:undefined,middle:levels.slice(1,-1)};
}

export function moveStation(spec:Spec,gaps:HingeSettings,n:number,key:HingeEnd,z:number) {
  const top=key==="hingeTop";
  const max=limits(spec.height,n,top?gaps.hingeBottom:gaps.hingeTop);
  return {...gaps,confirmed:undefined,[key]:mm(Math.max(30,Math.min(max,top?spec.height-z:z)))};
}

// Oriented rectangular envelopes in plan view. The vertical range is checked
// separately. The depth axis rotates with each leaf around its own pin.
type Box={x:number;y:number;a:number;b:number;c:number;s:number};
function overlap(p:Box,q:Box) {
  const dx=q.x-p.x,dy=q.y-p.y;
  const c=Math.abs(p.c*q.c+p.s*q.s),s=Math.abs(p.s*q.c-p.c*q.s);
  return Math.abs(dx*p.c+dy*p.s)<p.a+q.a*c+q.b*s-.01 &&
    Math.abs(dy*p.c-dx*p.s)<p.b+q.a*s+q.b*c-.01 &&
    Math.abs(dx*q.c+dy*q.s)<q.a+p.a*c+p.b*s-.01 &&
    Math.abs(dy*q.c-dx*q.s)<q.b+p.a*s+p.b*c-.01;
}
export type Angles=Record<Hand,number>;
export function motionIssues(spec:Spec,mounts:Mount[],angles:Angles) {
  const warnings=new Map<string,string>();
  const {width:w}=panelSize(spec),ax=axisOf(spec),front=frontOf(spec);
  const moving=(hand:Hand,x:number,y:number,a:number,b:number):Box=>{
    const right=hand==="right", angle=(right?1:-1)*angles[hand]*Math.PI/180;
    const c=Math.cos(angle),s=Math.sin(angle),dx=right?ax-2.5-w+x:2.5+x-ax;
    return {x:(right?spec.width-ax:ax)+c*dx-s*(y-front),y:front+s*dx+c*(y-front),a,b,c,s};
  };
  const fixed=(x:number,y:number,a:number,b:number)=>({x,y,a,b,c:1,s:0});
  const buffer=mounts.filter(m=>m.hardware==="hinge");
  const leaves=spec.model==="AE-202";
  if(leaves && angles.left>0){
    // The 15 mm return behind the right leaf is part of the left weldment.
    // Check its current position separately from the order of movement.
    const t=spec.gauge??2;
    const lip=moving("left",w+7.5,19.5+t/2,7.5,t/2);
    if(overlap(lip,moving("right",w/2,t/2,w/2,t/2)) || overlap(lip,moving("right",t/2,7.25,t/2,7.25)))
      warnings.set("seam","中缝搭边与右门包络重叠");
    else if(!angles.right)warnings.set("seam","中缝有搭边 · 先开右门再动左门");
  }
  const boxes=mounts.filter(m=>!m.hardware && m.profile!=="lock").map(m=>{
    const depth=m.size[2];
    const y=m.rule.side==="inside"?(spec.gauge??2)+depth/2:-depth/2;
    return {m,box:moving(m.hand,m.x,y,m.w/2,depth/2)};
  });
  for(const {m,box} of boxes){
    const z=m.y+3,low=z-m.h/2,high=z+m.h/2;
    for(const h of buffer) {
      if(Math.abs(h.y-z)<30+m.h/2&&overlap(box,fixed(h.x,12,8,9))){
        warnings.set(h.id,"与"+m.material.name+"包络重叠"); warnings.set(m.id,"与铰链包络重叠");
      }
    }
    for (const x of [11,spec.width-11]) {
      if(overlap(box,fixed(x,20.75,11,.75))||overlap(box,fixed(x<15?21:spec.width-21,16,1,5)))
        warnings.set(m.id,"与柜框包络重叠");
    }
    if ((low<22||high>spec.height-22)&&overlap(box,fixed(spec.width/2,20.75,spec.width/2,.75)))
      warnings.set(m.id,"与上下框包络重叠");
    const core=spec.structure,[left,base]=core?.origin??[27.5,17.5],width=core?.width??spec.width-55;
    if(high>base&&low<base+(core?.height??spec.height-35)&&
      overlap(box,fixed(left+width/2,spec.depth-25-(core?.gauge.mount??2.5)/2,width/2,(core?.gauge.mount??2.5)/2)))
      warnings.set(m.id,"与安装板包络重叠");
    if(!leaves)continue;
    const other=m.hand==="right"?"left":"right";
    if(overlap(box,moving(other,w/2,7.5,w/2,7.5)))warnings.set(m.id,"与另一扇门包络重叠");
    for(const {m:q,box:r} of boxes)if(q.hand!==m.hand&&Math.abs(q.y-m.y)<(m.h+q.h)/2&&overlap(box,r))
      warnings.set(m.id,"与另一扇门上的"+q.material.name+"包络重叠");
  }
  return warnings;
}
