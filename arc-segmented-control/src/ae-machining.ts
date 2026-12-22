import type {CabinetDraft,CabinetHole} from "./engineering-api";
import type {Sheet} from "./bom-data";
import {sameOpening} from "./engineering-hole-placement";
import {getSpec} from "./fitting-layout";
import {stockCuts} from "./lock-pattern";
import {drawings,lockHoles,ventHoles,pct,span} from "./panel-layout";
import {defaultOutfit,outfitNames} from "./outfit-layout";
import {trialFixings} from "./fixing-layout";
import {mm} from "./ae-linkage";
import {locateOnly} from "./fastening-layout";

type Shift={u:number;v:number;refs:string[]};
export type Operation={on:boolean;shift?:Shift};
export type CutGroup={id:string;face:string;name:string;holes:CabinetHole[];on:boolean;note?:string;requiresChoice?:boolean;native?:number;
  align?:boolean;apply:(d:CabinetDraft,on:boolean,shift?:Shift)=>void};
const eq=(a:CabinetHole,b:CabinetHole)=>a.face===b.face&&sameOpening(a,b,1e-5);
export const existing=(holes:CabinetHole[],manual:CabinetHole[])=>holes.flatMap(a=>manual.filter(b=>eq(a,b)).map(b=>b.id));
export function translations(holes:CabinetHole[],manual:CabinetHole[]){
  const a=holes[0],matches:Shift[]=[];
  if(!a)return matches;
  for(const h of manual){
    if(!eq({...a,u:h.u,v:h.v},h)||eq(a,h))continue;
    const u=h.u-a.u,v=h.v-a.v;
    const refs=existing(shifted(holes,{u,v,refs:[]}),manual);
    if(new Set(refs).size===holes.length)matches.push({u,v,refs});
  }
  return matches.sort((a,b)=>Math.hypot(a.u,a.v)-Math.hypot(b.u,b.v));
}
export const shifted=(holes:CabinetHole[],s?:Shift)=>s?holes.map(h=>({...h,u:h.u+s.u,v:h.v+s.v})):holes;
export function groupsFor(draft:CabinetDraft,s:Sheet){
  const spec=getSpec(draft),f=s.fixingPlan,c=s.structurePlan,p=c?.panels,groups:CutGroup[]=[];
  const locked=(id:string)=>draft.positionPins?.includes(id);
  function fix(d:CabinetDraft){return d.fixingSettings??=structuredClone(f?.settings??trialFixings());}
  function core(d:CabinetDraft){return fix(d).structure??=structuredClone(c!.config);}
  function panel(d:CabinetDraft){
    const cfg=core(d).panels??=structuredClone(p!.config);
    delete cfg.approved;
    return cfg;
  }
  for(const [i,g] of (s.lockPlan??[]).entries()){
    if(!g.rule)continue;
    const holes=stockCuts(g.kind,g.face,g.u,g.y,g.id,g.rule.allowance);
    groups.push({id:g.id,name:g.kind+((s.lockPlan?.length??0)>1?(i?" 下锁":" 上锁"):" 门锁"),on:g.rule.cut!==false,
      face:g.face,holes,align:!locked(g.id),note:locked(g.id)?"位置已锁定":undefined,
      apply(d,on,shift){
        const lift=g.kind==="MS821"?s.linkage?.settings.lift??0:0;
        const rule={...g.rule,cut:on};
        if(shift)Object.assign(rule,{across:"latch",x:mm(g.edge-shift.u),vertical:"bottom",y:mm(g.y+shift.v-lift)});
        (d.lockRules??={})[g.id]={rule};
      }});
  }
  if(p){
    const l=p.config.lock,art=p.groups.length-p.config.vents.length;
    if(art>0&&["MS705","MS713-C","MS830"].includes(l.kind)){
      const a=p.groups[0],[u,v]=a.at;
      groups.push({id:"diagram",name:l.kind,face:a.face,on:l.cut,holes:lockHoles(l.kind,a.face,u,v,"diagram"),
        align:!locked("diagram"),apply(d,on,shift){
          const lock=panel(d).lock;lock.cut=on;
          if(shift){lock.edge=mm(l.edge-shift.u);lock.top=pct(v+shift.v,spec.height-6);}
        }});
    }
    p.config.vents.forEach((row,i)=>{
      const g=p.groups[art+i],id="panel/v"+i;
      if(!g)return;
      const [u,v]=g.at,blocked=row.model===5&&row.kit==="filter";
      groups.push({id,name:drawings.vents[row.model].name+" · "+(i+1),face:row.face,on:row.cut,
        note:blocked?"单独滤网不加工":undefined,holes:blocked?[]:ventHoles(row,u,v,id),align:!locked(id),
        apply(d,on,shift){
          const cfg=panel(d).vents[i],size=span(spec,row.face);cfg.cut=on;
          if(shift){cfg.x=pct(u+shift.u,size.width);cfg.z=pct(v+shift.v,size.height);}
        }});
    });
  }
  const anchor={anchor:"left" as const,anchorV:"bottom" as const};
  function circle(face:string,t:{u:number;v:number},diameter:number,id:string):CabinetHole{
    return {...anchor,face,id,u:t.u,v:t.v,type:"circle",diameter};
  }
  for(const k of ["wall","ring"] as const){
    const points=f?.stations.filter(a=>a.kind===k)??[];
    if(!points.length)continue;
    groups.push({id:k,face:points[0].face,name:k==="wall"?"壁挂件":"吊环及加强板",on:!!f?.settings[k].drill,
      holes:points.filter(x=>x.source!=="native").map((a,i)=>circle(a.face,a,a.diameter,k+i)),
      native:points.filter(x=>x.source==="native").length,apply(d,on){fix(d)[k].drill=on;}});
  }
  for(const group of f?.outfit?.parts??[]){
    const k=group.kind;
    if(k==="cover"||!group.points?.length)continue;
    groups.push({id:k,face:group.face,name:outfitNames[k],on:!!f?.settings.outfit?.[k].drill,
      holes:group.points.map((a,i)=>circle(group.face,a,a.diameter,k+i)),apply(d,on){
        const cfg:typeof defaultOutfit & {approved?:string}=fix(d).outfit??=structuredClone(defaultOutfit);cfg[k].drill=on;delete cfg.approved;
      }});
  }
  const e=c?.entry;
  if(e?.plates.length&&!e.standard){
    const face="bottom",holes:CabinetHole[]=[];
    e.plates.forEach((a,i)=>{
      const item=e.config.plates[i];
      holes.push({...anchor,face,id:"entry"+i,type:"rectangle",u:a.u,v:a.v,width:a.clearWidth,height:a.clearDepth});
      if(!item.stud)a.points.forEach((t,j)=>holes.push(circle(face,t,item.bore,"bolt"+i+"/"+j)));
    });
    groups.push({id:"entry",name:"进线板与固定点",on:e.config.cut,face,holes,
      apply(d,on){core(d).entry={...e.config,cut:on,approved:undefined};}});
  }
  const b=c?.fastening;
  b?.boxes.forEach(({points,option:o,code},i)=>{
    const weld=o.mode==="weld",id=o.id+"/"+o.index;
    if(!points.length||locateOnly(code,o.version))return;
    groups.push({id,face:points[0].face,name:(code==="FJ.A4"?"A4":"A3")+" 资料盒 "+(i+1),on:o.mode==="screw",
      requiresChoice:o.mode==="locate",note:weld?"种焊不打孔":o.mode==="locate"?"改用螺钉固定 Ø"+o.bore+" · 需核对":undefined,
      holes:weld?[]:points.map((t,j)=>circle(t.face,t,o.bore,id+"/"+j)),apply(d,on){
        const cfg=core(d).fastening??=structuredClone(b.config);delete cfg.approved;
        cfg.boxes=cfg.boxes.filter(v=>v.id!==o.id||v.index!==o.index);
        cfg.boxes.push({...o,mode:on?"screw":"locate"});
      }});
  });
  return groups;
}
export function withCuts(d:CabinetDraft,groups:CutGroup[],ops:Record<string,Operation>){
  const next=structuredClone(d);
  for(const g of groups){
    const op=ops[g.id];
    if(op&&g.holes.length&&(op.on!==g.on||op.shift))g.apply(next,op.on,op.shift);
  }
  return next;
}
