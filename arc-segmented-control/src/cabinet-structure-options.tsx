import {useEffect, useState} from "react";
import {Check,ChevronRight,Search,X} from "lucide-react";
import {groups,areaOf,optionName,type Area} from "./cabinet-areas";
import {Select} from "./arc/select/select";
import {engineeringSelectPopup} from "./engineering-project-picker";
import {useDirectChoice,type DirectSource} from "./cabinet-direct-choice";
import {Accordion} from "./arc/accordion/accordion";
import {family,supplementsFor,type Supplement} from "./cabinet-supplements";
import {lockLabel,lockMode} from "./assembly-choices";
import {installedLock,lockSelectOptions,matchingLock,type LockOption} from "./assembly-locks";
import {useStructureChoices} from "./cabinet-selection-check";
import {trialId} from "./fitting-layout";
import {rails} from "./interior-layout";
import {inner,innerKitId,type InnerEquipment} from "./inner-door-layout";
import type {CabinetPart,EngineeringTask} from "./engineering-api";
import type {ModelKind} from "./price-library-api";
import type {Sheet} from "./bom-data";
import "./cabinet-structure-options.css";

const modelPopup=engineeringSelectPopup+" ae-models";

type Stock=EngineeringTask["parts"]["standard"][number];
export type StructureView={sheet?:Sheet;active:string;project:string;issue?:string;onChecking:(waiting:boolean)=>void};
type Props=StructureView & {
  source?:DirectSource;disabled:boolean;items:CabinetPart[];standard:Stock[];extras:(CabinetPart|undefined)[];
  onLocate:(id:string)=>void;onPreview:(kind:ModelKind,id:string,button:HTMLElement)=>void;
  onInspect:(p:CabinetPart|Stock,button:HTMLElement)=>void;
};
type Option=Supplement & {area:Area};

function modelLabel(o:Option){
  const group=family(o);
  if(group==="资料盒")return o.name.replace("资料盒","").replace("（"," ").replace("）","").replace(" 不锈钢","").trim();
  if(group==="扩展轨")return "L"+rails[o.code];
  if(group==="防雨顶")return o.name.replace("防雨顶","")||o.name;
  if(group==="底盖板")return o.name.replace("底盖板","").trim()||o.code;
  return o.name.replace("蝴蝶型壁挂件","蝴蝶型");
}

