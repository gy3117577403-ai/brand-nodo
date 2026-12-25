import profile from "./ae-linkage.json" with {type:"json"};
import {mm} from "./ae-linkage";
import {initialRule,trialId,type Spec,type Size,type Mount} from "./fitting-layout";
import type {FixingPlan} from "./fixing-layout";
import type {Sheet,Step} from "./bom-data";
import {overlapsBounds,postSections,type Bounds} from "./inner-door-layout";
import type {PriceRecord} from "./price-library-api";

export const cross=profile.crossbars;
export const crossCodes=[cross.panel,cross.bracket];
export const crossName=(code:string)=>code===cross.panel?"1U 面板":"凹凸支架 1";
export const crossShape=(code:string)=>code===cross.panel?cross.panelShape:cross.bracketShape;
export const crossModel=(m:PriceRecord)=>crossCodes.includes(m.code)&&m.modelCode===m.code&&m.version===1&&!m.fitting?.revision;
export const crossAvailable=(m:PriceRecord,s:Spec)=>crossModel(m)&&m.selectable!==false&&!!m.meshUrl&&m.applicable!==false&&
  !!m.targets?.some(t=>[s.model,"AE","*"].includes(t));

// Centre of each 8 x 5 slot on the common seating plane, in cabinet coordinates.
export function crossPoints(x:number,y:number,z:number):Size[]{
  return [-1,1].flatMap(a=>[-1,1].map(b=>[mm(x+a*cross.pitchX/2),mm(y),mm(z+b*cross.pitchZ/2)] as Size));
}

export type CrossPosition={lift:number;offset:number;support?:number};
export type CrossSettings=Record<string,CrossPosition[]>;
export type CrossEntry={id:string;code:string;position:CrossPosition};
export type CrossPart={item:string;code:string;index:number;name:string;position:CrossPosition;centre:Size;
  size:Size;bounds:Bounds;supports?:Bounds[];points:Size[];gauge:number;issue:string};
export type CrossLimits={left:number;right:number;front:number;rear:number;bottom:number;top:number};
export type CrossPlan={version:number;limits:CrossLimits;parts:CrossPart[];kits?:{name:string;perUnit:number;unit:string}[];issues:string[]};
export type CrossMode="cabinet"|"front"|"side"|"points";
export const crossLabel=(p:CrossPart)=>"高 "+p.centre[2]+" · 距前 "+p.centre[1]+" mm"+(p.position.support?" · 回边 "+p.position.support:"");
export const depthCentre=(limits:CrossLimits)=>(limits.front+limits.rear)/2;
export function crossMount(p:CrossPart,material:PriceRecord,id=trialId(p.item,p.index)):Mount{
  return {id,material,hardware:"crossbar",crossbar:p,index:p.index,profile:"panel",rule:initialRule("panel"),
    size:p.size,x:p.centre[0],y:p.centre[2],w:p.size[0],h:p.size[1],rotation:0,hand:"left",issue:p.issue};
}
function conflict(box:Bounds,env:CrossLimits,other?:FixingPlan){
  const [x,y,z,r,b,t]=box;
  if(x<env.left||r>env.right)return "柜内净宽不足 498 mm";
  if(z<env.bottom||t>env.top)return "排高超出柜内空间";
  if(y<env.front||b>env.rear)return "进深超出前框与安装板之间的空间";
  for(const p of other?.interior?.parts??[])if(overlapsBounds(box,p.bounds))return "与"+p.name+"重叠";
  for(const p of other?.innerDoor?.parts??[]){
    if(postSections(p).some(b=>overlapsBounds(box,b)))return p.kind==="leaf"?"与内门板重叠":"与内门立柱重叠";
    if(p.kind==="leaf"&&b<=p.bounds[1]&&t>p.bounds[2]&&z<p.bounds[5])return "挡住内门开合，请向柜内移动";
  }
  return "";
}

export function planCrossbars(s:Spec,entries:CrossEntry[],other?:FixingPlan):CrossPlan{
  const wrap=other?.wrap??s.frameGauge??1.5;
  const limits=other?.crossbars?.limits??{left:wrap,right:mm(s.width-wrap),bottom:s.frameGauge??1.5,
    top:mm(s.height-(other?.top??s.frameGauge??1.5)),front:cross.front,rear:mm(s.depth-cross.rear)};
  const counts:Record<string,number>={},parts:CrossPart[]=[];
  const a=cross.width/2,b=cross.height/2;
  for(const {id,code,position} of entries){
    const form=crossShape(code),i=counts[code]??0;
    counts[code]=i+1;
    const x=mm(s.width/2),y=mm(depthCentre(limits)+position.offset),z=mm(s.height/2+position.lift);
    const bounds=[x-a,y+form.min-form.ear,z-b,x+a,y+form.max-form.ear,z+b].map(mm) as Bounds;
    let issue=i>=cross.limit?"同款每台最多 12 件":conflict(bounds,limits,other);
    let supports:Bounds[]|undefined;
    if(position.support){
      const half=cross.pitchX/2-8;
      supports=[[wrap,x-half],[x+half,s.width-wrap]].map(([u,v])=>
        [u,y,z-24,v,y+position.support!,z+24].map(mm) as Bounds);
      for(const seat of supports)issue||=conflict(seat,limits,other);
      if(x-a-wrap<4)issue||="侧支承折边空间不足";
    }
    for(const q of parts)if(Math.abs(q.centre[2]-z)<cross.height-.001){
      q.issue||="同排只能安装一件，请拉开排距";
      issue||="同排只能安装一件，请拉开排距";
    }
    parts.push({item:id,code,index:i,name:crossName(code),position,centre:[x,y,z],points:crossPoints(x,y,z),
      bounds,...(supports?{supports}:{}),size:[cross.width,cross.height,mm(form.max-form.min)],gauge:form.gauge,issue});
  }
  return {version:1,parts,limits,issues:parts.filter(p=>p.issue).map(p=>p.name+" · "+p.issue)};
}

