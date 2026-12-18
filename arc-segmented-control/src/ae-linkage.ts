import profile from "./ae-linkage.json" with {type:"json"};
import type { Rule } from "./fitting-layout";

export type LinkSettings = typeof profile.defaults & {fixing?:import("./fixing-layout").Fixing};
export type DimensionKey = keyof typeof profile.ranges;
export type Linkage = {
  version:number; revision:number; settings:LinkSettings;
  foam?:{loops?:number;perDoor?:number;perUnit?:number;totalLength?:number;issue?:string}|null;
  drive?:{id:string;rule:Rule;x:number;y:number;shaft:number}|null;
};
export type RodResult = {
  side?:"top"|"bottom"; stock?:number; length?:number; target?:number;
  issue?:string; extension?:number; deviation?:number;
};
// The guide and round section share the lock centreline. Only the drive tabs
// are offset to opposite sides of the spindle by the bend in each strap.
export const rodGuide=profile.rodGuide;
export const rodHalfSpan=rodGuide.bend+rodGuide.strapThickness/2;
export function hitsRodEnd(sheet:import("./bom-data").Sheet,lock:import("./lock-pattern").LockPlan,
    x:number,y:number,X:number,Y:number){
  const drive=sheet.linkage?.drive;
  if(!drive||lock.kind!=="MS821")return false;
  return sheet.rows.some(({rod})=>{
    if(!rod?.length||rod.issue)return false;
    const sign=rod.side==="top"?1:-1,z=drive.shaft+sign*(rod.length-pin);
    const end=z-sign*(rodGuide.length+rodGuide.stroke),half=rodGuide.width/2+.5;
    return x<lock.u+half&&X>lock.u-half&&y<Math.max(z,end)+.5&&Y>Math.min(z,end)-.5;
  });
}
export const defaultLink=profile.defaults;
export const ranges=profile.ranges;
export const station=profile.shaft, pin=profile.pin;
export const mm=(x:number)=>Math.sign(x)*Math.round((Math.abs(x)+1e-9)*100)/100;
export const rodProfile=(code:string)=>profile.rods[code as keyof typeof profile.rods];

// Change the axial interval between two straight sections only. Both ends translate as rigid bodies.
export function axialPosition(x:number,code:string,length:number) {
  const {start,end,stock}=rodProfile(code);
  return x+(length-stock)*Math.min(1,Math.max(0,(x-start)/(end-start)));
}

export function rodSize(code:string,shaft:number,height:number,c:LinkSettings):RodResult {
  const top=(code==="30199000155")!==c.reverse;
  const source=rodProfile(code), stock=source.stock;
  const span=top ? height-shaft : shaft;
  const target=mm(span+pin+(top ? c.topExtra-c.topGap : c.bottomExtra-c.bottomGap));
  const length=c.automatic?target:top?c.topLength:c.bottomLength;
  const result:RodResult={side:top?"top":"bottom",stock,length,target};
  if(length<=mm(stock-source.end+source.start)) result.issue="直杆段不足，无法保留两端";
  else if(length>span+pin+.001) result.issue="超出门板";
  if(length>stock)result.extension=mm(length-stock);
  if(length!==target)result.deviation=mm(length-target);
  return result;
}
// Preview a feasible shaft position without shortening rigid ends or changing the saved gaps.
export function balancedLift(y:number,turn:number,height:number,c:LinkSettings){
  if(!c.automatic || turn%2)return;
  const shaft=mm(y+(turn===2?station:-station));
  const codes=Object.keys(profile.rods);
  if(!codes.some(code=>rodSize(code,shaft,height,c).issue?.includes("直杆段不足")))return;
  const middle=mm((height+c.topExtra-c.topGap-c.bottomExtra+c.bottomGap)/2);
  const lift=mm(c.lift+middle-shaft);
  if(lift<ranges.lift[0]||lift>ranges.lift[1]||codes.some(code=>rodSize(code,middle,height,c).issue))return;
  return lift;
}
export const rodNote=(r?:RodResult)=>!r?"":r.issue||
  (r.extension?"超原长 "+r.extension+" mm，核对采购":r.deviation?"偏离目标 "+r.deviation+" mm":"");

export function foamPath(width:number,height:number,c:LinkSettings) {
  const w=width-2*c.inset,h=height-2*c.inset,r=c.corner;
  const issue=c.inset<c.radius || r<=c.radius?"请增大边距或转角半径":Math.min(w,h)<2*r?"门板不足以容纳发泡路径":"";
  return {issue,length:issue?0:2*(w+h-4*r)+2*Math.PI*r};
}
export function sealIssue(width:number,height:number,depth:number,c:LinkSettings) {
  return Math.abs(c.sealX)+c.sealWidth/2>width/2 || c.sealDepth+c.sealThickness>depth ||
    c.sealBottom+c.sealTop+2*c.sealHeight>height ? "密封件超界或重叠":"";
}
