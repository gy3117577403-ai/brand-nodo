import {groundPoints} from "./structure-layout";
import profile from "./ae-linkage.json" with {type:"json"};
import {pointCount,usesRods,lockDatum,upperEnd} from "./door-lock-policy";
import {hitsRodEnd,mm} from "./ae-linkage";
import {lockEdge,panelSize,type Mount,type Spec} from "./fitting-layout";
import {bounds,stockCuts,type LockPlan} from "./lock-pattern";
import type {CabinetHole} from "./engineering-api";
import type {Sheet} from "./bom-data";

import {braceFitError,braceLockOverlap,braceStandard,hitsDoorBrace,lockRails,doorBraces} from "./door-brace";

export const drawings=profile.panels;
export type Face="door"|"door_right"|"left"|"right"|"back";
export type Vent={model:number;face:Face;x:number;z:number;cut:boolean;bore:number;kit:"filter"|"fan"|"pair";filterRow?:"top"|"bottom"};
export function isCabinetFilter(v:Vent):v is Vent & {filterRow:"top"|"bottom";face:"left"|"right"}{
  return (v.filterRow==="top"||v.filterRow==="bottom")&&v.model===2&&v.kit==="pair"&&(v.face==="left"||v.face==="right");
}
export type LockKind="stock"|"none"|"MS813"|"MS821"|keyof typeof drawings.templates;
export type Lock=typeof drawings.lock & {kind:LockKind;followAssembly?:boolean;keeper?:number;drive?:typeof drawings.transmission};
// Trial contact footprint on the passive 15 mm return, never a cutting template.
export function keepers(s:Spec,lock:Lock){
  const width=lock.keeper;
  if(!width||s.model!=="AE-202"||lock.kind!=="MS813")return [];
  const h=s.height-6;
  return (lock.count===2?[lock.top,lock.bottom]:[lock.top]).map(level=>({
    width,z:h*level/100,engagement:mm(Math.min(width,44+width-5-lock.edge))
  }));
}
export function transmission(lock:Lock,height:number){
  const d=lock.drive;
  if(!d||lock.kind!=="MS830")return;
  const v=height*lock.top/100;
  function rod(sign:number,end:number){
    const start=v+(sign>0?drawings.gear.rise:-drawings.gear.fall);
    return {start,end,length:Math.round(sign*(end-start)*1e3)/1e3,guide:end-sign*d!.guide};
  }
  return {upper:rod(1,height-d.upper),lower:rod(-1,d.lower),stroke:d.stroke};
}
export type PanelSettings={braceDisabled?:boolean;strips?:import("./door-strip").StripConfig;braceRevision?:number;braceVariant?:string;brace:typeof drawings.brace & {seam?:number};lock:Lock;vents:Vent[];approved?:string};
export type PanelPlan={strips?:import("./door-strip").StripPlan;config:PanelSettings;brace:{seam?:number;length:number;count:number;inset:number;end:number;endBore:number;perUnit?:number;first?:number|null;endPending?:boolean;revision?:number};
  groups:{face:Face;name:string;at:number[];bounds:number[];ids:string[];reused?:string[];issue:string}[];holes:CabinetHole[];
  kits:{name:string;perUnit:number;unit:string}[];issues:string[];check:string;pending:string[]};
export const defaults:PanelSettings={brace:drawings.brace,lock:{...drawings.lock,kind:"stock"},vents:[]};
export const switchesLock=(from?:string,to?:string)=>
  from==="MS813"&&to==="MS821"||from==="MS821"&&to==="MS813";

