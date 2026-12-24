import {useEffect, useState, type ReactNode} from "react";
import {ArrowLeftRight, Check, ChevronRight, DoorOpen, Frame, Layers, PanelBottom, PanelTop,
  PanelLeft, PanelRight, Plus, Search, Square, X} from "lucide-react";
import {Accordion} from "./arc/accordion/accordion";
import {lockSet,rootsOf} from "./assembly-choices";
import {structureItems,tubeId,pinId,braceId,stripId,doorId} from "./assembly-structure";
import {foamId} from "./cabinet-foam";
import {plateId} from "./cabinet-plate";
import {useStructureChoices} from "./cabinet-selection-check";
import type {CabinetEntry,PickProject} from "./cabinet-selection";
import {trialId} from "./fitting-layout";
import {wallCodes,eyeCode,plateCode} from "./fixing-layout";
import {isRoof,outfitCodes} from "./outfit-layout";
import {kit} from "./interior-layout";
import {innerCodes} from "./inner-door-layout";
import {isBottomId} from "./cabinet-entry-standard";
import type {CabinetPart,EngineeringTask} from "./engineering-api";
import type {ModelKind} from "./price-library-api";
import type {Sheet} from "./bom-data";
import "./cabinet-structure-options.css";

type Stock=EngineeringTask["parts"]["standard"][number];
export type StructureView={sheet?:Sheet;active:string;project:string;issue?:string};
type Props=StructureView & {
  source?:PickProject;disabled:boolean;items:CabinetPart[];standard:Stock[];extras:(CabinetPart|undefined)[];
  onLocate:(id:string)=>void;onAdd:(kind:ModelKind,id:string,button:HTMLElement)=>void;
  onInspect:(p:CabinetPart|Stock,button:HTMLElement)=>void;tools:ReactNode;
};
const groups=[
  ["外门板",DoorOpen],["顶板",PanelTop],["底板",PanelBottom],["围板",Frame],
  ["背板",PanelLeft],["安装板",Square],["内门组件",PanelRight],["底座",Layers]
] as const;
type Area=typeof groups[number][0];
type Option={id:string;name:string;code:string;area:Area;search?:string;target?:string;count?:number;unit?:string;
  stock?:boolean;entry?:CabinetEntry;part?:CabinetPart|Stock};
function areaOf(id:string,code:string,name:string):Area{
  if(id===stripId)return "外门板";
  if(code===kit.strip)return "底板";
  if(code===kit.lamp)return "顶板";
  if(innerCodes.includes(code)||/内门/.test(name))return "内门组件";
  if(id==="entry"||isBottomId(id)||id==="structure/bottom"||/底板|底盖板|进线板/.test(name))return "底板";
  if(code===outfitCodes.base||code===outfitCodes.cover||/底座/.test(name))return "底座";
  if(id==="structure/top"||isRoof(code)||code===eyeCode||code===plateCode||/吊环|防雨顶|顶板/.test(name))return "顶板";
  if(wallCodes.includes(code)||/背板|壁挂|挂壁/.test(name))return "背板";
  if(id===plateId||/安装板/.test(name))return "安装板";
  if([doorId,braceId,stripId,foamId,tubeId,pinId].includes(id)||lockSet(code)||/门|铰链|密封|锁|弯角|安装条|资料盒/.test(name))return "外门板";
  return "围板";
}
const family=(o:Option)=>lockSet(o.code)?"门锁":/资料盒/.test(o.name)?"资料盒":
  o.entry?.bottom?"底盖板":wallCodes.includes(o.code)?"壁挂件":isRoof(o.code)?"防雨顶":"";
