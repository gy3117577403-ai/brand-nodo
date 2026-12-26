import {physical} from "./panel-layout";
import {hitsDoorBrace} from "./door-brace";
import {hitsRodEnd} from "./ae-linkage";
import profile from "./ae-linkage.json" with {type:"json"};
import {mm} from "./ae-linkage";
import {baseRule,eligible,initialRule,panelSize,pose,positionRule,type Hand,type Mount,type Rule,type Size,type Spec} from "./fitting-layout";
import {outlineDistance} from "./engineering-hole-placement";
import {inner,innerAvailable,innerMount,innerSteps,previewInner,postRuleOf,initialInner,linkedPost,pairedLift,type InnerConfig,type InnerPlan} from "./inner-door-layout";
import type {PriceRecord} from "./price-library-api";
import type {CabinetHole} from "./engineering-api";
import type {Sheet,Step} from "./bom-data";

export const fixture=profile.fastening;
export const a4="FJ.A4",a3="JN-ATT-010";
export const locateOnly=(code:string,version:number)=>
  code===fixture.locateOnly.code&&version===fixture.locateOnly.version;
export type Code=keyof typeof fixture.patterns;
export const isBox=(code:string):code is Code=>code===a4||code===a3;
export const label=(code:string)=>code===a4?"A4":"A3";
export type Mode="locate"|"screw"|"weld";
export type View="whole"|"detail"|"explode"|"points";
export type Ground={side:"auto"|Hand;edge:number;bottom:number;length:number};
export type Option={id:string;index:number;version:number;mode:Mode;count:number;dx:number;dy:number;bore:number;rule:Rule};
export type Config={mark:boolean;ground:Ground;boxes:Option[];approved?:string;access?:number};
export type Point={face:"door"|"door_right";u:number;v:number};
export type Contact={marks?:{face:Hand;depth:number;v:number}[];x:number;y:number;length:number;issue:string};
export type Plan={config:Config;boxes:{code:Code;option:Option;issue:string;points:Point[];reused?:string[]}[];ground:Contact|null;
  kits:{name:string;unit:string;perUnit:number}[];issues:string[];holes:CabinetHole[];marks:Point[];pending:boolean;check:string};