export function moveCrossbar(p:CrossPart,plan:CrossPlan,s:Spec,up:number,along:number,snap:boolean){
  const form=crossShape(p.code),env=plan.limits;
  const clamp=(v:number,lo:number,hi:number)=>mm(lo>hi?0:Math.min(hi,Math.max(lo,v)));
  const h=s.height/2-cross.height/2;
  const mid=depthCentre(env);
  let lift=clamp(up,env.bottom-h,env.top-s.height+h);
  let offset=clamp(along,env.front-mid+form.ear-form.min,env.rear-mid+form.ear-form.max);
  let hint="";
  if(snap){
    const others=plan.parts.filter(q=>q.item!==p.item);
    if(Math.abs(lift-p.position.lift)>.005){
      const targets=[0,...others.flatMap(q=>[q.position.lift+cross.spacing,q.position.lift-cross.spacing])];
      const v=targets.sort((a,b)=>Math.abs(a-lift)-Math.abs(b-lift))[0];
      if(Math.abs(v-lift)<=5&&v>=env.bottom-h&&v<=env.top-s.height+h){lift=mm(v);hint=v?"排距 "+cross.spacing+" mm":"柜高居中";}
    }
    if(Math.abs(offset-p.position.offset)>.005){
      const v=[0,...others.map(q=>q.position.offset)].sort((a,b)=>Math.abs(a-offset)-Math.abs(b-offset))[0];
      if(Math.abs(v-offset)<=4&&v+mid+form.min-form.ear>=env.front&&v+mid+form.max-form.ear<=env.rear){
        offset=v;hint=v?"已对齐安装面":"净深居中";
      }
    }
  }
  return {position:{...p.position,lift,offset},hint};
}

export function crossSettings(entries:CrossEntry[],prior:CrossSettings={},sample?:CrossEntry[]):CrossSettings{
  const settings={...prior};
  const offsets=(list:CrossEntry[],code:string)=>list.filter(e=>e.code===code).map(e=>e.position);
  for(const code of crossCodes){
    const group=offsets(entries,code);
    if(sample&&(!group.length||JSON.stringify(group)===JSON.stringify(offsets(sample,code))))continue;
    if(!group.length)delete settings[code];
    else settings[code]=group;
  }
  return settings;
}

// Keep the two library items and their price histories distinct, even when replacing the only row.
export function crossSteps(sheet:Sheet,records:PriceRecord[],entries:CrossEntry[]):Step[]{
  const steps:Step[]=[];
  for(const code of crossCodes){
    const row=sheet.rows.find(r=>!r.depth&&r.code===code&&r.modelVersion===1&&r.modelCode===code&&!r.fitting?.revision);
    const qty=entries.filter(e=>e.code===code).length;
    if(qty===(row?.perUnit??0))continue;
    const id=row?.id??records.find(m=>m.code===code&&crossModel(m))?.id;
    if(!id)throw new Error("请检查物料的适用柜型和模型版次");
    const reason="面板与支架 · "+crossName(code);
    const removed=!row&&Object.entries(sheet.edits).find(([,edit])=>edit.type==="remove"&&edit.id===id);
    if(removed)steps.push({type:"restore",id:removed[0],reason});
    steps.push({type:!qty?"remove":row||removed?"quantity":"add",id,qty,reason});
  }
  return steps;
}

// Only a newly added row can search for a free height. A copy retains the seating depth.
export function newCrossPosition(s:Spec,plan:CrossPlan,code:string,seed:CrossPosition,copy=false){
  const {bottom,top}=plan.limits,mid=s.height/2;
  const lifts=[seed.lift];
  for(let i=1;i<=plan.parts.length+1;i++){
    lifts.push(seed.lift-i*cross.spacing,seed.lift+i*cross.spacing);
  }
  const neighbours=plan.parts.flatMap(p=>[p.position.lift-cross.height,p.position.lift+cross.height]);
  lifts.push(...neighbours.sort((a,b)=>Math.abs(a-seed.lift)-Math.abs(b-seed.lift)),0);
  const valid=(v:number)=>mid+v-cross.height/2>=bottom&&mid+v+cross.height/2<=top&&
    plan.parts.every(p=>Math.abs(p.position.lift-v)>=cross.height-.001);
  const lift=lifts.find(valid);
  if(lift===undefined)return;
  const pos={...seed,lift:mm(lift),offset:seed.offset};
  if(copy)return pos;
  const form=crossShape(code),d=depthCentre(plan.limits),{front,rear}=plan.limits;
  const lo=front-d+form.ear-form.min,hi=rear-d+form.ear-form.max;
  return {...pos,offset:lo>hi?0:mm(Math.max(lo,Math.min(hi,pos.offset)))};
}
