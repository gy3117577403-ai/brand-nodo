import {RailPanel,railSettings} from "./cabinet-rail-panel";
import {parameter} from "./assembly-mass";
import {SelectionFacts} from "./assembly-facts";
import {tubeId} from "./assembly-structure";
import {JointPanel,type TubeChoice} from "./cabinet-hinge-panel";
import {FoamPanel,foamId} from "./cabinet-foam";
import {StripPanel} from "./cabinet-strip-panel";
import {PlatePanel} from "./cabinet-plate-panel";
import {seedChoice,preferredPlate,preferredFace} from "./cabinet-choice-default";
import {plateId} from "./cabinet-plate";
import {stripId} from "./door-strip";
import {BraceScene,BracePanel,positionError} from "./cabinet-brace-panel";
import {asDefault,braceId,selectedBrace,type BraceEdit} from "./cabinet-brace";
import {bottomPart,isBottomId} from "./cabinet-entry-standard";
import {Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {ArrowLeft, ArrowRight, Box, Check, Focus, Minus, Plus, RotateCcw, X} from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {DrawerContent} from "./arc/drawer/drawer";
import {ModelViewer} from "./price-model-viewer";
import {cabinetLabel,selectionLimits,dimensionLabel,initialUnits,pickerCode, type CabinetEntry, type PickPage, type PickProject} from "./cabinet-selection";
import {unitPrice} from "./assembly-evidence";
import {BaseSizeFields} from "./base-depth";
import {withBaseSize} from "./base-windows";
import {baseChoice,defaultOutfit,outfitCodes} from "./outfit-layout";
import {trialFixings} from "./fixing-layout";
import {EvidenceTag} from "./assembly-badge";
import {CabinetBrowser,PickStatus} from "./cabinet-selection-list";
import {CabinetTest,CheckFacts,useCabinetCheck,useCabinetDirectory, type Change} from "./cabinet-selection-check";
import type {ModelKind} from "./price-library-api";
import {isLock} from "./assembly-choices";
import {liftIds,pickedLifter,stayIds,stayPositions,stayId,type LiftSide} from "./purchase-selection";
import {rails} from "./interior-layout";
import "./cabinet-selection.css";
import {InnerPostPanel} from "./inner-post-panel";
import {wallCodes,type WallDirection,type Fixing} from "./fixing-layout";
import {inner,innerCodes} from "./inner-door-layout";
import {AssemblyRulePanel} from "./cabinet-rule-panel";
import type {RuleField} from "./cabinet-roof-rules";

import {useUpdateGuard, type PickerResume} from "./workspace-update";

type Props={
  resume?:PickerResume;
  source:PickProject; kind:ModelKind; startId?:string; closeDirect?:()=>void; replaceId?:string; restoreBrace?:boolean; visible:boolean; disabled:boolean;
  apply:(change:Change,id:string)=>void; locate:(id:string)=>void; afterClose:()=>void;
};
export function CabinetSelection({resume,source,kind,startId,closeDirect,replaceId,restoreBrace,visible,disabled,apply,locate,afterClose}:Props){
  const {draft,project}=source;
  const [replace,changeTarget]=useState(replaceId);
  const saved=resume?.id===project&&resume.kind===kind?resume:undefined;
  const [page,setPage]=useState<PickPage>(saved?.page??"candidate");
  const [query,search]=useState(saved?.query??"");
  const [group,category]=useState(saved?.group??"");
  const [detail,view]=useState("");
  const [selection,pick]=useState("");
  const [units,edit]=useState("1");
  const [testing,tryOn]=useState(false);
  const [chosen,hold]=useState(false);
  const [submitted,setSubmitted]=useState(false);
  const [field,measure]=useState<RuleField>();
  const [liftSide,setLiftSide]=useState<LiftSide>("both");
  const [stayEdit,setStayEdit]=useState<string[]>();
  const [jointTube,chooseTube]=useState<TubeChoice>(25);
  const [restoreFoam,setRestoreFoam]=useState(false);
  const [plateEdit,setPlateEdit]=useState<import("./structure-layout").Core>();
  const [stripRows,setStripRows]=useState<number[][]>();
  const [braceEdit,adjustBrace]=useState<BraceEdit>();
  const [wallEdit,setWallEdit]=useState<WallDirection>();
  const [railIndex,pickRail]=useState(0);
  const [postDraft,setPostDraft]=useState<Fixing>();
  useUpdateGuard("picker",()=>!visible||testing||chosen||postDraft||submitted||disabled||detail
    ? {hold:"新版就绪，完成选配后更新"}
    : {view:{id:project,kind,page,query,group,replace}});
  const purchase=kind==="auxiliary";
  const {entries,annotated,failed,reload,records,sheet,previous:priorSheet,error,retry}=useCabinetDirectory(source,kind,visible,replace);
  const current=entries.find(e=>e.p.id===detail);
  const review=annotated.find(e=>e.p.id===detail)?.proof;
  const selected=entries.find(e=>e.p.id===selection);
  const old=replace===tubeId||replace===plateId||replace===stripId||replace===braceId||replace===foamId?undefined:isBottomId(replace)?bottomPart(draft.fixingSettings?.structure?.entry,draft.model,+draft.dimensions.width):draft.parts.find(i=>i.id===replace)??sheet?.rows.find(r=>!r.depth&&r.id===replace);
  const staged=selected && (!!selected.lifter || !!selected.stay || !!selected.plate || !!selected.strip || !!selected.brace || !!selected.foam || selected.state==="可试装" || !!selected.roofMode || selected.installed && !selected.local &&
    selected.p.version===selected.installed.version && selected.p.selectable);
  const limits=(entry:CabinetEntry)=>selectionLimits(entry,sheet);
  const {min,max,step}=selected?limits(selected):{min:1,max:1,step:1};
  const activeRows=selected?.strip?(stripRows??selected.strip.rows):undefined;
  const liftPoints=selected?.lifter?liftIds(draft,liftSide):undefined;
  const installedStays=useMemo(()=>stayIds(sheet?.structurePlan?.controls?.config.leaves),[sheet]);
  const positions=useMemo(()=>stayPositions(draft.model==="AE-202"),[draft.model]);
  const stayPoints=useMemo(()=>selected?.stay?stayEdit??(installedStays.length?installedStays:positions.filter(p=>p.end==="top").map(p=>p.id)):undefined,
    [selected,stayEdit,installedStays,positions]);
  const existingLift=pickedLifter(sheet);
  const installedSide:LiftSide=draft.model!=="AE-202"||existingLift?.perUnit!==1?"both":
    existingLift.id==="control/lift/1"?"left":"right";
  const qty=stayPoints?.length??liftPoints?.length??activeRows?.flat().length??Number(units);
  const quantityIssue=activeRows||liftPoints||stayPoints?"":(!/^\d+$/.test(units)||qty<min||qty>max||qty%step!==0)?
    (min===max?"此型号每台限 "+max+" 件。":"请输入 "+min+"–"+max+" 的"+(step===2?"偶数":"整数")+"用量。"):"";
  const braceCode=selected?.brace&&selectedBrace(selected.brace,braceEdit);
  const braceError=selected?.brace&&positionError(braceEdit?.position??selected.brace.position,
    +draft.dimensions.height,2*selected.brace.rule.minMargin,braceCode);
  const validBrace=braceError?undefined:braceEdit;
  const previousDirection=draft.parts.some(p=>wallCodes.includes(p.code))?draft.fixingSettings?.wallDirection:undefined;
  const wallDirection=selected?.wall?(wallEdit??previousDirection??"vertical"):undefined;
  const directionChanged=!!selected?.wall&&!!selected.installed&&wallDirection!==(previousDirection??"vertical");
  const railEdit=useMemo(()=>selected&&rails[selected.p.code]&&!quantityIssue?
    railSettings(selected.p.code,qty,draft,sheet,postDraft):undefined,[selected,qty,quantityIssue,draft,sheet,postDraft]);
  const input=useMemo(()=>visible && staged && testing && selected && !quantityIssue && records
    ?{entry:selected,liftSide,stayPoints,plateEdit,stripRows:activeRows,wallDirection,qty,replaceId:replace,records,source:{project,draft},previous:priorSheet,baseline:sheet,postDraft:railEdit??postDraft,jointTube,restoreFoam,braceEdit:validBrace}:undefined,
    [visible,staged,testing,selected,liftSide,stayPoints,plateEdit,activeRows,wallDirection,quantityIssue,qty,replace,records,project,draft,sheet,priorSheet,postDraft,railEdit,validBrace,jointTube,restoreFoam]);
  const space=useMemo(()=>visible&&draft.model==="AE-202"&&current?.p.code===inner.codes.leaf&&records?
    {entry:current,qty:0,spaceOnly:true,records,source:{draft,project}}:undefined,[visible,current,records,draft,project]);
  const test=useCabinetCheck(space??input);
  const pass=!braceError && !space && !!input && test.ready && test.result?.problems.length===0;
  const pending=pass && !!test.result?.advice.length;
  const candidate=current?.state==="可试装";
  const trying=!!current && current===selected && testing;
  const post=!!current&&innerCodes.includes(current.p.code);
  const showRules=!!(space||trying&&input&&(railEdit||current?.joint||current?.foam||current?.plate||current?.strip||current?.brace||current?.roofMount||current?.bottom||current?.wall||current?.lift||post));
  const fitted=showRules&&!space&&!directionChanged&&(current?.roofMode==="fitted"||(post||!!current?.bottom||!!current?.wall||!!current?.lift)&&!!current?.installed);
  const compare=showRules&&current?.roofMode==="compare";
  const sameStrip=!!selected?.strip&&(selected.installed?JSON.stringify(activeRows)===JSON.stringify(selected.strip.rows):!qty);
  const sameBrace=!!selected?.brace?.manual&&!!selected.installed&&braceCode===selected.brace.variant&&!braceEdit?.restore&&(!braceEdit||
    (braceEdit.position.inset===selected.brace.position.inset&&braceEdit.position.seam===selected.brace.position.seam&&braceEdit.position.end===selected.brace.position.end));
  const sameFoam=!!selected?.foam?.manual&&!restoreFoam;
  const sameStay=!!stayPoints&&stayPoints.length===installedStays.length&&stayPoints.every(id=>installedStays.includes(id));
  const sameLifter=!!selected?.lifter&&!!existingLift&&installedSide===liftSide;
  const plinth=!!selected?.plinth&&selected.p.code===outfitCodes.base;
  const sameQuantity=!selected?.stay&&!selected?.lifter&&!((railEdit||plinth)&&postDraft)&&!selected?.plate&&!selected?.strip&&!directionChanged&&!selected?.foam&&!selected?.brace && !compare && !!selected?.installed && qty===selected.installed.perUnit;
  const origin=useRef<HTMLElement>(null);
  const back=useRef<HTMLButtonElement>(null);
  const previous=useRef("");
  useLayoutEffect(()=>{
    if(detail&&current && previous.current!==detail)back.current?.focus({preventScroll:true});
    if(!detail && previous.current && origin.current?.isConnected)origin.current.focus({preventScroll:true});
    previous.current=detail;
  },[detail,current]);
  useEffect(()=>{
    if(records&&detail&&!current)view("");
  },[records,current,detail]);
  function clear(){
    measure(undefined);setWallEdit(undefined);setPostDraft(undefined);adjustBrace(undefined);setStripRows(undefined);setPlateEdit(undefined);setRestoreFoam(false);pick("");hold(false);edit("1");tryOn(false);
  }
  function leave(){
    if(startId&&closeDirect){closeDirect();return;}
    measure(undefined);view("");
    if(!chosen)clear();
  }
  function resetScope(next:PickPage,group=""){
    setPage(next);category(group);search("");view("");clear();
  }
  function start(e:CabinetEntry){
    const {p}=e;
    measure(e.bottom?"spanX":undefined);
    if(p.id!==selection){
      const seed=seedChoice(e,draft,sheet);
      pickRail(0);setWallEdit(e.installed?undefined:seed.wallDirection);chooseTube(seed.jointTube??25);
      setRestoreFoam(false);adjustBrace(undefined);setStripRows(undefined);
      setPostDraft(e.preference?.kind==="face"?preferredFace(railSettings(p.code,1,draft,sheet),e,draft):seed.postDraft);
      if(e.lifter)setLiftSide(existingLift?installedSide:seed.liftSide);
      if(e.stay)setStayEdit(installedStays.length?undefined:seed.stayPoints);
      if(e.plate)setPlateEdit(preferredPlate(e,replaceId===plateId&&!!restoreBrace));
    }
    if(e.roofMode)changeTarget(undefined);
    if(p.id!==selection)edit(String(e.control||e.stay||e.joint?limits(e).min:e.installed?.perUnit??Math.max(limits(e).min,initialUnits(p,draft))));
    pick(p.id);view(p.id);tryOn(true);hold(false);
  }
  const reopened=useRef(false);
  useEffect(()=>{
    if(startId&&!reopened.current&&entries.length){
      reopened.current=true;
      const entry=entries.find(e=>e.p.id===startId);
      if(entry){
        const installed=entry.installed&&!entry.local&&entry.installed.version===entry.p.version&&entry.p.selectable&&!entry.roofMode;
        inspect(entry,back.current??document.activeElement as HTMLElement,entry.state==="可试装"||!!installed);
      }
      return;
    }
    if(replaceId&&!reopened.current){
      const rail=entries.find(e=>e.p.id===replaceId&&rails[e.p.code]&&e.installed);
      if(rail){reopened.current=true;start(rail);return;}
    }
    if((replaceId===stripId||replaceId===plateId)&&!reopened.current){
      const item=entries.find(e=>e.p.id===replaceId);
      if(item){reopened.current=true;start(item);}
      return;
    }
    if((replaceId!==tubeId&&replaceId!==braceId&&replaceId!==foamId)||reopened.current||!entries.length)return;
    if(replaceId===tubeId){
      const item=entries.find(e=>e.joint);
      if(item){reopened.current=true;start(item);if(restoreBrace)chooseTube("auto");}
      return;
    }
    if(replaceId===foamId){
      const item=entries.find(e=>e.foam);
      if(item){reopened.current=true;start(item);setRestoreFoam(!!restoreBrace);}
      return;
    }
    const item=entries.find(e=>e.brace);
    if(item?.brace){
      reopened.current=true;start(item);
      if(restoreBrace)adjustBrace({position:item.brace.standard??asDefault(item.brace.rule),restore:true});
    }
  },[entries,replaceId,restoreBrace,startId]);
  function inspect(e:CabinetEntry,trigger:HTMLElement,trial:boolean){
    origin.current=trigger;
    const innerLeaf=e.p.code===inner.codes.leaf&&draft.model==="AE-101"&&
      (e.state==="可试装"||e.installed&&!e.local&&e.p.version===e.installed.version);
    const roof=e.roofMount&&(e.roofMode==="fitted"||e.state==="可试装");
    if(e.control&&(!e.reason||e.installed)||e.lifter||e.stay||e.joint||e.foam||e.plate||e.strip||e.brace||trial||(!chosen||selection===e.p.id)&&(innerLeaf||roof||(!!rails[e.p.code]||!!e.lift||!!e.wall||!!e.bottom)&&(!!e.installed||e.state==="可试装")))start(e);
    else view(e.p.id);
  }
  function locateInstalled(e:CabinetEntry){
    if(e.bottom&&!startId)measure("spanX");else if(e.installed)locate(e.control?e.control.ids[0]:e.lifter&&existingLift?existingLift.id:e.stay?installedStays[0]??stayId:e.p.id);
  }
  function confirm(){
    if(fitted||!pass||!test.result||!input||!selected||sameStay||sameLifter||sameFoam||sameStrip||sameBrace||sameQuantity||submitted||disabled)return;
    setSubmitted(true);
    apply(test.result.change,selected.control?selected.control.ids[0]:liftPoints?.length?liftPoints[0]:selected.stay?stayPoints?.find(id=>!installedStays.includes(id))??stayPoints?.[0]??stayId:selected.joint?tubeId:selected.p.id);
  }
  function choose(){
    if(!pass)return;
    measure(undefined);hold(true);view("");
  }
  function quantity(value:string){
    if(railEdit&&Number(value)>0)pickRail(Math.min(railIndex,Number(value)-1));
    edit(value);
    if(chosen&&selected)start(selected);
  }
  const related=current?.required && entries.find(e=>e.p.code===current.required&&(e.installed||e.state==="可试装"));
  const canReplace=current&&!current.control&&!current.lifter&&!current.stay&&(!purchase||entries.some(e=>e.state==="可试装"&&isLock(e.p.code)===isLock(current.p.code)
    && (isLock(current.p.code)||(!e.swap&&draft.parts.some(v=>v.id===current.p.id)))));
  const alternatives=current&&entries.filter(e=>e.category===current.category&&e.state==="可试装");
  const showUnits=!plinth&&!selected?.plate&&!selected?.strip&&!!selected && (trying || (!current && chosen));
  const unitError=quantityIssue || (!startId&&sameQuantity&&!fitted&&!railEdit?"用量未变化。":"");
  const blocked=trying && (!!braceError||!test.adjusting&&!!test.result?.problems.length);
  const caption=startId&&sameQuantity?"已装配":blocked?"存在装配问题":trying&&input&&!pass&&!test.error?"正在核对…":selected?.lifter?sameLifter?"已选用":selected.installed?"应用调整":"添加到手动选配":selected?.stay?sameStay?"已选用":selected.installed?"应用调整":"添加到手动选配":selected?.plate?!plateEdit?.mounting?.edition?"应用标配":selected.plate.manual?"应用调整":"添加到手动选配":selected?.strip?!qty?"移除安装条":selected.installed?"应用调整":"添加到手动选配":selected?.joint?jointTube==="auto"?"应用标配":selected.joint.manual?"应用调整":"添加到手动选配":selected?.foam?restoreFoam?"应用标配":sameFoam?"已选用":"添加到手动选配":selected?.brace?braceEdit?.restore?"应用标配":selected.brace.manual?"应用调整":"添加到手动选配":railEdit?selected?.installed?"应用调整":"添加到手动选配":directionChanged?"应用调整":compare?"应用新版到本柜":"应用到变更";
  const trialIssue=blocked?"装配受阻":test.error?"检查失败":quantityIssue?"用量有误":!input?"需重新选择":"";
  const context=[draft.model,cabinetLabel(draft),dimensionLabel(draft)].join("　·　");
  return <DrawerContent className="arc-workbench-theme eng-theme cp-drawer" title={startId?"结构选配":purchase?"选择采购件":"选择自制件"} description={context}
    closeLabel={startId?"关闭零件详情":purchase?"关闭采购件选料":"关闭自制件选料"} onCloseAutoFocus={e=>{e.preventDefault();afterClose();}}
    onEscapeKeyDown={event=>{
      if(startId)return;
      if(detail){event.preventDefault();leave();}
      else if(query){event.preventDefault();search("");}
    }}>
    <div className="cp-shell">
      {old&&!railEdit&&<div className="cp-replace"><span>正在更换　<strong>{old.name}</strong>　{old.code}</span>
        <button type="button" onClick={()=>{changeTarget(undefined);resetScope("candidate");}}>取消更换</button></div>}
      {error?<div role="alert" className="cp-empty">{error}
        <Button variant="secondary" size="sm" onClick={retry}><RotateCcw/>重新读取</Button></div>:
        !records?<div className="cp-empty" role="status">正在核对本柜物料…</div>:
        startId?(current?null:<div className="cp-empty" role="status">{entries.some(e=>e.p.id===startId)?"正在读取零件…":"当前配置已变化，请关闭后重新选择零件。"}</div>):
        <CabinetBrowser purchase={purchase} entries={annotated} retry={failed?reload:undefined} query={query} search={search} page={page} setPage={setPage}
          group={group} category={category} active={!current} selected={selection} passed={pass?selection:undefined} pending={pending}
          inspect={inspect} locate={locateInstalled}/>}
      {current&&<section className="cp-detail" key={current.p.id} aria-label="物料详情">
        <div className="cp-back"><Button ref={back} size="sm" variant="ghost" onClick={leave}><ArrowLeft size={16}/>{startId?"返回结构选配":"返回列表"}</Button>
          <span>{fitted?"本柜装配":compare?"对比装配规则":trying?"整柜试装":"零件详情"}</span></div>
        {current.plate&&plateEdit&&trying?<PlatePanel choice={current.plate} draft={draft} values={plateEdit} update={setPlateEdit} test={test}/>:
        <div className="cp-preview" data-rules={showRules||undefined}>
          <div className="cp-preview-stage">
            {current.brace&&trying&&input?<BraceScene input={input} test={test} update={adjustBrace}/>:space?<CabinetTest key={current.p.id} test={test} input={space} field={field} measure={measure}/>:trying ? input?<CabinetTest key={selection} railIndex={railIndex} railChange={railEdit?(v,i)=>{pickRail(i);setPostDraft(v);}:undefined} test={test} input={input} field={showRules?field:undefined} measure={showRules&&!current.foam?measure:undefined}/>:<div className="cp-empty" role="alert">{quantityIssue||"当前型号或适用条件已改变，请重新选用。"}</div>
              :visible&&<ModelViewer item={current.p}/>}
          </div>
          <aside className="cp-facts" data-purchase-trial={purchase&&trying||undefined}>
            {railEdit&&trying&&input?<RailPanel test={test} input={input} selected={railIndex} pick={pickRail} update={(v,n)=>{hold(false);if(n)edit(String(n));setPostDraft(v);}}/>:current.strip&&trying&&input&&activeRows?<StripPanel test={test} choice={current.strip} rows={activeRows} change={setStripRows}/>:current.joint&&trying&&input?<JointPanel hp={sheet!.hingePlan!} test={test} value={jointTube} select={chooseTube}/>:current.foam&&trying&&input?<FoamPanel item={current.foam} test={test} restore={restoreFoam} toggle={()=>setRestoreFoam(v=>!v)}/>:current.brace&&trying&&input?<BracePanel input={input} test={test} edit={braceEdit} update={adjustBrace}/>:showRules&&post?<InnerPostPanel test={test} space={!!space} field={field} measure={measure}
              update={space||fitted?undefined:settings=>{hold(false);setPostDraft(settings);}}/>:
              showRules&&input?<AssemblyRulePanel input={input} test={test} setWallDirection={!disabled&&!submitted?setWallEdit:undefined} field={field} measure={measure}/>:<>
            <div>{trying&&!pass?<span className="cp-status" data-tone={trialIssue?"red":"gray"}>{trialIssue||"核对中"}</span>:
              <PickStatus entry={current} passed={trying&&pass} pending={trying&&pending}/>}
              {(current.origin||current.local)&&<span>　{current.origin||current.local}</span>}</div>
            <h3>{current.p.name}</h3><div className="cp-code">{pickerCode(current.p)}</div>
            {plinth&&trying&&<BaseSizeFields cabinet={Number(draft.dimensions.depth)}
              size={postDraft?.outfit??(!current.installed&&current.preference?.kind==="plinth"?
                baseChoice(current.preference.value):draft.fixingSettings?.outfit??defaultOutfit)}
              change={v=>setPostDraft(withBaseSize(postDraft??draft.fixingSettings??trialFixings(),v))}/>}
            {current.lifter&&trying&&draft.model==="AE-202"&&
              <SegmentedControl fullWidth label="门提升器安装门扇" value={liftSide} options={[
                {value:"both",label:"双门"},{value:"left",label:"仅左门"},{value:"right",label:"仅右门"}
              ]} onValueChange={v=>{if(v==="left"||v==="right"||v==="both")setLiftSide(v);}}/>}
            <dl className={current.stay||current.lifter?"cp-stay":undefined}>{review&&<><dt>装配核对</dt><dd><EvidenceTag value={review}/></dd></>}
              {unitPrice(current)&&<><dt>{current.p.basis}</dt><dd>{unitPrice(current)}</dd></>}
              <dt>分类</dt><dd>{current.category}</dd><dt>{current.local||current.roofMount||current.plinth?"原规格":"规格"}</dt><dd>{parameter(current.p.specification)}</dd>
              <dt>{current.local?"原模型":"模型"}</dt><dd>{current.p.version?"V"+current.p.version:"暂无模型"}</dd>
              {current.control&&<><dt>安装规则</dt><dd>{current.hint}</dd></>}
              {current.lifter&&<>
                <dt>推荐尺寸</dt><dd>柜宽 ≥ {current.lifter.minWidth} 或柜高 ≥ {current.lifter.minHeight} mm</dd>
                {current.lifter.specialOrder&&<><dt>特殊订单</dt><dd>可手动选配</dd></>}
                <dt>安装孔</dt><dd>{current.lifter.slot?current.lifter.bore+" × "+current.lifter.slot+" 长圆孔":"2 × Ø"+current.lifter.bore} · 孔距 {current.lifter.pitch} mm</dd>
                <dt>中心距自由边</dt><dd>{current.lifter.edge} mm</dd>
                <dt>孔排距门底</dt><dd>{current.lifter.bottom} mm</dd>
                <dt>距门内面</dt><dd>{current.lifter.standOff} mm · 试装</dd>
              </>}
              {current.stay&&<>
                {trying&&stayPoints&&positions.filter(p=>p.end==="top").map(({index})=>{
                  const leaf=positions.filter(p=>p.index===index),other=positions.filter(p=>p.index!==index&&stayPoints.includes(p.id));
                  const active=leaf.filter(p=>stayPoints.includes(p.id)),label=draft.model==="AE-202"?index?"左门":"右门":"安装位置";
                  return <Fragment key={index}><dt>{label}</dt><dd><SegmentedControl fullWidth label={label+"限位器"}
                    value={active.length===2?"both":active[0]?.end??"none"} options={[
                      {value:"both",label:"上下"},{value:"top",label:"仅上"},{value:"bottom",label:"仅下"},
                      ...(draft.model==="AE-202"?[{value:"none",label:"不装",disabled:!other.length}]:[])
                    ]} onValueChange={v=>setStayEdit(positions.filter(p=>p.index===index?v==="both"||p.end===v:stayPoints.includes(p.id)).map(p=>p.id))}/>
                  </dd></Fragment>;
                })}
                <dt>距铰链侧</dt><dd>{current.stay.side} mm</dd>
                <dt>开门限位</dt><dd>{current.stay.angle}° · 默认仅上</dd>
                <dt>长槽 / 止位孔</dt><dd>{current.stay.slotWidth} / Ø{current.stay.detent} mm</dd>
                <dt>固定孔参考</dt><dd>距对应端 {current.stay.top} mm · Ø{current.stay.hole} mm</dd>
              </>}
              {current.plinth&&<><dt>标准开口</dt><dd>{current.plinth.width} × {current.plinth.height} mm</dd>
                <dt>标准孔距</dt><dd>4 × Ø{current.plinth.bore} · {current.plinth.pitchX} × {current.plinth.pitchY} mm</dd>
                <dt>标准盖板</dt><dd>{current.plinth.coverWidth} × {current.plinth.coverHeight} × {current.plinth.coverGauge} mm</dd>
                {current.plinth.revision>=2&&<><dt>随开口调整</dt><dd>孔心外移 5 · 四周搭边 15 mm</dd></>}</>}
              {current.installed&&<><dt>已装</dt><dd>{current.installed.perUnit} {current.p.unit} / 台
                {current.installed.version!==current.p.version&&current.installed.version?" · V"+current.installed.version:""}</dd></>}
            </dl>
            {current.reason&&!((purchase||current.roofMount)&&trying&&test.result)&&<p className={candidate||current.installed?"":"cp-warn"}>{current.reason}</p>}
            {trying&&input&&<CheckFacts test={test} input={input}/>}
            {related&&<Button size="sm" variant="secondary" onClick={()=>view(related.p.id)}>查看{related.p.name}<ArrowRight size={15}/></Button>}
            {current.state==="尺寸不符"&&!!alternatives?.length&&<>
              <p>本柜可试装　{alternatives.map(i=>rails[i.p.code]?"L"+rails[i.p.code]:i.p.name).join("、")}</p>
              <Button size="sm" variant="secondary" onClick={()=>resetScope("candidate",current.category)}>查看适配型号<ArrowRight size={15}/></Button>
            </>}
            </>}
            {trying&&input&&!current.joint&&!current.foam&&!current.strip&&!current.brace&&<SelectionFacts input={input} test={test}/>}
          </aside>
        </div>}
      </section>}
      <footer className="cp-footer">
        <div className="cp-current">
          <small>{current?fitted||startId&&current.installed?"已装配":compare?"新版试装":trying?current.swap?"正在换装":"正在试装":"当前查看":chosen&&selected?.swap?selected.hint:"已选型号"}</small>
          <strong>{current?.joint&&trying?"动铰链管 · "+(jointTube==="auto"?current.joint.rule.defaultLength:jointTube)+" mm":current?.p.name||selected?.p.name||"尚未选择"}</strong>
          {!current&&selected&&<button aria-label="清除已选型号" type="button" onClick={clear}><X size={15}/></button>}
        </div>
        {showUnits&&min===max&&<span className="cp-quantity">每台 {liftPoints||stayPoints?qty:min} {selected.stay?"套":selected.joint?"根":selected.p.unit}</span>}
        {showUnits&&min!==max&&<label className="cp-quantity">{railEdit?"手动用量":"每台用量"}
          <span><button type="button" aria-label="减少用量" disabled={qty<=min} onClick={()=>quantity(String(Math.max(min,(Math.ceil((qty||min)/step)-1)*step)))}><Minus/></button>
            <input type="text" inputMode="numeric" value={units} onChange={e=>quantity(e.target.value)}
              aria-label="每台用量" aria-invalid={!!quantityIssue}/>
            <button type="button" aria-label="增加用量" disabled={qty>=max} onClick={()=>quantity(String(Math.min(max,(Math.floor((qty||0)/step)+1)*step)))}><Plus/></button></span>
          {selected.p.unit}</label>}
        {showUnits&&unitError&&<span role="status" className="cp-quantity-error">{unitError}</span>}
        {current&&(!trying||fitted) ? current.installed?<>
          <Button size="sm" variant="secondary" onClick={()=>locateInstalled(current)}><Focus size={15}/>定位</Button>
          {current.roofMode==="compare"&&<Button size="sm" onClick={()=>start(current)}>试装新版规则</Button>}
          {!current.local && current.p.selectable && current.installed.version===current.p.version && limits(current).max>limits(current).min &&
            <Button size="sm" variant="secondary" onClick={()=>{changeTarget(undefined);start(current);}}>修改用量</Button>}
          {!startId&&canReplace&&<Button size="sm" variant={current.roofMode==="compare"?"secondary":"primary"} onClick={()=>{changeTarget(current.p.id);resetScope("candidate",purchase&&isLock(current.p.code)?current.category:"");}}>更换型号</Button>}
        </>:candidate?<Button size="sm" onClick={()=>start(current)}><Box size={16}/>{current.swap?"预览换装":"整柜试装"}</Button>:
          <Button size="sm" variant="secondary" onClick={leave}>{startId?"返回结构选配":"返回选料目录"}</Button>:
          <>
            {compare&&<Button size="sm" variant="secondary" onClick={leave}>保留原版</Button>}
            {!startId&&trying&&!selected?.lifter&&!selected?.stay&&!selected?.joint&&!selected?.foam&&!selected?.plate&&!selected?.strip&&!selected?.brace&&!directionChanged&&!compare&&pass&&!unitError&&<Button size="sm" variant="secondary" onClick={choose}>选用此型号</Button>}
            {trying&&selected?.installed&&(startId||selected.lifter||selected.stay)&&<Button size="sm" variant="secondary" onClick={()=>locateInstalled(selected)}><Focus size={15}/>{startId?"定位到整柜":"定位"}</Button>}
            <Button size="sm" disabled={!pass||sameStay||sameLifter||sameFoam||sameStrip||sameBrace||sameQuantity||!!unitError||disabled||submitted} onClick={confirm}>
              {pass&&<Check size={16}/>}{caption}</Button>
          </>}
      </footer>
    </div>
  </DrawerContent>;
}