const priority=(o:Option)=>o.id===doorId?0:o.code==="30209000001"?1:lockSet(o.code)?2:o.id===braceId?3:o.id===foamId?4:5;
function optionsFor({sheet,items,standard,extras,source}:Props,entries:CabinetEntry[]){
  const rows=new Map<string,Option>();
  const put=(o:Omit<Option,"area">)=>{
    const area=areaOf(o.id,o.code,o.name);
    const name=o.id!==stripId&&o.code===kit.strip?"安装条 477 mm":
      o.code==="FJ.A4"?"A4 资料盒（图纸版）":/^JN-ATT-01[01](-SS)?$/.test(o.code)?
      o.name+(o.code.endsWith("-SS")?"（304 不锈钢）":"（碳钢）"):o.name;
    rows.set(o.id,{...o,name,area});
  };
  const extrasById=extras.filter((p):p is CabinetPart=>!!p);
  if(sheet){
    for(const r of structureItems(sheet)){
      if((r.parent&&r.parent!==doorId)||r.id===pinId||r.id===tubeId)continue;
      put({id:r.id,code:"",name:r.name,stock:r.source==="标配",target:r.id,count:r.count,unit:r.unit});
    }
    const foam=sheet.linkage?.settings.foamRule;
    if(foam&&sheet.linkage?.settings.foam){
      const n=sheet.spec.model==="AE-202"?2:1;
      put({id:foamId,target:foamId,name:foam.name,code:foam.code,stock:!sheet.linkage.foam?.manual,
        count:n,unit:n===2&&foam.meeting?.rightOpen?(foam.meeting.leftOpen?"条":"道"):"圈"});
    }
    for(const r of rootsOf(sheet)){
      if(r.lockFollower||r.innerFollower||r.mountLink||r.rod)continue;
      put({id:r.id,code:r.code,name:r.name,stock:r.standard,target:r.fitting?trialId(r.id,0):"row/"+r.id,count:r.perUnit,unit:r.unit});
    }
  }
  for(const p of [...items,...extrasById]){
    if(p.id===tubeId||rows.has(p.id)||sheet?.rows.some(r=>r.id===p.id&&r.depth))continue;
    if(p.id===foamId&&source?.draft.assemblyOptions?.foam===false)continue;
    const target=p.id.startsWith("control/")||p.id===foamId?p.id:isBottomId(p.id)?"entry":undefined;
    put({id:p.id,code:p.code,name:p.name,count:p.perUnit,unit:p.unit,target,part:p});
  }
  if(!sheet)standard.forEach((p,index)=>{
    if(![...rows.values()].some(o=>o.code===p.code))put({id:"stock/"+index,code:p.code??"",name:p.name,stock:true,count:p.perUnit,unit:p.unit,part:p});
  });
  for(const e of entries){
    const p=e.p,a=e.installed;
    if((p.kind!=="accessory"&&p.kind!=="auxiliary")||e.joint||e.row?.lockFollower||e.row?.innerFollower||e.row?.mountLink||e.row?.rod||(!a&&e.state!=="可试装"))continue;
    const existing=(e.stay||e.lifter)&&a?extrasById.find(x=>x.id.startsWith(e.stay?"control/stop/":"control/lift/")):undefined;
    const id=existing?.id??p.id;
    const prev=rows.get(id);
    const target=existing?.id??(e.bottom?"entry":e.foam?foamId:e.plate||e.strip||e.brace?p.id:trialId(p.id,0));
    put({id,name:e.wall?.part.name??existing?.name??p.name,code:p.code,search:e.category+" "+p.specification+" "+e.caption,
      target:a?target:undefined,count:a?.perUnit,unit:a?.unit,entry:e,stock:e.state==="已标配"||e.origin==="柜型标配"||(!e.origin&&prev?.stock)});
  }
  return [...rows.values()].sort((a,b)=>Number(b.count!=null)-Number(a.count!=null)||priority(a)-priority(b));
}