// Removing explicit horizontal offsets re-enables the active lock's rule.
// The length and any manual takeover revision belong to the rails, not the lock.
export function withLock(s:Spec,panels:PanelSettings,from:string|undefined,lock:Lock):PanelSettings{
  const to=lock.kind==="stock"?(usesRods(s)?"MS821":"MS813"):lock.kind;
  const brace=switchesLock(from,to)?{end:panels.brace.end,inset:(s.structure?.doorBraceRule??braceStandard).inset}:panels.brace;
  return {...panels,brace,lock,approved:undefined};
}
export const mainFace=(spec:Spec):Face=>spec.model==="AE-202"?"door_right":"door";
export const mirrored=(s:Spec)=>s.model==="AE-101"&&s.hinge==="right";
export const otherFace=(face:Face):Face=>({door:"door_right",door_right:"door",left:"right",right:"left",back:"back"} as const)[face];
export const physical=(s:Spec,face:Face)=>mirrored(s)&&(face==="left"||face==="right")?otherFace(face):face;
export const faceName=(s:Spec,face:Face)=>({door:s.model==="AE-202"?"左门":"门板",door_right:"右门",left:"左侧板",right:"右侧板",back:"背板"})[physical(s,face)];
export const span=(s:Spec,f:Face)=>f.startsWith("door")?panelSize(s):{width:f==="back"?s.width:s.depth-20,height:s.height};
export const pct=(n:number,size:number)=>Math.max(0,Math.min(100,Math.round(n/size*1e8)/1e6));
export function stock(s:Spec,k:LockKind,count=k==="MS813"?pointCount(s):1):Lock {
  const datum=(k==="MS813"||k==="MS821")?lockDatum(s,k):undefined;
  const end=count===2&&datum?pct(datum.end,panelSize(s).height):drawings.lock.bottom;
  return {...drawings.lock,kind:k,count,cut:false,
    edge:datum?.edge??(k in drawings.templates?(s.model==="AE-202"?(k==="MS713-C"?38:36):58):lockEdge(s.model,"JN-"+k+"-")),
    top:count===2?100-(datum?pct(upperEnd(datum),panelSize(s).height):end):50,bottom:end};
}
export function resolved(s:Spec,lock:Lock,rows?:LockPlan[],lift=0):Lock{
  if(lock.kind!=="stock"&&!lock.followAssembly)return lock;
  const item=rows?.[0],h=s.height-6;
  if(lock.followAssembly&&(item?.kind!==lock.kind||lock.count!==rows?.length))return stock(s,lock.kind,lock.count);
  if(!item?.rule)return rows?stock(s,"none"):usesRods(s)?stock(s,"MS821"):stock(s,"MS813",pointCount(s));
  return {...stock(s,item.kind,rows!.length),edge:item.edge,top:pct(item.y-(item.kind==="MS821"?lift:0),h),bottom:rows?.[1]?pct(rows[1].y,h):25,cut:item.rule.cut!==false};
}
export function makeVent(face:Face="door",model=0,x=50,z=50):Vent{
  const t=drawings.vents[model];
  return {model,face,x,z,cut:false,bore:t.bore,kit:t.fan?"pair":"filter"};
}
export function ventPatch(v:Vent,patch:Partial<Vent>):Vent{
  const next={...v,...patch},t=drawings.vents[next.model];
  if(!t.fan)next.kit="filter";
  if(next.model!==v.model)next.bore=t.bore;
  if(next.model===5&&next.kit==="filter")next.cut=false;
  if(!isCabinetFilter(next))delete next.filterRow;
  return next;
}
export function duplicate(s:Spec,{filterRow:_,...v}:Vent,mirror:boolean):Vent{
  if(mirror){
    if(v.face==="back"||v.face==="door"&&s.model==="AE-101")
      return {...v,x:Math.abs(50-v.x)<.001?v.x:100-v.x,z:Math.abs(50-v.x)<.001?100-v.z:v.z};
    return {...v,face:otherFace(v.face)};
  }
  const h=span(s,v.face).height,step=drawings.vents[v.model].pitch+36;
  return {...v,z:pct(v.z*h/100+(v.z>50?-step:step),h)};
}
export type Point=[number,number];
export type Group={face:Face;id:string;name:string;u:number;v:number;a:number;b:number;holes:CabinetHole[];issue:string;review:boolean};
export function lockHoles(k:LockKind,f:Face,u:number,v:number,id:string):CabinetHole[]{
  if(k==="MS813"||k==="MS821")return stockCuts(k,f,u,v,id);
  if(k==="stock"||k==="none")return [];
  return drawings.templates[k].map(({dy,...h},i)=>({...h,face:f,u,v:v+dy,id:id+"/"+i,anchor:"left",anchorV:"bottom"} as CabinetHole));
}
export function ventHoles(row:Vent,u:number,v:number,id:string):CabinetHole[]{
  const {size,pitch}=drawings.vents[row.model],p={face:row.face,u,v,anchor:"left" as const,anchorV:"bottom" as const};
  const pts=[-pitch/2,pitch/2];
  return [{...p,id,type:"rectangle",width:size,height:size},...pts.flatMap(x=>pts.map(z=>({
    ...p,id:id+"/"+x+"/"+z,type:"circle" as const,diameter:row.bore,u:u+x,v:v+z})))];
}
export function layout(s:Spec,p:PanelSettings,sheet:Sheet,manual:CabinetHole[]=[],assembly:Mount[]=[]){
  const lift=sheet.linkage?.settings.lift??0;
  const stockRows=p.lock.kind==="stock"&&sheet.structurePlan?.config.panels&&sheet.structurePlan.config.panels.lock.kind!=="stock"?undefined:sheet.lockPlan;
  const {brace:b,vents}=p,lock=resolved(s,p.lock,stockRows,lift),{width:w,height:h}=panelSize(s);
  const standard=sheet.structurePlan?.doorBraceRule??braceStandard;
  const dual=s.model==="AE-202",profileRule=sheet.structurePlan?.lockBraceRule??sheet.lockBraceRule;
  const auto=(profileRule||!sheet.structurePlan)&&b.seam==null&&b.inset===standard.inset
    ?lockRails(dual,lock.kind,profileRule,standard):undefined;
  const brace=doorBraces(s.height,dual,standard,auto?{...auto,end:b.end}:b,p.braceVariant);
  const {inset,end}=brace,inside=w-brace.seam;
  const faults:string[]=[],groups:Group[]=[],cfg=sheet.linkage?.settings,core=sheet.structurePlan;
  const edge=cfg?.foam?Math.max(18,cfg.inset+cfg.radius):18;
  const braceError=braceFitError(p.braceVariant,s.height,b.end);
  if(!p.braceDisabled&&braceError)faults.push(braceError);
  if(lock.keeper&&s.model!=="AE-202")faults.push("中缝锁扣仅适用于双门");
  if(keepers(s,lock).some(p=>p.engagement<=0))faults.push("锁舌未搭接试装锁扣");
  if(!p.braceDisabled&&(inside-inset<30||!brace.count))faults.push("请减小弯角件边距");
  if(lock.count===2&&lock.top<=lock.bottom)faults.push("上锁应高于下锁");
  const existing=[...manual,...sheet.fixingPlan?.holes??[]];
  const hitsBrace=(x:number,y:number,a:number,b:number,margin=1)=>!p.braceDisabled&&y+b>end-3&&y-b<h-end+3&&
    hitsDoorBrace(p.braceVariant,w,inset,brace.seam,x-a,x+a,margin);
  function check(g:Group){
    const {u,v,a,b,face:f}=g,leaf=f.startsWith("door"),{width,height}=span(s,f);
    const near=(x:number,y:number,l:number,t=l)=>Math.abs(u-x)<a+l+.5&&Math.abs(v-y)<b+t+.5;
    const margin=leaf?edge:12;
    const lockMargin=s.model==="AE-202"&&leaf&&cfg?.foamRule?.meeting?.[f==="door_right"?"rightOpen":"leftOpen"]?18:margin;
    if(Math.min(u-a,v-b,height-v-b)<margin-1e-5||width-u-a<lockMargin-1e-5)return "靠近折边或密封带";
    if((f==="left"||f==="right")&&sheet.fixingPlan?.crossbars?.parts.some(p=>p.supports?.some(
      ([,y,z,,Y,Z])=>s.depth-u+a>y&&s.depth-u-a<Y&&v+b>z&&v-b<Z)))return "与横装侧支承重叠";
    if((f==="left"||f==="right")&&g.id.startsWith("v")){
      const spans=([,y,z,,Y,Z]:number[])=>s.depth-u+a+.5>y&&s.depth-u-a-.5<Y&&v+b+.5>z&&v-b-.5<Z;
      const side=sheet.fixingPlan?.interior?.parts.find(p=>p.position.face===physical(s,f)&&spans(p.bounds));
      if(side)return "与"+side.name+"重叠";
      if(sheet.fixingPlan?.innerDoor?.parts.some(p=>p.kind!=="leaf"&&p.hand===physical(s,f)&&spans(p.bounds)))return "与内门立柱重叠";
    }
    if(g.id.startsWith("v")&&!leaf){
      const vent=vents[Number(g.id.slice(1))],wrap=core?.wrap??1.5;
      const fan=vent?.kit==="filter"?0:Math.min(32,drawings.vents[vent.model].size*.26)+(vent.model===5&&vent.kit==="pair"?8:0);
      if(fan){
        const radius=vent.model===5&&vent.kit==="pair"?a:drawings.vents[vent.model].size/2;
        const lip=core?.folded?core.config.lip:core?.gauge.mount??2.5;
        const [left,base]=core?.origin??[27.5,17.5],right=left+(core?.width??s.width-55),top=base+(core?.height??s.height-35);
        const px=mirrored(s)?s.width-u:u;
        if(f==="back"&&wrap+fan>25&&px+radius>left&&px-radius<right&&v+radius>base&&v-radius<top)
          return "风机与安装板重叠";
        if(f!=="back"&&wrap+fan>(physical(s,f)==="left"?left:s.width-right)&&u-radius<25+lip&&u+radius>25&&v+radius>base&&v-radius<top)return "风机与安装板或折边重叠";
      }
    }
    if(leaf&&hitsBrace(u,v,a,b))return "与弯角件重叠";
    if(f==="back"&&(core?.studs.some(([x,y])=>near(mirrored(s)?s.width-x:x,y,6))||[20,s.width-20].some(x=>[20,s.height-20].some(y=>near(x,y,9.1)))))return "与原孔或螺柱重叠";
    if(core&&groundPoints(core).some(([face,y,z])=>face===f&&near(s.depth-y,z,5)))return "与接地焊点重叠";
    if(leaf&&(g.id[0]==="v"||lock.kind in drawings.templates))for(const m of assembly){
      if(m.profile!=="box"||m.hand!==((f==="door_right"||mirrored(s))?"right":"left"))continue;
      if(near(m.hand==="right"?w-m.x:m.x,m.y,m.w/2+.5,m.h/2+.5))return "与"+m.material.name+"重叠";
    }
    if(f===mainFace(s)&&g.id.startsWith("v")){
      if(sheet.lockPlan?.some(k=>hitsRodEnd(sheet,k,u-a,v-b,u+a,v+b)))return "与锁杆端头重叠";
      if(lock.kind==="MS821"&&Math.abs(u-w+lock.edge)<a+12)return "与锁杆重叠";
      if(groups.some(p=>p.id.startsWith("l")&&near(p.u,p.v,19,lock.kind==="MS821"?62:19)))return "与门锁重叠";
    }
    for(const c of existing){
      const size=bounds(c);
      if(c.face===f&&near(c.u,c.v,size.a,size.b))return "与孔 "+c.id+" 重叠";
    }
    if(groups.some(x=>x.face===f&&near(x.u,x.v,x.a+.5,x.b+.5)))return "与其他孔组重叠";
    return "";
  }
  function add(g:Group){
    g.issue||=check(g);
    if(g.issue)faults.push(g.name+" · "+g.issue);
    groups.push(g);
  }
  const k=lock.kind;
  const drive=transmission(lock,h);
  if(drive){
    const lo=drive.lower.end,hi=drive.upper.end;
    const msg=check({id:"drive",name:"MS830",face:mainFace(s),u:w-lock.edge,v:(hi+lo)/2,
      a:drawings.gear.reach,b:(hi-lo)/2,holes:[],issue:"",review:false});
    if(msg)faults.push("MS830 传动 · "+msg);
    for(const [title,rod] of [["上",drive.upper],["下",drive.lower]] as const)
      if(rod.length<lock.drive!.guide+48||lock.drive!.guide<drive.stroke+8)faults.push("MS830 "+title+"杆导向座行程不足");
  }
  if(k!=="none")for(let i=0;i<lock.count;i++){
    const face=mainFace(s),u=w-lock.edge,v=h*(i?lock.bottom:lock.top)/100+(k==="MS821"?lift:0),id="l"+i;
    const stockRow=p.lock.kind==="stock"?stockRows?.[i]:undefined;
    const cuts=stockRow?.holes??lockHoles(k,face,u,v,id),special=k in drawings.templates;
    const a=k==="MS813"?10.6:k==="MS821"?9.25:k==="MS713-C"?13.5:10.05;
    const big=k==="MS821",small=k==="MS813";
    const frame=small&&s.model==="AE-202"&&(stockRow?!!stockRow.frame:lock.count===2&&!lock.keeper);
    const endGap=i?v:h-v;
    const issue=!p.braceDisabled&&(big||small)&&braceLockOverlap(p.braceVariant,lock.edge,brace.seam,big)?"与弯角件重叠":
      small&&(frame?(endGap<41||endGap>=63):s.model==="AE-101"?(lock.edge<41.5||lock.edge>=63.5):lock.edge>=54)?"请核对锁舌搭接":"";
    add({id,face,u,v:v-(k==="MS830"?32:k==="MS713-C"?27.5:0),a,b:small?17.5:big?58.5:k==="MS830"?92:k==="MS713-C"?42.5:10.05,
      name:lock.count===2?(i?"下锁":"上锁"):k,holes:lock.cut?cuts:[],issue,review:lock.cut&&(special||small&&s.model==="AE-202")});
  }
  vents.forEach((r,i)=>{
    const f=span(s,r.face),u=f.width*r.x/100,v=f.height*r.z/100,id="v"+i,t=drawings.vents[r.model],a=t.pitch/2+5;
    if(drive&&r.face===mainFace(s)&&Math.abs(u-w+lock.edge)<a+drawings.gear.reach+.5&&v+a>drive.lower.end-.5&&v-a<drive.upper.end+.5)
      faults.push("通风件 "+(i+1)+" 与 MS830 传动重叠");
    add({id,face:r.face,u,v,a,b:a,name:t.name+" · "+(i+1),issue:r.face==="door_right"&&s.model!=="AE-202"?"请重选门板":"",
      holes:r.cut?ventHoles(r,u,v,id):[],review:r.cut&&(r.model===2||r.model===5)});
  });
  for(const hole of manual)if(hole.face.startsWith("door")&&(p.braceVariant||b.end!==30||inset!==31||brace.seam!==(dual?66:31))){
    const size=bounds(hole);
    if(hitsBrace(hole.u,hole.v,size.a,size.b,p.braceVariant?2:1))faults.push("弯角件与已有孔 "+hole.id+" 重叠");
  }
  return {lock,drive,groups,brace,faults,lift:k==="MS821"?lift:0,holes:groups.flatMap(g=>g.holes)};
}
export function move(s:Spec,p:PanelSettings,lock:Lock,id:string,dx:number,dz:number):PanelSettings{
  const i=Number(id.slice(1)),h=s.height-6;
  if(id[0]==="b"){
    const dual=s.model==="AE-202",r=s.structure?.doorBraceRule??braceStandard;
    const pos=p.brace.seam==null&&p.brace.inset===r.inset&&s.structure?.lockBraceRule
      ?lockRails(dual,lock.kind,s.structure.lockBraceRule,r) : undefined;
    const {inset,seam}=doorBraces(s.height,dual,r,pos??p.brace);
    const clamp=(value:number)=>mm(Math.max(26,Math.min(500,value)));
    return {...p,brace:{...p.brace,...dx?{inset:i?inset:clamp(inset+dx),seam:i?clamp(seam-dx):seam}:{},
      end:p.braceVariant?p.brace.end:mm(Math.max(20,Math.min(500,p.brace.end+dz)))}};
  }
  if(id[0]==="l"){
    const key=i?"bottom":"top",y=pct(lock[key]*h/100+dz,h);
    const change={...lock,[key]:y,edge:mm(Math.max(0,lock.edge-dx))};
    if(lock.sync&&lock.count===2)change[i?"top":"bottom"]=100-y;
    return {...p,lock:change};
  }
  return {...p,vents:p.vents.map((v,j)=>{
    if(i!==j)return v;
    const f=span(s,v.face);
    return {...v,x:pct(v.x*f.width/100+dx,f.width),z:pct(v.z*f.height/100+dz,f.height)};
  })};
}