export function StructureOptions(props:Props){
  const {source,sheet,active,disabled,onPreview,onLocate,onInspect,issue,onChecking}=props;
  // Keep groups and the last resolved quantities in place while editing.
  const [last,setLast]=useState<Sheet>();
  useEffect(()=>{if(sheet||!source)setLast(sheet);},[sheet,!!source]);
  const pending=!!source&&!sheet&&!issue;
  const visibleSheet=sheet??(pending&&last?.spec.model===source?.draft.model?last:undefined);
  const {entries,lockVariants,records,loading,error,retry}=useStructureChoices(source,visibleSheet);
  const {toggle,changeLock,busy,message,clear}=useDirectChoice(source,sheet,records,disabled);
  useEffect(()=>{
    if(!busy)return;
    onChecking(true);
    return ()=>onChecking(false);
  },[busy,onChecking]);
  const [search,setSearch]=useState<string|null>(null);
  const [preferred,prefer]=useState<Record<string,string>>({});
  const q=search?.trim().toLowerCase();
  const all=supplementsFor({sheet:visibleSheet,items:props.items,extras:props.extras,model:source?.draft.model},entries)
    .map(o=>({...o,area:areaOf(o.id,o.code,o.name),name:optionName(o)}));
  const locked=!!(disabled||pending||issue||busy||loading||error||!source);
  const matches=(o:Option)=>!q||[o.code,o.name,o.area,o.search,family(o)].join(" ").toLowerCase().includes(q);

  // The outer lock is a configurable stock slot, not a second catalogue part.
  // Only the resolved assembly determines its checked state and quantity.
  const lock=visibleSheet&&installedLock(visibleSheet);
  const fitted=lock&&lock.kind!=="none";
  const [pendingLock,setPendingLock]=useState<{draft:DirectSource["draft"];value:string}>();
  const chosen=lock&&matchingLock(lock,lockVariants);
  const preset=!fitted&&pendingLock&&pendingLock.draft===source?.draft&&lockVariants.find(v=>v.value===pendingLock.value);
  const showLock=lock&&(visibleSheet?.structurePlan||lock.row)&&(!q||[
    "外门板","外门锁","门锁",lock.row?.name,lock.row?.code,
    ...lockVariants.flatMap(v=>[v.label,v.article?.name,v.article?.code,v.article?.modelCode])
  ].join(" ").toLowerCase().includes(q));
  const manualLock=visibleSheet&&fitted&&(lock.kind==="trial"||lockMode(visibleSheet)!=="stock");
  function outerLock(){
    if(!visibleSheet||!lock)return null;
    const target=lock.row?trialId(lock.row.id,0):fitted?"diagram":"";
    const current=lock.row?active.startsWith(lock.row.id+"/"):!!target&&active===target;
    const apply=(variant?:LockOption)=>{
      if(locked||!variant)return;
      setPendingLock(undefined);
      changeLock(variant);
    };
    const label=lockLabel(visibleSheet);
    return <div className="ae-choice" data-on={fitted||undefined} aria-current={current||undefined}
      aria-busy={busy==="outer-lock"||undefined}>
      <div className="ae-choice-line">
        {source?<label className="ae-check" title={fitted?"移除外门锁及配套锁杆":"装配外门锁"}>
          <input type="checkbox" aria-label="选配 门锁" checked={fitted} disabled={locked||!lockVariants.length}
            onChange={()=>apply(preset||lockVariants.find(v=>v.kind===(fitted?"none":"stock")))}/>
          <span><Check aria-hidden="true"/></span>
        </label>:<span className="ae-fixed">{fitted&&<Check/>}</span>}
        <button type="button" className="ae-choice-name" aria-label="查看装配 门锁"
          title={target?"定位外门锁 · "+label:label} disabled={!target||!!busy||pending} onClick={()=>onLocate(target)}>门锁</button>
        {source?<Select label="门锁型号" hideLabel align="end" className="ae-model" popupClassName={modelPopup}
          disabled={locked||!lockVariants.length} options={lockSelectOptions(lockVariants)}
          value={(preset||chosen)?.value??""} placeholder={label} onValueChange={value=>{
            const next=lockVariants.find(v=>v.value===value);
            if(locked||!next)return;
            if(fitted||next.kind==="stock")apply(next);
            else {clear();setPendingLock(next.kind==="none"?undefined:{draft:source.draft,value:next.value});}
          }}/>:<span>{label}</span>}
        {fitted&&<b>{lock.count} {lock.row?.unit||"件"}</b>}
      </div>
    </div>;
  }

  function innerOptions(){
    const fix=visibleSheet?.fixingPlan,plan=fix?.innerDoor;
    if(!source||!plan?.complete||!plan.postRule?.panel||!fix||source.draft.model!=="AE-101")return null;
    const value=plan.config.equipment??{},gear=plan.parts.find(p=>p.kind==="leaf")?.equipment??[];
    const set=(patch:InnerEquipment)=>{
      if(locked)return;
      clear();
      const equipment={...value,...patch};
      if(patch.strip)equipment.brace=true;
      if(patch.brace===false)equipment.strip=false;
      const innerDoor={...plan.config,equipment};
      source.apply({fixingSettings:{...(source.draft.fixingSettings??fix.settings),innerDoor}});
    };
    const choice=(k:keyof InnerEquipment,title:string,kind:string=k)=>{
      const line=gear.find(g=>g.kind===kind);
      const checked=k==="hinges"?value.hinges!==false:k==="lock"?!!value.lock&&value.lock!=="none":!!value[k];
      return <div className="ae-choice-line" key={k}>
        <label className="ae-check"><input type="checkbox" aria-label={"内门选配 "+title} checked={checked} disabled={locked}
          onChange={()=>set(k==="lock"?{lock:checked?"none":"auto"}:{[k]:!checked})}/><span><Check aria-hidden="true"/></span></label>
        <button type="button" className="ae-choice-name" disabled={locked} onClick={()=>line?onLocate(innerKitId(kind)):
          onLocate(trialId(plan.parts.find(p=>p.kind==="leaf")!.item,0))}>{title}</button>
        {k==="lock"&&<Select label="内门锁型号" hideLabel align="end" className="ae-model" popupClassName={modelPopup}
          disabled={locked} value={value.lock??"none"} options={[{value:"none",label:"不装锁"},{value:"auto",label:"按门高"},
            {value:"MS813",label:"MS813"},{value:"MS821",label:"MS821"}]}
          onValueChange={id=>set({lock:id as InnerEquipment["lock"]})}/>}
        {line&&<b>{line.perUnit} {line.unit}</b>}
      </div>;
    };
    return <div className="ae-inner-addons">
      <small>内门附件 · 门高 {plan.height} mm</small>
      {choice("hinges","AE 铰链","hinge")}
      {choice("lock","门锁")}
      {choice("brace","弯角件")}
      {choice("strip","门安装条")}
      {choice("foam","PU 发泡密封条")}
      {choice("lift","门提升器 TS015")}
    </div>;
  }
  function row(o:Option,options?:Option[]){
    const added=o.count!=null, familyName=family(o);
    const current=!!o.target&&(active===o.target||active.startsWith(o.target+"#")||
      o.target===trialId(o.id,0)&&active.startsWith(o.id+"/"));
    const e=o.entry;
    const needsBraces=(e?.strip||e?.stay)&&visibleSheet?.structurePlan?.panels?.config.braceDisabled;
    const key=options?familyName:o.id;
    const choosing=!!busy&&(busy===o.id||options?.some(v=>v.id===busy));
    const preview=e&&source&&(!o.reason||o.code===inner.codes.leaf&&source.draft.model==="AE-202");
    const name=options?familyName:o.name;
    const canChange=source&&(!!e||added&&(o.id.startsWith("control/")||!!visibleSheet?.rows.some(r=>r.id===o.id&&!r.depth)));
    return <div key={key} className="ae-choice" data-on={added||undefined} aria-current={current||undefined}
      aria-busy={choosing||undefined} data-blocked={!!o.reason||undefined}>
      <div className="ae-choice-line">
        {canChange?<label className="ae-check" title={o.reason||((added?"移除":"装配")+" "+o.name)}>
          <input type="checkbox" checked={added} disabled={locked||!!o.reason} aria-label={"选配 "+o.name}
            onChange={()=>{
              if(options)prefer(prev=>({...prev,[familyName]:o.id}));
              toggle(o.id,added,e);
            }}/><span><Check aria-hidden="true"/></span>
        </label>:<span className="ae-fixed" title="已装配"><Check/></span>}
        <button type="button" className="ae-choice-name" title={o.reason||"查看装配 · "+o.name+(o.code?" · "+o.code:"")}
          disabled={!!busy||pending||(!preview&&!o.target&&!o.part)||disabled&&!added} aria-label={"查看装配 "+o.name}
          onClick={event=>{
            if(preview)onPreview(e.p.kind==="auxiliary"?"auxiliary":"accessory",e.p.id,event.currentTarget);
            else if(o.target)onLocate(o.target);
            else if(o.part)onInspect(o.part,event.currentTarget);
          }}>{name}</button>
        {options&&<Select label={familyName+"型号"} hideLabel align="end" value={o.id} disabled={locked||options.every(v=>!!v.reason)}
          className="ae-model" popupClassName={modelPopup}
          options={options.map(v=>({value:v.id,label:modelLabel(v)+(v.reason&&v.id!==o.id?" · "+(v.entry?.state==="尺寸不符"?"尺寸不符":v.reason):""),disabled:!!v.reason}))}
          onValueChange={id=>{
            const next=options.find(v=>v.id===id);
            if(!next||next.reason||!next.entry||id===o.id||locked)return;
            clear();
            prefer(prev=>({...prev,[familyName]:next.id}));
            if(added)toggle(next.id,false,next.entry,familyName==="资料盒"?o.id:undefined);
          }}/>}
        {added&&<b>{o.count} {o.unit||"件"}</b>}
        {needsBraces&&<small>同时恢复弯角件</small>}
        {!added&&!options&&!o.reason&&!needsBraces&&<ChevronRight size={13} aria-hidden="true"/>}
      </div>
      {o.reason&&<small className="ae-reason">{o.reason}</small>}
      {added&&o.code===inner.codes.leaf&&innerOptions()}
    </div>;
  }
  function content(list:Option[],withLock:boolean){
    const variants=new Map<string,Option[]>();
    for(const o of list){
      const group=family(o);
      if(group&&o.entry)variants.set(group,[...variants.get(group)??[],o]);
    }
    return <div className="ae-options-body">{withLock&&outerLock()}{list.map(o=>{
      const label=family(o),choices=variants.get(label);
      if(!choices||!o.entry||choices.length<2)return matches(o)?row(o):null;
      const installed=choices.filter(v=>v.count!=null);
      if(installed.length>1)return matches(o)?row(o):null;
      if(choices[0]!==o||!choices.some(matches))return null;
      const selected=installed[0]??choices.find(v=>matches(v)&&v.id===preferred[label]&&!v.reason)??
        choices.find(v=>matches(v)&&!v.reason)??choices.find(matches)!;
      return row(selected,choices);
    })}
    {!withLock&&!list.length&&!pending&&!loading&&<small className="ae-empty">{source?"当前规格暂无可补选配件":"暂无已选配件"}</small>}
    </div>;
  }
  const sections=groups.flatMap(([area,Icon])=>{
    const list=all.filter(r=>r.area===area);
    const withLock=area==="外门板"&&!!showLock;
    if(q&&!withLock&&!list.some(matches))return [];
    const count=list.filter(o=>o.count!=null&&matches(o)).length+(withLock&&manualLock?1:0);
    return [{id:area,title:<span className="ae-area"><Icon size={16}/>{area}{count>0&&<small aria-label={"已选 "+count+" 项"}>{count}</small>}</span>,content:content(list,withLock)}];
  });
  return <>
    <header className="ae-options-head">{search===null?<><h2 id="eng-assembly-title">补充选配</h2>
      <button type="button" title="搜索零件" aria-label="搜索零件" onClick={()=>setSearch("")}><Search/></button></>:
      <><Search/><input autoFocus type="search" placeholder="名称或物料编码" aria-label="搜索零件" value={search}
        onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Escape")setSearch(null);}}/>
        <button type="button" aria-label="关闭搜索" onClick={()=>setSearch(null)}><X/></button></>}</header>
    {message&&<div role="alert" className="ae-choice-error">{message}
      <button type="button" aria-label="关闭装配提示" onClick={clear}><X size={14}/></button></div>}
    <div className="ae-options-scroll" aria-busy={pending||loading&&!issue||!!busy}>
      {(issue||error)&&<p role="alert">{issue||error} {error&&<button type="button" onClick={retry}>重试</button>}</p>}
      {q?sections.map(g=><section key={g.id}><h3>{g.title}</h3>{g.content}</section>):
        <Accordion className="ae-options-tree" items={sections}/>}
      {!sections.length&&!issue&&!error&&<p role="status">{loading?"正在读取装配规则…":"没有匹配的零件"}</p>}
    </div>
  </>;
}
