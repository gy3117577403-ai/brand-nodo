import {useEffect, useState} from "react";
import {Check,ChevronRight,Search,X} from "lucide-react";
import {groups,areaOf,optionName,type Area} from "./cabinet-areas";
import {Select} from "./arc/select/select";
import {engineeringSelectPopup} from "./engineering-project-picker";
import {useDirectChoice,type DirectSource} from "./cabinet-direct-choice";
import {Accordion} from "./arc/accordion/accordion";
import {lockSet,rootsOf} from "./assembly-choices";
import {structureItems,tubeId,braceId,stripId} from "./assembly-structure";
import {automaticChild} from "./assembly-relations";
import {foamId} from "./cabinet-foam";
import {plateId} from "./cabinet-plate";
import {useStructureChoices} from "./cabinet-selection-check";
import type {CabinetEntry} from "./cabinet-selection";
import {trialId} from "./fitting-layout";
import profile from "./ae-linkage.json" with {type:"json"};
import {wallCodes,eyeCode,plateCode} from "./fixing-layout";
import {isRoof,outfitCodes} from "./outfit-layout";
import {kit,rails} from "./interior-layout";
import {inner,innerCodes,innerKitId,type InnerEquipment} from "./inner-door-layout";
import {isBottomId} from "./cabinet-entry-standard";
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
type Option={id:string;name:string;code:string;area:Area;search?:string;target?:string;count?:number;unit?:string;
  reason?:string;stock?:boolean;linked?:boolean;replaced?:boolean;entry?:CabinetEntry;part?:CabinetPart|Stock};
const family=(o:Option)=>lockSet(o.code)?"门锁":/资料盒/.test(o.name)?"资料盒":
  o.entry?.bottom?"底盖板":rails[o.code]?"扩展轨":wallCodes.includes(o.code)?"壁挂件":isRoof(o.code)?"防雨顶":"";
