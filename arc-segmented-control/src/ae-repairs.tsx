import {activeHoles} from "./hole-policy";
import {useEffect,useState} from "react";
import {Button} from "./arc/button/button";
import {blocks,problems,type Problem} from "./ae-issues";
import {previewAssembly,type CabinetDraft} from "./engineering-api";
import type {Sheet} from "./bom-data";
import {getSpec,panelSize} from "./fitting-layout";
import {lockDatum,upperEnd} from "./door-lock-policy";
import {groupsFor,translations,withCuts} from "./ae-machining";
import {mm} from "./ae-linkage";
import {trialFixings} from "./fixing-layout";

type Patch=Partial<CabinetDraft>;
export type RepairInput={project:string;draft:CabinetDraft;sheet:Sheet;apply:(patch:Patch)=>void;inspect:(d:CabinetDraft,s:Sheet)=>Problem[]};
type Candidate={label:string;patch:Patch;match?:string};
export function* suggestions(q:Problem,d:CabinetDraft,s:Sheet):Generator<Candidate>{
  const spec=getSpec(d),pins=d.positionPins??[],l=s.lockPlan?.find(g=>g.id===q.target&&g.rule);
  const p=s.structurePlan?.panels;
  if(q.go==="hinge"&&s.hingePlan?.issue&&!pins.includes("hinge")){
    const {top,bottom}=s.hingePlan;
    yield {label:"上下边距 "+top+" / "+bottom+" → 57.5 / 57.5 mm，中间均布",patch:{
      hingeSettings:{sides:d.hingeSettings?.sides,hingeTop:57.5,hingeBottom:57.5}}};
  }
  if(l&&!pins.includes(l.id)){
    const group=groupsFor(d,s).find(g=>g.id===l.id);
    if(group?.on)for(const shift of translations(group.holes,activeHoles(d)).slice(0,2)){
      const next=withCuts(d,[group],{[group.id]:{on:true,shift}});
      yield {label:"移动 "+mm(shift.u)+" / "+mm(shift.v)+" mm，复用 "+shift.refs.join("、"),
        patch:{lockRules:next.lockRules},match:l.id};
    }
    const lift=l.kind==="MS821"?s.linkage?.settings.lift??0:0;
    const datum=lockDatum({...spec,structure:s.structurePlan},l.kind),{edge,end}=datum;
    const h=panelSize(spec).height;
    const regular=s.lockPlan?.length===2?l.id.endsWith("/0")?h-upperEnd(datum):end:h/2;
    for(const y of [l.y,regular+lift,l.y+30,l.y-30,l.y+65,l.y-65,l.y+120,l.y-120]){
      if(y<25||y>h-25||y===l.y&&edge===l.edge)continue;
      const rule={...l.rule,across:"latch" as const,x:edge,side:"outside" as const,
        ...y===l.y?{}:{vertical:"bottom" as const,y:mm(y-lift)}};
      yield {label:l.kind+" 距锁边 "+l.edge+" → "+edge+" mm"+(y===l.y?"":"，距底 "+mm(l.y)+" → "+mm(y)+" mm"),
        patch:{lockRules:{...d.lockRules,[l.id]:{rule}}}};
    }
  }
  if(q.go==="panels"&&p&&s.structurePlan){
    const offset=p.groups.length-p.config.vents.length;
    const index=p.groups.findIndex((g,i)=>i>=offset&&!!g.issue&&q.title.includes(g.name))-offset;
    const v=p.config.vents[index];
    if(!v||pins.includes("panel/v"+index))return;
    for(const [x,z] of [[v.x,50],[50,v.z],[50,50],[50,70],[50,30],[30,50],[70,50]]){
      if(x===v.x&&z===v.z)continue;
      const vents=p.config.vents.map((a,i)=>i===index?{...a,x,z}:a);
      yield {label:"通风件 "+(index+1)+" 中心 "+mm(v.x)+"% / "+mm(v.z)+"% → "+x+"% / "+z+"%",
        patch:{fixingSettings:{...d.fixingSettings??s.fixingPlan?.settings??trialFixings(),
          structure:{...s.structurePlan.config,panels:{...p.config,vents,approved:undefined}}}}};
    }
  }
}
export function Repair({input,problem:q}:{input:RepairInput;problem:Problem}){
  const {draft:d,sheet:s}=input;
  const [plan,set]=useState<Candidate>(),[message,report]=useState(""),[checking,run]=useState(false);
  const pinned=d.positionPins?.includes(q.go==="hinge"?"hinge":q.target??"");
  const can=blocks(q)&&suggestions(q,d,s).next().value;
  useEffect(()=>{set(undefined);run(false);report("");},[s,q.title]);
  useEffect(()=>{
    if(!checking)return;
    const ac=new AbortController();
    async function search(){
      const old=input.inspect(d,s).filter(blocks);
      for(const option of suggestions(q,d,s)){
        const next={...d,...option.patch};
        const sheet=await previewAssembly(input.project,next,ac.signal);
        if(ac.signal.aborted)return;
        if(option.match&&!sheet.lockPlan?.find(g=>g.id===option.match&&g.reused?.length&&!g.holes.length))continue;
        const after=input.inspect(next,sheet).filter(blocks);
        if(after.some(a=>a.title===q.title||q.target&&a.target===q.target||!old.some(b=>a.title===b.title&&a.target===b.target)))continue;
        if(after.length>=old.length)continue;
        set(option);run(false);return;
      }
      report("没有通过复查的位置，请手动调整");run(false);
    }
    search().catch(e=>{if(!ac.signal.aborted){report(e.message);run(false);}});
    return ()=>ac.abort();
  },[checking,s,q.title]);
  if(q.contact)return null;
  if(pinned&&blocks(q))return <div className="ae-sub">位置已锁定，请手动调整</div>;
  if(!can)return null;
  return <div className="ae-repair-tools">
    {plan?<><span>{plan.label}</span><Button size="sm" variant="secondary" onClick={()=>set(undefined)}>取消</Button>
      <Button size="sm" variant="primary" onClick={()=>input.apply(plan.patch)}>应用并复查</Button></>:
      message?<small role="status">{message}</small>:<Button size="sm" variant="ghost" loading={checking}
        onClick={()=>run(true)}>预览修复</Button>}
  </div>;
}