export function StructureOptions(props:Props){
  const {source,sheet,active,tools,disabled,onAdd,onLocate,onInspect,issue}=props;
  // Keep an expanded group in place while a new draft is being calculated.
  const [last,setLast]=useState<Sheet>();
  useEffect(()=>{if(sheet||!source)setLast(sheet);},[sheet,!!source]);
  const pending=!!source&&!sheet&&!issue;
  const visibleSheet=sheet??(pending&&last?.spec.model===source?.draft.model?last:undefined);
  const {entries,loading,error,retry}=useStructureChoices(source,visibleSheet);
  const [search,setSearch]=useState<string|null>(null);
  const q=search?.trim().toLowerCase();
  const all=optionsFor({...props,sheet:visibleSheet},entries);
  const rows=all.filter(o=>!q||[o.code,o.name,o.area,o.search,family(o)].join(" ").toLowerCase().includes(q));
  function row(o:Option){
    const added=o.count!=null;
    const current=!!o.target&&(active===o.target||active.startsWith(o.target+"#")||
      o.target===trialId(o.id,0)&&active.startsWith(o.id+"/"));
    const verb=added?o.target?"定位":"查看":o.entry?.swap?"替换":"试装";
    return <button key={o.id} type="button" className="ae-choice" data-on={added||undefined} aria-current={current||undefined}
      title={verb+" · "+o.name+(o.code?" · "+o.code:"")} aria-label={verb+" "+o.name+(added?" "+o.count+(o.unit||"件"):"")}
      disabled={pending||disabled&&!added} onClick={event=>{
        if(o.target)onLocate(o.target);
        else if(o.part)onInspect(o.part,event.currentTarget);
        else if(o.entry)onAdd(o.entry.p.kind==="auxiliary"?"auxiliary":"accessory",o.entry.p.id,event.currentTarget);
      }}>
      <span aria-hidden="true">{added?<Check/>:o.entry?.swap?<ArrowLeftRight/>:<Plus/>}</span>
      <span>{o.name}</span>
      {added?<>{o.stock&&<small>标配</small>}<b>{o.count} {o.unit||"件"}</b></>:<ChevronRight size={13}/>}
    </button>;
  }
  function content(list:Option[]){
    const variants=new Map<string,Option[]>();
    for(const o of list){
      const group=family(o);
      if(o.count==null&&group)variants.set(group,[...variants.get(group)??[],o]);
    }
    return <div className="ae-options-body">{list.map(o=>{
      const label=family(o),choices=variants.get(label);
      if(q||o.count!=null||!choices||choices.length<2)return row(o);
      if(choices[0]!==o)return null;
      return <details key={label}><summary><Plus size={14}/>{label}<small>{choices.length} 款</small><ChevronRight size={14}/></summary>
        {choices.map(row)}</details>;
    })}</div>;
  }
  const sections=groups.flatMap(([area,Icon])=>{
    const list=rows.filter(r=>r.area===area);
    if(!list.length)return [];
    const count=list.filter(o=>o.count!=null).length;
    return [{id:area,title:<span className="ae-area"><Icon size={16}/>{area}{count>0&&<small aria-label={"已装 "+count+" 项"}>{count}</small>}</span>,content:content(list)}];
  });
  return <>
    <header className="ae-options-head">{search===null?<><h2 id="eng-assembly-title">结构选配</h2>
      <button type="button" title="搜索零件" aria-label="搜索零件" onClick={()=>setSearch("")}><Search/></button>{tools}</>:
      <><Search/><input autoFocus type="search" placeholder="名称或物料编码" aria-label="搜索零件" value={search}
        onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Escape")setSearch(null);}}/>
        <button type="button" aria-label="关闭搜索" onClick={()=>setSearch(null)}><X/></button></>}</header>
    <div className="ae-options-scroll" aria-busy={pending||loading&&!issue}>
      {(issue||error)&&<p role="alert">{issue||error} {error&&<button type="button" onClick={retry}>重试</button>}</p>}
      {q?sections.map(g=><section key={g.id}><h3>{g.title}</h3>{g.content}</section>):
        !!sections.length&&<Accordion className="ae-options-tree" items={sections}/>}
      {!sections.length&&!issue&&!error&&<p role="status">{loading?"正在读取装配规则…":q?"没有匹配的零件":"暂无已装零件"}</p>}
    </div>
  </>;
}