function priority(o:Option){
  if(o.id===plateId)return 0;
  if(o.code==="30209000001"||o.code===outfitCodes.weld||o.code===outfitCodes.base)return 1;
  if(lockSet(o.code)||isRoof(o.code))return 2;
  if(o.id===braceId||o.code===eyeCode)return 3;
  if(o.id===foamId)return 4;
  if(o.id===stripId)return 5;
  if(family(o)==="资料盒")return 6;
  if(o.entry?.lifter)return 7;
  if(o.entry?.category==="门限位器")return 8;
  return 9;
}
function optionsFor({sheet,items,standard,extras,source}:Props,entries:CabinetEntry[]){
  const rows=new Map<string,Option>();
  const hasRoof=items.some(p=>isRoof(p.code));
  const hasEye=items.some(p=>p.code===eyeCode);
  const hasBase=items.some(p=>p.code===outfitCodes.base);
  const dual=source?.draft.model==="AE-202";
  const flat=profile.flatEntryRule.code;
  const order=new Map(entries.map((e,i)=>[e.p.id,i]));
  const put=(o:Omit<Option,"area">)=>{
    const area=areaOf(o.id,o.code,o.name);
    const name=optionName(o);
    rows.set(o.id,{...o,name,area});
  };
  const extrasById=extras.filter((p):p is CabinetPart=>!!p);
  if(sheet){
    // Archived projects have no editable price picker. Their installed
    // assemblies are always read from the frozen plan, even after withdrawal.
    const controls=sheet.structurePlan?.controls;
    if(controls){
      const {light,leaves}=controls.config;
      if(!entries.some(e=>e.control?.item==="sensor"))leaves.forEach((q,index)=>{
        if(!q.sensor)return;
        const id="control/sensor/"+index;
        put({id,target:id,code:profile.controlMaterials.sensor,count:1,
          name:"行程开关"+(leaves.length===1?"":index?" · 左":" · 右")});
      });
      if(light.enabled&&!entries.some(e=>e.control?.item==="light"))
        put({id:"control/light/0",target:"control/light/0",code:profile.controlMaterials.lamp,
          name:light.original?"照明灯":"短灯（示意）",count:1});
      if(light.enabled&&light.mount==="weld"&&!controls.support?.reuse)
        put({id:"support/control/light/0",name:"灯支架",code:kit.lamp,target:"control/light/0",linked:true,count:1});
      if(light.enabled&&light.mount==="strip"&&!controls.support?.reuse)
        put({id:"support/control/light/0",name:"灯具安装条",code:kit.strip,target:"control/light/0",linked:true,count:1});
    }
    for(const r of structureItems(sheet)){
      // Fixed panels belong to the assembly list. Only adjustable structure belongs in the picker.
      if(r.id!==plateId&&r.id!==braceId&&r.id!==stripId)continue;
      put({id:r.id,code:"",name:r.name,stock:r.source==="标配",target:r.id,count:r.count,unit:r.unit});
    }
    const foam=sheet.linkage?.settings.foamRule;
    if(foam&&sheet.linkage?.settings.foam){
      const n=sheet.spec.model==="AE-202"?2:1;
      put({id:foamId,target:foamId,name:foam.name,code:foam.code,stock:!sheet.linkage.foam?.manual,
        count:n,unit:n===2&&foam.meeting?.rightOpen?(foam.meeting.leftOpen?"条":"道"):"圈"});
    }
    for(const r of rootsOf(sheet)){
      if(automaticChild(r)||r.code===plateCode||
        innerCodes.includes(r.code)&&r.code!==inner.codes.leaf&&items.some(p=>p.code===inner.codes.leaf))continue;
      put({id:r.id,code:r.code,name:r.name,stock:r.standard&&r.source!=="替换",replaced:r.source==="替换",target:r.fitting?trialId(r.id,0):"row/"+r.id,count:r.perUnit,unit:r.unit});
    }
  }
  for(const p of [...items,...extrasById]){
    if(p.id===tubeId||p.code===plateCode||innerCodes.includes(p.code)&&p.code!==inner.codes.leaf||rows.has(p.id)||sheet?.rows.some(r=>r.id===p.id&&automaticChild(r)))continue;
    if(p.id===foamId&&source?.draft.assemblyOptions?.foam===false)continue;
    const target=p.id.startsWith("control/")||p.id===foamId?p.id:isBottomId(p.id)?"entry":undefined;
    put({id:p.id,code:p.code,name:p.name,count:p.perUnit,unit:p.unit,target,part:p});
  }
  if(!sheet)standard.forEach((p,index)=>{
    if(![...rows.values()].some(o=>o.code===p.code))put({id:"stock/"+index,code:p.code??"",name:p.name,stock:true,count:p.perUnit,unit:p.unit,part:p});
  });
  for(const e of entries){
    const p=e.p,a=e.installed;
    const controls=sheet?.structurePlan?.controls;
    if(!a&&p.code===kit.lamp&&controls?.config.light.enabled&&controls.config.light.mount==="weld"&&!controls.support?.reuse)continue;
    if((p.kind!=="accessory"&&p.kind!=="auxiliary")||e.joint||(e.row&&automaticChild(e.row))||
       p.code===plateCode||innerCodes.includes(p.code)&&p.code!==inner.codes.leaf)continue;
    const spaceOnly=p.code===inner.codes.leaf&&dual;
    if(!a&&!spaceOnly&&!["可试装","互斥","缺少配套","尺寸不符"].includes(e.state))continue;
    const reason=a?undefined:spaceOnly?"双开门仅可核对内门安装空间":
      p.code===eyeCode&&hasRoof?"与防雨顶互斥，请先取消防雨顶":
      isRoof(p.code)&&hasEye?"与吊环互斥，请先取消吊环":
      e.state==="互斥"&&p.code===inner.codes.leaf?"与门限位器互斥，请先取消门限位器":
      e.state==="互斥"&&p.code===sheet?.stayRule?.code?"与内门互斥，请先取消内门板":
      dual&&p.code===outfitCodes.base&&sheet?.structurePlan?.entry?.standard?.code===flat?"双开门装底座需先取消普通底盖板":
      dual&&hasBase&&p.code===flat?"双开门带底座，普通底盖板仅可校核空间":
      p.code===outfitCodes.cover&&!hasBase?"请先选配底座焊接总成":
      e.state!=="可试装"?e.reason:undefined;
    const existing=(e.stay||e.lifter)&&a?extrasById.find(x=>x.id.startsWith(e.stay?"control/stop/":"control/lift/")):undefined;
    const id=existing?.id??p.id;
    const prev=rows.get(id);
    const target=e.control?.ids[0]??existing?.id??(e.bottom?"entry":e.foam?foamId:e.plate||e.strip||e.brace?p.id:trialId(p.id,0));
    const name=e.control?(e.control.item==="light"?"照明灯":"行程开关"):e.category==="门限位器"?"门限位器 2519.000":e.wall?.part.name??existing?.name??p.name;
    put({id,reason,name,code:p.code,search:e.category+" "+p.specification+" "+e.caption,
      target:a?target:undefined,count:a?.perUnit,unit:prev?.unit??a?.unit,entry:e,replaced:prev?.replaced,stock:!!e.recovery||!!e.foam&&!e.foam.manual||!!e.brace&&!e.brace.manual||e.state==="已标配"||e.origin==="柜型标配"||(!e.origin&&prev?.stock)});
  }
  return [...rows.values()].sort((a,b)=>priority(a)-priority(b)||(order.get(a.id)??0)-(order.get(b.id)??0));
}

