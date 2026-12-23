import profile from "./ae-linkage.json" with {type:"json"};
import type { Rule } from "./fitting-layout";

export type MeetingRule = typeof profile.foamSeamRule;
export type FoamRule = typeof profile.foamRule & {meeting?:MeetingRule};
export type FoamRun = {issue:string;length:number;pair?:{right:number;strip:number;total:number;rightOpen?:boolean;leftOpen?:boolean}};
export const lapInset=(m:MeetingRule)=>(m.lapWidth+m.bend)/2;
export const lapEnd=(m:MeetingRule)=>m.end-m.doorEnd;
export type LinkSettings = typeof profile.defaults & {foamRule?:FoamRule;topAutomatic?:boolean;bottomAutomatic?:boolean;fixing?:import("./fixing-layout").Fixing};
export type DimensionKey = keyof typeof profile.ranges;
export const followerFamilies=profile.followerFamilies;
export type FollowerRole="top"|"bottom";
export type DriveSettings=Partial<Pick<LinkSettings,"reverse"|`${FollowerRole}${"Gap"|"Length"|"Extra"|"Automatic"}`>>;
export type FollowerSlot={role:FollowerRole;code:string;id?:string;version?:number;revision?:number;issue?:string};
export type FollowerSet={family:string;slots:FollowerSlot[]};
export const automaticRod=(c:LinkSettings,side:FollowerRole)=>c[`${side}Automatic`]??c.automatic;
export type Linkage = {
  followers?:FollowerSet&{parent:string;local:boolean;issue?:string};
  version:number; revision:number; settings:LinkSettings;
  foam?:{manual?:boolean;loops?:number;openRuns?:number;perDoor?:number;left?:number;right?:number;strip?:number;endGaps?:number[];perUnit?:number;totalLength?:number;issue?:string}|null;
  drive?:{id:string;rule:Rule;x:number;y:number;shaft:number}|null;
};
export type RodResult = {
  side?:"top"|"bottom"; stock?:number; length?:number; target?:number;
  issue?:string; supplyLimit?:number|null; overLimit?:number; deviation?:number;
};
// The guide and round section share the lock centreline. Only the drive tabs
// are offset to opposite sides of the spindle by the bend in each strap.
export const rodGuide={...profile.rodGuide,stroke:profile.lockBraceRule.guide.stroke};
export const rodHalfSpan=rodGuide.bend+rodGuide.strapThickness/2;
export function hitsRodEnd(sheet:import("./bom-data").Sheet,lock:import("./lock-pattern").LockPlan,
    x:number,y:number,X:number,Y:number){
  const drive=sheet.linkage?.drive;
  if(!drive||lock.kind!=="MS821")return false;
  const block=(sheet.structurePlan?.lockBraceRule??sheet.lockBraceRule)?.guide;
  const spec=sheet.spec,dual=spec.model==="AE-202",height=spec.height-6;
  const cx=block?(dual||spec.hinge==="right"?block.edge:spec.width-5-block.edge):0;
  return sheet.rows.some(({rod})=>{
    if(!rod?.length||rod.issue)return false;
    const sign=rod.side==="top"?1:-1,z=drive.shaft+sign*(rod.length-pin);
    if(block){
      const low=sign===1?height-block.end-block.length:block.end,hw=block.width/2+.5;
      if(x<cx+hw&&X>cx-hw&&y<low+block.length+.5&&Y>low-.5)return true;
    }
    const end=z-sign*(rodGuide.length+(block?.stroke??rodGuide.stroke)),half=rodGuide.width/2+.5;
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
  const length=automaticRod(c,top?"top":"bottom")?target:top?c.topLength:c.bottomLength;
  // Stock is the CAD reference length. Purchasing limits come only from a verified supplier.
  const supplyLimit:number|null=source.supplyLimit;
  const result:RodResult={side:top?"top":"bottom",stock,length,target,supplyLimit};
  if(length<=mm(stock-source.end+source.start)) result.issue="直杆段不足，无法保留两端";
  else if(length>span+pin+.001) result.issue="超出门板";
  if(supplyLimit!=null&&length>supplyLimit)result.overLimit=mm(length-supplyLimit);
  if(length!==target)result.deviation=mm(length-target);
  return result;
}
// Reconstruct the closed datum from the pinned snapshot, never the current
// animation frame. Matching its stored precision is not a fit tolerance.
export function rodReference(sheet:import("./bom-data").Sheet,row:import("./bom-data").BomRow,
    m:import("./fitting-layout").Mount,height:number){
  const link=sheet.linkage,drive=link?.drive,binding=link?.followers,stored=row.rod;
  const side=m.direction===1?"top":"bottom",slot=binding?.slots.find(r=>r.role===side);
  const locks=sheet.lockPlan?.filter(v=>v.id===drive?.id+"/0");
  if(!drive||!link||!stored?.length||locks?.length!==1||!m.direction||!rodProfile(row.code))
    return "缺少传动轴或锁杆尺寸快照";
  if(binding&&(binding.issue||binding.parent!==drive.id||slot?.issue||slot?.id!==row.id||
    slot.version!==row.modelVersion||slot.code!==row.code||slot.revision!==(row.mountEdition?.revision??0)))
    return binding.issue||slot?.issue||"锁杆与总成版本不匹配";
  const expected=rodSize(row.code,drive.shaft,height,link.settings);
  const lock=locks[0],length=stored.length;
  if(!lock.rule||lock.kind!=="MS821"||lock.rule.turn%2||expected.issue||stored.issue||stored.side!==side||
    expected.side!==side||length!==expected.length||m.size[1]!==length||drive.x!==mm(lock.x)||drive.y!==mm(lock.y)||
    drive.shaft!==mm(lock.y+(lock.rule.turn===2?station:-station)))
    return stored.issue||expected.issue||"杆长、方向或轴位与快照不符";
  return {hand:lock.hand,x:drive.x,y:drive.shaft+m.direction*(length/2-pin),h:length,rotation:0,
    manual:!!binding?.local||!automaticRod(link.settings,side),shaft:drive.shaft};
}

// Preview a feasible shaft position without shortening rigid ends or changing the saved gaps.
export function balancedLift(y:number,turn:number,height:number,c:LinkSettings){
  if(!automaticRod(c,"top")||!automaticRod(c,"bottom")||turn%2)return;
  const shaft=mm(y+(turn===2?station:-station));
  const codes=Object.keys(profile.rods);
  if(!codes.some(code=>rodSize(code,shaft,height,c).issue?.includes("直杆段不足")))return;
  const middle=mm((height+c.topExtra-c.topGap-c.bottomExtra+c.bottomGap)/2);
  const lift=mm(c.lift+middle-shaft);
  if(lift<ranges.lift[0]||lift>ranges.lift[1]||codes.some(code=>rodSize(code,middle,height,c).issue))return;
  return lift;
}
export const rodNote=(r?:RodResult)=>!r?"":r.issue||
  (r.overLimit?"超出供货上限 "+r.overLimit+" mm":r.deviation?"偏离目标 "+r.deviation+" mm":"");

export function trialPath(width:number,height:number,trial:FoamRule,double:boolean):FoamRun {
  const {inset,edge,outer,blend,seam}=trial;
  const w=width-2*inset,h=height-2*inset,d=inset-edge,n=double?2:4;
  if(w<(outer+blend)*(n/2)+(double?seam:0)||h<2*Math.max(outer-d,double?seam:0))
    return {issue:"门板不足以容纳发泡过渡",length:0};
  // Arc length of the same cubic used by the swept section, prior to rounding.
  let sum=0;
  for(let i=0;i<=64;i++){
    const t=i/64;
    sum+=(i===0||i===64?1:i%2?4:2)*Math.hypot(blend,6*d*t*(1-t));
  }
  const length=2*(w+h)+(Math.PI/2-2)*(n*outer+(4-n)*seam)+n*(d+sum/192-blend);
  if(double&&trial.meeting){
    const {rightInset,rightOpen,leftOpen}=trial.meeting,strip=height-2*lapEnd(trial.meeting);
    // The open run has two horizontal terminals and only the hinge-side corners.
    const right=rightOpen?2*(width-inset-outer-blend-rightInset+sum/192)+Math.PI*outer+height-2*(edge+outer)
      :length+2*(inset-rightInset);
    if(strip<=0)return {issue:"左门搭边长度不足",length:0};
    const left=leftOpen?right:length;
    return {issue:"",length:left,pair:{right,strip,total:left+right+strip,rightOpen,leftOpen}};
  }
  return {issue:"",length};
}
export function walkFoam(width:number,height:number,c:LinkSettings,seamSide:"left"|"right"|undefined,
    section:(x:number,z:number,nx:number,nz:number)=>void){
  const rule=c.foamRule,inset=rule?.inset??c.inset;
  // Mirror the open path and reverse its traversal to keep the sweep winding.
  const active=seamSide==="left";
  const open=active?rule?.meeting?.rightOpen:seamSide==="right"&&rule?.meeting?.leftOpen;
  const margin=rule?.meeting?.rightInset??inset,stop=active?margin:width-margin;
  if(open)section(stop,active?inset:height-inset,0,active?-1:1);
  const corners=open?(active?[3,0]:[1,2]):[0,1,2,3];
  for(const i of corners){
    const left=i===1||i===2,top=i<2;
    const sx=left?1:-1,sz=top?-1:1;
    const datumX=left?0:width,datumZ=top?height:0;
    const outer=rule&&seamSide!==(left?"left":"right")?rule:undefined;
    const r=outer?.outer??rule?.seam??c.corner,edge=outer?.edge??inset;
    const sideInset=left&&seamSide==="left"&&rule?.meeting?rule.meeting.rightInset:inset;
    const cx=datumX+sx*(sideInset+r),cz=datumZ+sz*(edge+r);
    function transition(j:number){
      if(!outer)return;
      const t=j/20,delta=inset-edge;
      const slope=6*delta*t*(1-t)/outer.blend,inv=1/Math.hypot(1,slope);
      section(cx+sx*outer.blend*t,datumZ+sz*(edge+delta*t*t*(3-2*t)),sx*slope*inv,-sz*inv);
    }
    if(i%2)for(let j=20;j>0;j--)transition(j);
    for(let j=0;j<=12;j++){
      if(!rule&&j===0&&(i%2===0?height:width)===2*(inset+r))continue;
      const angle=(i+j/12)*Math.PI/2,dx=Math.cos(angle),dz=Math.sin(angle);
      section(cx+r*dx,cz+r*dz,dx,dz);
    }
    if(!(i%2))for(let j=1;j<=20;j++)transition(j);
  }
  if(open)section(stop,active?height-inset:inset,0,active?1:-1);
  return !!open;
}

export function foamPath(width:number,height:number,c:LinkSettings,double=false):FoamRun {
  if(c.foamRule)return trialPath(width,height,c.foamRule,double);
  const w=width-2*c.inset,h=height-2*c.inset,r=c.corner;
  const issue=c.inset<c.radius || r<=c.radius?"请增大边距或转角半径":Math.min(w,h)<2*r?"门板不足以容纳发泡路径":"";
  return {issue,length:issue?0:2*(w+h-4*r)+2*Math.PI*r};
}
export function sealIssue(width:number,height:number,depth:number,c:LinkSettings) {
  return Math.abs(c.sealX)+c.sealWidth/2>width/2 || c.sealDepth+c.sealThickness>depth ||
    c.sealBottom+c.sealTop+2*c.sealHeight>height ? "密封件超界或重叠":"";
}