export type DraftPoints={cfg:Config;inner?:InnerConfig;selected:number};
export type Mounted={mount:Mount;option:Option;points:Point[];issue:string;index:number};
export type Preview={inner?:InnerPlan;ground?:Contact;boxes:Mounted[];mounts:Mount[];holes:CabinetHole[];issues:string[]};
export const blank:Config={mark:false,ground:{...fixture.ground,side:"auto"},boxes:[]};
export function boxRecord(r:PriceRecord,s:Spec){
  return isBox(r.code)&&r.code===r.modelCode&&r.fitting?.template==="box"&&!!r.fitting.size&&!!r.meshUrl&&r.selectable!==false&&
    r.applicable!==false&&r.targets?.some(t=>[s.model,"AE","*"].includes(t))&&eligible(baseRule(s,r.fitting.rules,0)!,s);
}
export function option(s:Spec,r:PriceRecord,index:number,rule?:Rule):Option{
  const pattern=fixture.patterns[r.code as Code];
  const base=rule??baseRule(s,r.fitting?.rules??{},index)??initialRule("box");
  return {id:r.id,index,version:r.version!,mode:"locate",...pattern,count:fixture.count,bore:fixture.bore,
    rule:{...base,side:"inside"}};
}
export function startState(sheet?:Sheet,current?:Mount):DraftPoints{
  const saved=sheet?.structurePlan?.fastening;
  const boxes=saved?.boxes.map(b=>b.option)??[];
  const selected=current?.inner?-1:Math.max(0,boxes.findIndex(o=>o.id===current?.material.id&&o.index===current?.index));
  const door=sheet?.fixingPlan?.innerDoor?.config;
  const inner=sheet&&door&&pairedLift(sheet)?initialInner({hinge:door.hand},sheet.fixingPlan?.settings?.innerDoor,postRuleOf(sheet)):door;
  return {cfg:{...(saved?.config??blank),boxes},inner,selected:boxes.length?selected:-1};
}
export function replaceBox(state:DraftPoints,i:number,update:Partial<Option>):DraftPoints{
  const boxes=state.cfg.boxes.map((b,j)=>j===i?{...b,...update}:b);
  return {...state,selected:i,cfg:{...state.cfg,boxes}};
}
export function removeBox(state:DraftPoints,i:number):DraftPoints{
  const old=state.cfg.boxes[i];
  const boxes=state.cfg.boxes.filter((_,j)=>j!==i).map(b=>b.id===old.id&&b.index>old.index?{...b,index:b.index-1}:b);
  return {...state,cfg:{...state.cfg,boxes},selected:Math.min(i,boxes.length-1)};
}
export function addBox(state:DraftPoints,s:Spec,r:PriceRecord,copy?:Option):DraftPoints{
  const {boxes}=state.cfg;
  const index=boxes.filter(b=>b.id===r.id).length;
  if(index>=12)return state;
  const b=copy?{...copy,index}:option(s,r,index);
  const rule={...b.rule};
  if(boxes.length){
    const same=boxes.filter(x=>s.model==="AE-101"||x.rule.face===rule.face);
    if(s.model==="AE-202"&&same.length>boxes.length/2)rule.face=rule.face==="left"?"right":"left";
    else if(same.length){
      const other=copy??same[same.length-1];
      rule.vertical=other.rule.vertical==="top"?"bottom":"top";rule.y=60;
    }
  }
  return {...state,selected:boxes.length,cfg:{...state.cfg,boxes:[...boxes,{...b,rule}]}};
}
export function pointSteps(sheet:Sheet,records:PriceRecord[],d:DraftPoints):Step[]{
  const list:Step[]=!!sheet.fixingPlan?.innerDoor!==!!d.inner?innerSteps(sheet,records,!!d.inner):[];
  const before=sheet.rows.filter(r=>!r.depth&&isBox(r.code));
  for(const id of new Set([...before.map(r=>r.id),...d.cfg.boxes.map(o=>o.id)])){
    const n=d.cfg.boxes.filter(o=>o.id===id).length;
    const prev=before.find(r=>r.id===id)?.perUnit??0;
    if(prev===n)continue;
    list.push(n?{type:prev?"quantity":"add",id,qty:n}:{type:"remove",id});
  }
  return list;
}
export function contact(plan:InnerPlan,g:Ground,s:Spec):Contact{
  const {width:w,height:h,config}=plan;
  const left=(g.side==="auto"?config.hand:g.side)==="left";
  const x=mm(left?g.edge:w-g.edge),y=g.bottom;
  const cuts=plan.parts.find(p=>p.kind==="leaf")?.cuts??[];
  const issue=config.recess+plan.gauge+g.length>s.depth-27.5?"接地螺柱靠近安装板":
    Math.min(x,y,w-x,h-y)<10?"接地螺柱靠近内门折边":
    cuts.some(c=>outlineDistance(c,{x:c.u,y:c.v},{x,y})<=7)?"接地螺柱与内门开孔重叠":
    plan.parts.some(p=>p.kind!=="leaf"&&config.recess+plan.gauge+g.length>p.bounds[1]&&
      x+inner.edge+5>p.bounds[0]&&x+inner.edge-5<p.bounds[3])?"接地螺柱与立柱重叠":"";
  return {x,y,length:g.length,issue};
}
export function pattern(s:Spec,m:Mount,o:Option):Point[]{
  const {width}=panelSize(s),right=m.hand==="right",points:Point[]=[];
  for(const a of [-o.dx/2,o.dx/2])for(const t of o.count===2?[o.dy/2]:[o.dy/2,-o.dy/2]){
    const [x,y]=[[a,t],[-t,a],[-a,-t],[t,-a]][m.rotation];
    points.push({face:s.model==="AE-202"&&right?"door_right":"door",u:mm(right?width-m.x-x:m.x+x),v:mm(m.y+y)});
  }
  return points;
}
export function moveBox(s:Spec,m:Mount,x:number,y:number,snap=true){
  const {width,height}=panelSize(s);
  const limit=(t:number,span:number,size:number)=>snap&&Math.abs(t-span/2)<6?span/2:
    Math.max(size/2,Math.min(span-size/2,mm(t)));
  return positionRule(s,m,limit(x,width,m.w),limit(y,height,m.h));
}
export function preview(s:Spec,d:DraftPoints,sheet:Sheet,records:PriceRecord[],manual:CabinetHole[]):Preview{
  const mounts:Mount[]=[],boxes:Mounted[]=[],holes:CabinetHole[]=[],issues:string[]=[];
  const door=d.inner&&s.model==="AE-101"?previewInner(s,linkedPost(d.inner,sheet),records.filter(innerAvailable),
    sheet.fixingPlan?.innerDoor,sheet.fixingPlan?.interior,postRuleOf(sheet)):undefined;
  const ground=door&&contact(door,d.cfg.ground,s);
  if(door){
    issues.push(...door.issues);
    for(const p of door.parts){
      if(p.kind==="leaf")continue;
      const [,y,z,,end,top]=p.bounds;
      const vent=sheet.structurePlan?.panels?.groups.find(g=>g.face===physical(s,p.hand)&&g.bounds[0]<s.depth-y&&
        g.bounds[2]>s.depth-end&&g.bounds[1]<top&&g.bounds[3]>z);
      if(vent){p.issue="内门立柱与"+vent.name+"重叠";issues.push(p.issue);}
    }
    if(ground?.issue)issues.push(ground.issue);
    for(const part of door.parts){
      if(door.fits)mounts.push(innerMount(part.kind==="leaf"?{...part,ground}:part,records.find(r=>r.id===part.item)!));
    }
  }
  const {width,height}=panelSize(s),panels=sheet.structurePlan?.panels,foam=sheet.linkage?.settings;
  const inset=panels?.brace.inset??31;
  const margin=Math.max(18,foam?.foam?foam.inset+foam.radius:0);
  const sameFace=(f:string,hand:Hand)=>f===(s.model==="AE-202"&&hand==="right"?"door_right":"door");
  d.cfg.boxes.forEach((o,index)=>{
    const record=records.find(r=>r.id===o.id&&r.version===o.version);
    const fit=record?.fitting;
    if(!record||!fit?.size){issues.push("请核对资料盒模型版本");return;}
    const fixed=locateOnly(record.code,o.version),pitch=fixture.patterns[a4];
    const invalid=fixed&&(o.mode!=="locate"||o.count!==fixture.count||o.dx!==pitch.dx||o.dy!==pitch.dy);
    // Keep a stale draft selectable so the user can reset it. Never preview its drill or hardware.
    if(invalid)o={...o,...pitch,count:fixture.count,mode:"locate"};
    const m=pose(s,record,fit.size,o.rule,o.index);
    const u=m.hand==="right"?width-m.x:m.x,v=m.y;
    const a=u-m.w/2,b=v-m.h/2,c=u+m.w/2,e=v+m.h/2;
    const hit=(x:number,y:number,w:number,h:number)=>a<x+w/2+.5&&c>x-w/2-.5&&b<y+h/2+.5&&e>y-h/2-.5;
    const bore=o.mode==="screw"?o.bore:6;
    const g=panels?.groups.find(t=>sameFace(t.face,m.hand)&&a<t.bounds[2]+1&&c>t.bounds[0]-1&&b<t.bounds[3]+1&&e>t.bounds[1]-1);
    const hole=manual.find(t=>sameFace(t.face,m.hand)&&hit(t.u,t.v,t.type==="circle"?t.diameter:t.width,t.type==="circle"?t.diameter:t.height));
    const lockMargin=s.model==="AE-202"&&foam?.foamRule?.meeting?.[m.hand==="right"?"rightOpen":"leftOpen"]?18:margin;
    const issue=m.issue||(invalid?"仅支持原图四点定位，请恢复试装位置和点距":
      !eligible(o.rule,s)?"安装规则不适用":
      Math.min(a,b,height-e)<margin||width-c<lockMargin?"靠近折边或密封带":
      !panels?.config.braceDisabled&&hitsDoorBrace(panels?.config.braceVariant,width,inset,
        panels?.brace.seam??inset+(s.model==="AE-202"?35:0),a,c)&&b<height-(panels?.brace.end??30)&&e>(panels?.brace.end??30)?"与门内弯角件重叠":
      o.dx+bore>m.size[0]||o.dy+bore>m.size[1]||Math.min(o.dx,o.dy)<=bore?"固定点超出盒体或间距不足":
      g?"与"+g.name+"重叠":hole?"与已有孔 "+hole.id+" 重叠":
      sheet.lockPlan?.some(k=>k.hand===m.hand&&(hitsRodEnd(sheet,k,a,b,c,e)||hit(k.u,k.y,38,k.kind==="MS821"?124:38)||k.kind==="MS821"&&a<k.u+12&&c>k.u-12))?"与门锁或锁杆重叠":
      m.size[2]+(s.gauge??2)>s.depth-27.5?"与安装板重叠":
      door&&m.size[2]+(s.gauge??2)>door.config.recess-profile.controls.jointFit.clearance?"与内门间隙不足，请增加内门进深":"");
    mounts.push(m);
    boxes.push({index,mount:m,option:o,issue,points:pattern(s,m,o)});
  });
  for(const b of boxes){
    const m=b.mount;
    if(boxes.some(({mount:n})=>n!==m&&m.hand===n.hand&&Math.abs(m.x-n.x)<(m.w+n.w)/2+.5&&Math.abs(m.y-n.y)<(m.h+n.h)/2+.5))
      b.issue="与其他资料盒重叠";
    m.issue=b.issue;
    m.fastening=b.option;
    if(b.issue)issues.push(label(m.material.code)+" · "+b.issue);
    else if(b.option.mode==="screw")b.points.forEach((p,i)=>holes.push({...p,id:"preview-"+b.index+"-"+i,
      type:"circle",diameter:b.option.bore,anchor:"left",anchorV:"bottom"}));
  }
  return {inner:door,ground,boxes,mounts,issues,holes:issues.length?[]:holes};
}
export {initialInner} from "./inner-door-layout";