function modelLabel(o:Option){
  const group=family(o);
  if(group==="门锁")return o.name.replace(/小方锁|大锁/g,"").trim();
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
  const {entries,records,loading,error,retry}=useStructureChoices(source,visibleSheet);
  const {toggle,busy,message,clear}=useDirectChoice(source,sheet,records,disabled);
  useEffect(()=>{
    if(!busy)return;
    onChecking(true);
    return ()=>onChecking(false);
  },[busy,onChecking]);
  const [search,setSearch]=useState<string|null>(null);
  const [preferred,prefer]=useState<Record<string,string>>({});
  const q=search?.trim().toLowerCase();
  const all=optionsFor({...props,sheet:visibleSheet},entries);
  const locked=!!(disabled||pending||issue||busy||loading||error||!source);
  const matches=(o:Option)=>!q||[o.code,o.name,o.area,o.search,family(o)].join(" ").toLowerCase().includes(q);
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
    const structural=!!(e?.plate||!e&&o.id.startsWith("structure/")&&o.id!==stripId);
    const manual=added&&(e?.plate?.manual||e?.brace?.manual);
    const needsBraces=(e?.strip||e?.stay)&&visibleSheet?.structurePlan?.panels?.config.braceDisabled;
    const key=options?familyName:o.id;
    const choosing=!!busy&&(busy===o.id||options?.some(v=>v.id===busy));
    const preview=e&&source&&(!o.reason||o.code===inner.codes.leaf&&source.draft.model==="AE-202");
    const name=options?familyName:o.name;
    const canChange=source&&!structural&&(!!e||added&&(o.id.startsWith("control/")||!!visibleSheet?.rows.some(r=>r.id===o.id&&!r.depth)));
    return <div key={key} className="ae-choice" data-on={added||undefined} aria-current={current||undefined}
      aria-busy={choosing||undefined} data-blocked={!!o.reason||undefined}>
      <div className="ae-choice-line">
        {canChange?<label className="ae-check" title={o.reason||((added?"移除":"装配")+" "+o.name)}>
          <input type="checkbox" checked={added} disabled={locked||!!o.reason} aria-label={"选配 "+o.name}
            onChange={()=>{
              if(options)prefer(prev=>({...prev,[familyName]:o.id}));
              toggle(o.id,added,e);
            }}/><span><Check aria-hidden="true"/></span>
        </label>:<span className="ae-fixed" title={structural?"柜体结构":"已装配"}><Check/></span>}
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
        {manual&&<button type="button" className="ae-reset" disabled={locked}
          onClick={()=>toggle(o.id,true,e,undefined,true)}>恢复标配</button>}
        {!options&&!manual&&(o.stock||o.replaced||o.linked)&&<small>{o.linked?"随灯联动":o.replaced?"已更换":"标配"}</small>}
        {added&&<b>{o.count} {o.unit||"件"}</b>}
        {needsBraces&&<small>同时恢复弯角件</small>}
        {e?.recovery&&<b>{e.recovery.quantity} {e.p.unit||"件"}</b>}
        {!added&&!options&&!o.reason&&!e?.recovery&&!needsBraces&&!o.stock&&<ChevronRight size={13} aria-hidden="true"/>}
      </div>
      {o.reason&&<small className="ae-reason">{o.reason}</small>}
      {added&&o.code===inner.codes.leaf&&innerOptions()}
      {added&&o.code===inner.codes.leaf&&visibleSheet?.rows.filter(r=>innerCodes.includes(r.code)&&r.code!==inner.codes.leaf).map(r=>
        <button key={r.id} type="button" className="ae-owned" disabled={!!busy||pending}
          onClick={()=>onLocate(trialId(r.id,0))}>{r.name}<small>随内门</small><b>{r.perUnit} {r.unit}</b></button>)}
    </div>;
  }
  function content(list:Option[]){
    const variants=new Map<string,Option[]>();
    for(const o of list){
      const group=family(o);
      if(group&&o.entry)variants.set(group,[...variants.get(group)??[],o]);
    }
    return <div className="ae-options-body">{list.map(o=>{
      const label=family(o),choices=variants.get(label);
      if(!choices||!o.entry||choices.length<2)return matches(o)?row(o):null;
      const installed=choices.filter(v=>v.count!=null);
      if(installed.length>1)return matches(o)?row(o):null;
      if(choices[0]!==o||!choices.some(matches))return null;
      const selected=installed[0]??choices.find(v=>matches(v)&&v.id===preferred[label]&&!v.reason)??
        choices.find(v=>matches(v)&&v.entry?.recovery&&!v.reason)??
        choices.find(v=>matches(v)&&!v.reason)??choices.find(matches)!;
      return row(selected,choices);
    })}
    {!list.length&&!pending&&!loading&&<small className="ae-empty">{source?"当前规格暂无适用件":"暂无已装件"}</small>}
    </div>;
  }
  const sections=groups.flatMap(([area,Icon])=>{
    const list=all.filter(r=>r.area===area);
    if(q&&!list.some(matches))return [];
    const count=list.filter(o=>o.count!=null).length;
    return [{id:area,title:<span className="ae-area"><Icon size={16}/>{area}{count>0&&<small aria-label={"已装 "+count+" 项"}>{count}</small>}</span>,content:content(list)}];
  });
  return <>
    <header className="ae-options-head">{search===null?<><h2 id="eng-assembly-title">结构选配</h2>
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
