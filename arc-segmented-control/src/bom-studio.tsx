import { useEffect, useRef, useState } from "react";
import { ChevronLeft, History, ListTree, Plus, RotateCcw, Undo2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { materialRequest, type MaterialCatalog, type PriceRecord } from "./price-library-api";
import { errorText } from "./standard-config";
import { useParts } from "./standard-rules";
import { installedTrialIds } from "./door-lock-policy";
import { freshDraft, type Draft, type Plan, type Page, type Panel, type PreviewStart, type Sheet, type Step, type Version } from "./bom-data";
import {crossSteps} from "./crossbar-layout";
import type {ApplyCross} from "./crossbar-studio";
import {innerSteps} from "./inner-door-layout";
import type {ApplyInner} from "./inner-door-studio";
import {deltaSteps} from "./interior-layout";
import type {ApplyInside} from "./interior-studio";
import {isRoof,outfitCodes} from "./outfit-layout";
import {defaultFixing,type Fixing} from "./fixing-layout";
import { FixModes } from "./fixing-modes";
import { Adjust, Params } from "./bom-forms";
import { Actual, HistoryList, Log, Summary, Tree } from "./bom-views";
import { AssemblyScene, AutomaticAssembly } from "./automatic-assembly";
import type { LinkSettings } from "./ae-linkage";
import { isAE } from "./fitting-layout";
import {planAssembly} from "./assembly-layout";
import {inspectCabinet} from "./cabinet-review";
import {exchange,exchangeSteps} from "./ae-choice";
import {suggest} from "./ae-smart";
import "./bom.css";

type Link = { context:{quote:string;line:string}; sheet:Sheet; plan:Plan; items:PriceRecord[]; templates:Version[];
  compute:(plan:Plan, signal?:AbortSignal)=>Promise<Sheet>; apply:(plan:Plan)=>void };
type Props={trial?:Draft;link?:Link;info:MaterialCatalog; scope:string;initial?:PreviewStart;close:()=>void};
const tabs = {actual:"实际配置",assembly:"三维装配",bom:"BOM 清单",log:"调整记录"};
type Exit = "new"|"close"|Version;

export function BomStudio({info,scope,initial,close,link,trial}:Props) {
  const [draft,setDraft]=useState<Draft>(()=>link ? {document:link.sheet.document,revision:link.sheet.revision,
    title:link.sheet.title,units:link.sheet.units,spec:link.sheet.spec,steps:link.plan.steps,template:link.plan.template}
    :trial??freshDraft(info,scope,initial));
  const [sheet,setSheet]=useState<Sheet|undefined>(link?.sheet);
  const {items:library,error:loadError}=useParts(!link,isAE(draft.spec.model),installedTrialIds(sheet?.rows));
  const items=link?.items||library;
  const compute=(v:Draft,signal?:AbortSignal)=>link?link.compute({steps:v.steps,template:v.template},signal)
    :materialRequest<Sheet>("bom",v,signal);
  const [proposal,compare]=useState<{next:Draft;result:Sheet;label:string;original:boolean;swap?:boolean}>();
  const [tuning,setTuning]=useState<LinkSettings>();
  const [focusItem,showItem]=useState<{id:string;index?:number}>();
  const [page,setPage]=useState<Page>(trial?"assembly":"actual");
  const [panel,setPanel]=useState<Panel>();
  const [busy,setBusy]=useState(false);
  const [readonly,setReadonly]=useState(false);
  const [historical,setHistorical]=useState(false);
  const [versions,setVersions]=useState<Version[]>();
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [dirty,setDirty]=useState(!!trial||!!initial?.selected.length);
  const [discard,setDiscard]=useState<Exit>();
  const focus=useRef(document.activeElement as HTMLElement);
  const area=useRef<HTMLDivElement>(null);
  const working=useRef(false);
  const invalid=!draft.spec.model||!Number.isInteger(draft.units)||draft.units<1||draft.units>10000||
    (["width","height","depth","baseHeight","thickness"] as const).some(k=>!Number.isFinite(draft.spec[k])||
      draft.spec[k]<(k==="baseHeight"?0:.01)||draft.spec[k]>100000);
  useEffect(()=>{
    if(sheet||readonly||invalid)return;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>{
      compute(draft,controller.signal)
        .then(output=>{if(!controller.signal.aborted)setSheet(output);})
        .catch(e=>{if(!controller.signal.aborted)setError(errorText(e));});
    },140);
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[draft,readonly,sheet,invalid]);
  const [cached,remember]=useState<Sheet>();
  const preview=sheet ?? (cached && cached.document===draft.document && cached.spec.model===draft.spec.model && !error ? cached : undefined);
  const pending=!sheet&&!invalid&&!error&&!readonly;
  const alert=loadError||error||(invalid?"请检查柜型、尺寸、板厚和台数。":"");
  const locked=busy||!!discard||!!proposal;
  function patch(partial:Partial<Draft>){
    if (sheet && page==="assembly") remember(sheet);
    setDraft(value=>({...value,...partial}));setSheet(undefined);setError("");setMessage("");setDirty(true);
  }
  function show(next:Page){
    setPage(next);area.current?.scrollTo(0,0);
  }
  function begin(value?:Panel){
    setPanel(value);setError("");setMessage("");
  }
  async function run(work:()=>Promise<void>){
    if(working.current)return;
    working.current=true;setBusy(true);setError("");setMessage("");
    try{await work();}catch(e){setError(errorText(e));}
    finally{working.current=false;setBusy(false);}
  }
  function adjust(step:Step){
    void run(async()=>{
      const rows=sheet?.rows.filter(r=>!r.depth)??[];
      const selected=rows.find(r=>r.id===step.id);
      const code=items.find(m=>m.id===(step.target??step.id))?.code??"";
      const roof=rows.find(r=>isRoof(r.code));
      const cover=rows.find(r=>r.code===outfitCodes.cover);
      if(step.type==="add"&&isRoof(code)&&roof)step={...step,type:"replace",target:step.id,id:roof.id,qty:1};
      const batch:Step[]=[];
      const swap=sheet&&step.type==="add"?exchange(sheet,code):undefined;
      const replacement=swap&&sheet?exchangeSteps(sheet,code,step):undefined;
      if(selected?.code===outfitCodes.base&&cover&&(step.type==="remove"||step.type==="replace"))
        batch.push({type:"remove",id:cover.id,reason:"随底座移除盖板"});
      batch.push(...(replacement??[step]));
      const performed=new Date().toISOString();
      const next={...draft,steps:[...draft.steps,...batch.map(x=>({...x,spec:draft.spec,units:draft.units,performed}))]};
      const output=await compute(next);
      if(swap){
        const chosen=output.rows.find(r=>!r.depth&&r.id===step.id);
        if(!chosen||output.rows.some(r=>!r.depth&&swap.some(v=>v.id===r.id)))throw new Error("请先核对顶部标配和调整记录");
        const added=output.rows.filter(r=>!r.depth&&!rows.some(v=>v.id===r.id));
        const list=(parts:typeof rows)=>parts.map(r=>r.name+" × "+r.perUnit).join("、");
        const label=list(swap)+" → "+list(added);
        compare({next,result:output,label,original:false,swap:true});
        setPanel(undefined);show("assembly");return;
      }
      if(step.type==="reset")showItem(undefined);
      if(["add","restore","replace","remove","quantity"].includes(step.type)){
        const target=step.target??(step.type==="restore"?sheet?.edits[step.id]?.id:step.id);
        const selected=output.fixingPlan?.stations.find(s=>s.item===target);
        const first=selected??(step.type==="remove"&&sheet?.fixingPlan?.stations.some(s=>s.item===target)
          ?output.fixingPlan?.stations[0]:undefined);
        const outer=output.fixingPlan?.outfit?.parts;
        const part=outer?.find(p=>p.item===target)??(step.type==="remove"&&sheet?.fixingPlan?.outfit?.parts.some(p=>p.item===target)?outer?.[0]:undefined);
        if(target&&(output.fixingPlan?.interior?.parts.some(p=>p.item===target)||output.fixingPlan?.innerDoor?.parts.some(p=>p.item===target)))showItem({id:target});
        else if(first||part)showItem({id:(part??first)!.item});
      }
      setTuning(undefined);setSheet(output);setDraft(next);setPanel(undefined);setDirty(true);
      setMessage(step.type==="reset"?"已按当前尺寸恢复标配":"已更新清单");
    });
  }
  function openSnapshot(data:Sheet,older=false){
    const spec={...data.spec,hinge:data.spec.hinge==="both"?"left":data.spec.hinge};
    showItem(undefined);
    setDraft({title:data.title,document:data.document,revision:data.revision,spec,units:data.units,steps:[]});
    setDirty(false);setReadonly(true);setHistorical(older);setSheet(data);setVersions(undefined);
    setPanel(undefined);setDiscard(undefined);show("bom");
  }
  function previewMove(){
    if(!sheet||locked||readonly||tuning)return;
    void run(async()=>{
      const rows=(v:Sheet)=>JSON.stringify(v.rows.map(r=>[r.id,r.quantity,r.price,r.priceVersion,r.basis,r.charged]));
      const labels:string[]=[];
      const done=new Date().toISOString();
      const latest=draft.steps.slice().reverse().find(v=>v.type==="add"||v.type==="replace");
      const recent=items.find(m=>m.id===(latest?.target??latest?.id))?.code;
      let result=sheet,next=draft;
      for(let i=0;i<8;i++){
        const advice=suggest(result,items,planAssembly(result,items),[],recent);
        if(!advice||labels.includes(advice.label))break;
        labels.push(advice.label);
        const step:Step={type:"linkage",id:draft.spec.model,settings:advice.settings,spec:draft.spec,
          units:draft.units,reason:"组合避让 · "+labels.join("，").slice(0,80),performed:done};
        next={...draft,steps:[...draft.steps,step]};
        result=await compute(next);
        if(rows(result)!==rows(sheet))throw new Error("物料或价档已变化，请先刷新清单");
        if(!result.warnings.length)break;
      }
      if(!labels.length||result.warnings.length){
        setMessage("当前组合无法安全移位，请检查规格或移除冲突件");
        show("assembly");return;
      }
      const issue=inspectCabinet(result,planAssembly(result,items)).notes.find(n=>n.level!=="待核");
      if(issue){setMessage("仍需核对 · "+issue.text);show("assembly");return;}
      compare({next,result,label:labels.join(" · "),original:false});
      show("assembly");
    });
  }
  function save(){
    if(!sheet?.check||sheet.warnings.length||readonly)return;
    if(link){
      link.apply({steps:draft.steps,template:draft.template,check:sheet.check});
      return;
    }
    void run(async()=>{
      const data=await materialRequest<Sheet>("bom-save",{...draft,check:sheet.check});
      openSnapshot(data);setMessage("已保存 V"+data.revision);
    });
  }
  function exit(target:Exit,confirmed=false){
    if(busy)return;
    if(!confirmed&&dirty){setDiscard(target);return;}
    setDiscard(undefined);
    if(target==="close"){close();return;}
    if(target==="new"){
      showItem(undefined);setVersions(undefined);setPanel(undefined);setReadonly(false);setHistorical(false);show("actual");
      setError("");setMessage("");setSheet(undefined);setDraft(freshDraft(info,scope));setDirty(false);return;
    }
    void run(async()=>{
      const data=await materialRequest<Sheet>("bom?id="+encodeURIComponent(target.document)+"&revision="+target.revision);
      openSnapshot(data,versions?.some(v=>v.document===target.document&&v.revision>target.revision));
    });
  }
  function back(){
    if(busy)return;
    if(proposal){compare(undefined);return;}
    if(tuning){setTuning(undefined);return;}
    if(discard){setDiscard(undefined);return;}
    if(panel){begin();return;}
    if(versions){setVersions(undefined);setError("");return;}
    exit("close");
  }
  function reprice(){
    setReadonly(false);patch({});show("log");setMessage("按当前价格和规则重算，原版保留");
  }
  const canAssemble=isAE(draft.spec.model) && (!!link || items.some(p=>p.meshUrl));
  const active=page==="assembly"&&!canAssemble?"actual":page;
  const View=active==="actual"?Actual:active==="bom"?Tree:Log;
  const change=readonly||locked?undefined:begin;
  const applyPoints:import("./fastening-studio").ApplyPoints=async(steps,fixing,focus)=>{
    if(!sheet?.linkage||locked||readonly)throw new Error("清单正在更新");
    const performed=new Date().toISOString();
    steps.push({type:"linkage",id:sheet.spec.model,settings:{...sheet.linkage.settings,fixing}});
    const next={...draft,steps:[...draft.steps,...steps.map(step=>({...step,spec:draft.spec,units:draft.units,performed,reason:"调整内门与资料盒"}))]};
    const output=await compute(next);
    const issue=output.structurePlan?.fastening?.issues[0]||output.fixingPlan?.innerDoor?.issues[0];
    if(issue)throw new Error(issue);
    if(output.structurePlan?.fastening?.boxes.length!==fixing.structure?.fastening?.boxes.length&&
      (output.structurePlan?.fastening?.boxes.length||fixing.structure?.fastening?.boxes.length))throw new Error("请核对资料盒用量和适用柜型");
    showItem(focus?{id:focus}:undefined);
    setSheet(output);setDraft(next);setDirty(true);setError("");setMessage("已更新内门与资料盒");
  };
  const applyInner:ApplyInner=async(config,remove)=>{
    if(!sheet?.linkage||locked||readonly)throw new Error("清单正在更新");
    const steps=innerSteps(sheet,items,!remove);
    if(!remove){
      const settings=sheet.linkage.settings;
      const fixing={...(sheet.fixingPlan?.settings??settings.fixing??defaultFixing),innerDoor:config};
      steps.push({type:"linkage",id:sheet.spec.model,settings:{...settings,fixing}});
    }
    const performed=new Date().toISOString();
    const reason="内门组件 · "+(remove?"移除整套":sheet.fixingPlan?.innerDoor?.complete?"调整位置":"成套装配");
    const next={...draft,steps:[...draft.steps,...steps.map(s=>({...s,reason,performed,spec:draft.spec,units:draft.units}))]};
    const output=await compute(next);
    const plan=output.fixingPlan?.innerDoor;
    if(remove?!!plan:!plan?.complete||plan.issues.length)throw new Error(plan?.issues[0]||"请核对内门物料及用量");
    const leaf=plan?.parts.find(p=>p.kind==="leaf");
    showItem(leaf?{id:leaf.item}:undefined);
    setSheet(output);setDraft(next);setDirty(true);setError("");setMessage(remove?"已移除内门组件":"已更新内门组件");
  };
  const applyRows=async(kind:"crossbars"|"interior",steps:Step[],count:number,fixing:Fixing,focus?:string)=>{
    if(!sheet?.linkage||locked||readonly)throw new Error("清单正在更新");
    const label=kind==="crossbars"?"面板与支架":"柜内安装";
    steps.push({type:"linkage",id:sheet.spec.model,settings:{...sheet.linkage.settings,fixing},reason:label+" · 调整位置"});
    const performed=new Date().toISOString();
    const next={...draft,steps:[...draft.steps,...steps.map(s=>({...s,performed,spec:draft.spec,units:draft.units}))]};
    const output=await compute(next);
    const layout=output.fixingPlan?.[kind];
    const issue=layout?.parts.find(p=>p.issue);
    if(issue)throw new Error(issue.name+" · "+issue.issue);
    if((layout?.parts.length??0)!==count)throw new Error("清单用量已变化，请重新核对");
    const selected=layout?.parts.find(p=>p.item+"/"+p.index===focus);
    showItem(selected?{id:selected.item,index:selected.index}:undefined);
    setSheet(output);setDraft(next);setDirty(true);setError("");setMessage("已更新"+(kind==="crossbars"?label:"柜内件"));
  };
  const applyInside:ApplyInside=async(entries,fixing,focus)=>{
    if(!sheet)throw new Error("清单正在更新");
    await applyRows("interior",deltaSteps(sheet,items,entries),entries.length,fixing,focus);
  };
  const applyCross:ApplyCross=async(entries,fixing,focus)=>{
    if(!sheet)throw new Error("清单正在更新");
    await applyRows("crossbars",crossSteps(sheet,items,entries),entries.length,fixing,focus);
  };
  function undoLast(){
    let n=draft.steps.length-1;
    const last=draft.steps[n];
    if(last?.performed&&n>0&&draft.steps[n-1].performed===last.performed&&draft.steps[n-1].reason==="随底座移除盖板")n--;
    if(last?.reason?.startsWith("内门组件 · ")&&last.performed){
      while(n>0&&draft.steps[n-1].performed===last.performed&&draft.steps[n-1].reason===last.reason)n--;
    }
    for(const prefix of ["顶部换装 · ","组合避让 · "])if(last?.reason?.startsWith(prefix)&&last.performed){
      while(n>0&&draft.steps[n-1].performed===last.performed&&draft.steps[n-1].reason?.startsWith(prefix))n--;
    }
    for(const label of ["柜内安装 · ","面板与支架 · "])if(last?.reason===label+"调整位置"&&last.performed){
      while(n>0&&draft.steps[n-1].performed===last.performed&&draft.steps[n-1].reason?.startsWith(label))n--;
    }
    patch({steps:draft.steps.slice(0,n)});
  }
  function assemblyView(){
    if (!preview) return <div className="bom-pending" role="status">{pending?"正在装配…":""}</div>;
    if(proposal){
      const selected=proposal.original?preview:proposal.result;
      return link?<AutomaticAssembly sheet={selected} context={link.context}/>:<AssemblyScene sheet={selected} records={items}/>;
    }
    const tune=!readonly&&preview.linkage?{value:tuning,edit:setTuning,busy:locked,
      apply:()=>tuning&&adjust({type:"linkage",id:preview.spec.model,settings:tuning})}:undefined;
    const onOutfit=!readonly&&!locked&&preview.linkage?(fixing:Fixing)=>adjust({type:"linkage",id:preview.spec.model,
      settings:{...preview.linkage!.settings,fixing}}):undefined;
    const onStructure=readonly?undefined:async(settings:LinkSettings,controls:boolean|"entry"=false)=>{
      if(locked||!sheet?.linkage)throw new Error("清单正在更新");
      const step:Step={type:"linkage",id:sheet.spec.model,settings,reason:controls==="entry"?"调整底部进线":controls?"调整门控与照明":"调整基础结构",spec:draft.spec,
        units:draft.units,performed:new Date().toISOString()};
      const next={...draft,steps:[...draft.steps,step]};
      const output=await compute(next);
      const issue=output.structurePlan?.entry?.issues[0]||output.structurePlan?.controls?.issues[0]||output.structurePlan?.issues[0]||output.fixingPlan?.issues.find(v=>/螺柱|安装板或折边/.test(v));
      if(issue||!output.structurePlan)throw new Error(issue||"请核对柜体规格");
      setSheet(output);setDraft(next);setDirty(true);setError("");setMessage(controls==="entry"?"已更新底部进线":controls?"已更新门控与照明":"已调整基础结构");
    };
    const onPanels=readonly?undefined:async(settings:LinkSettings,reselect:boolean)=>{
      if(locked||!sheet?.linkage)throw new Error("清单正在更新");
      const step:Step={type:"linkage",id:sheet.spec.model,settings,panelLock:reselect,reason:"调整门板与通风",
        spec:draft.spec,units:draft.units,performed:new Date().toISOString()};
      const next={...draft,steps:[...draft.steps,step]};
      const output=await compute(next),plan=output.structurePlan?.panels;
      const issue=plan?.issues[0]||output.lockPlan?.find(v=>v.issue)?.issue;
      if(issue||!plan)throw new Error(issue||"请重新核对柜体规格");
      setSheet(output);setDraft(next);setDirty(true);setError("");setMessage("已更新门板与通风");
      showItem(undefined);
    };
    const props={sheet:preview,avoid:!readonly&&!locked&&!tuning&&sheet?.linkage?previewMove:undefined,onPoints:readonly?undefined:applyPoints,onPanels,onStructure,change,refreshing:!sheet||busy,tune,focusItem,onOutfit,onCross:readonly?undefined:applyCross,onInner:readonly?undefined:applyInner,onInterior:readonly?undefined:applyInside};
    return link ? <AutomaticAssembly {...props} context={link.context}/> : <AssemblyScene {...props} records={items}/>;
  }
  const edits=Object.keys(sheet?.edits||{}).length;
  const title=link?"调整物料 BOM":versions?"历史清单":"非标与 BOM"+(draft.revision?" · V"+draft.revision:"");
  return <Dialog open onOpenChange={open=>{if(!open)back();}}>
    <DialogContent className="arc-workbench-theme mat-dialog bom-dialog" title={title} closeLabel="关闭"
      description={link?"沿用报价明细的柜型、尺寸和台数":versions?"按账号保存 · 已存版本保持原价与用量":readonly?"已保存快照 · "+sheet?.actor:"仅调整本清单 · 不写入报价或工程"}
      onCloseAutoFocus={e=>{if(focus.current?.isConnected){e.preventDefault();focus.current.focus({preventScroll:true});}}}>
      <div className="bom-layout" data-focused={!!panel||!!versions||undefined}>
        <Params freezeModel={!!tuning} draft={draft} info={info} snapshot={readonly?sheet?.cabinet:undefined} disabled={!!link||locked||readonly||!!panel||!!versions} patch={patch}/>
        <div className="bom-work">
          {versions?<div className="bom-scroll"><HistoryList versions={versions} load={v=>exit(v)} busy={locked}/></div>
          :panel&&sheet?<Adjust panel={panel} sheet={sheet} items={items} info={info} busy={busy}
            cancel={()=>begin()} submit={adjust} error={error}/>
          :<>
            <div className="bom-line bom-nav">
              {(Object.keys(tabs) as Page[]).filter(k=>k!=="assembly"||canAssemble).map(k=><button type="button" key={k} disabled={!!tuning||locked} aria-pressed={active===k}
                onClick={()=>show(k)}>{tabs[k]}{k==="log"&&edits>0?" · "+edits:""}</button>)}
            </div>
            {!proposal&&sheet&&isAE(sheet.spec.model)&&!readonly&&(active==="assembly"||active==="actual")&&
              <FixModes sheet={sheet} info={info} items={items} change={adjust} disabled={locked||!!tuning}/>}
            {active==="assembly"?null:sheet?<Summary sheet={sheet}/>:<div className="bom-pending" role="status">{pending?"正在核对用量…":"—"}</div>}
            {proposal?<div className="ae-advice" role="status">
              <strong>{proposal.label}</strong>
              <div className="ae-split">
                <button type="button" aria-pressed={proposal.original} onClick={()=>compare({...proposal,original:true})}>{proposal.swap?"原配置":"原位置"}</button>
                <button type="button" aria-pressed={!proposal.original} onClick={()=>compare({...proposal,original:false})}>{proposal.swap?"换装后":"避让后"}</button>
              </div>
            </div>:sheet&&sheet.warnings.length>0&&<div role="alert" className="bom-issues">
              {canAssemble&&!readonly&&!tuning&&sheet.linkage&&
                !sheet.warnings.every(v=>/净宽不足|内门空间不足|遮挡吊环|净深 .*放不下|底座试装需要/.test(v))&&
                <Button size="sm" className="ae-suggest" type="button" disabled={locked} onClick={previewMove}>预览避让</Button>}
              <p>{sheet.warnings[0]}</p>
              {sheet.warnings.length>1&&<details><summary>另有 {sheet.warnings.length-1} 项</summary>
                {sheet.warnings.slice(1).map((v,n)=><p key={n}>{v}</p>)}</details>}
            </div>}
            {!proposal&&!tuning&&!!sheet?.dormant.length&&page!=="log"&&<button className="bom-text" type="button" onClick={()=>show("log")}>
              当前尺寸下有 {sheet.dormant.length} 项调整未启用 · 查看记录</button>}
            <div className="bom-scroll" ref={area} aria-busy={pending}>
              {active==="assembly" ? assemblyView() : sheet&&<View sheet={sheet} items={items} edit={change}/>}
            </div>
          </>}
        </div>
      </div>
      {!panel&&<>
        {alert&&<div className="bom-line mat-warning" role="alert"><span className="bom-fill">{alert}</span>
          {!readonly&&!invalid&&!versions&&!loadError&&<Button type="button" size="sm" variant="secondary"
            disabled={locked} onClick={()=>patch({})}>重新预览</Button>}</div>}
        <div className="bom-line bom-footer">
          {proposal?<><small className="bom-fill">{proposal.swap?proposal.result.warnings[0]||"仅本清单 · 确认后按各自价档重算":"原库数量与价档不变 · 试装配套待核"}</small>
            <Button type="button" size="sm" variant="ghost" onClick={back}>取消</Button>
            <Button type="button" size="sm" disabled={proposal.original||!!proposal.swap&&!!proposal.result.warnings.length} onClick={()=>{
              setSheet(proposal.result);setDraft(proposal.next);setDirty(true);compare(undefined);setMessage(proposal.swap?"已换装 · 可撤销":"已应用避让 · 可撤销");
            }}>应用到清单</Button></>:tuning?<><small className="bom-fill" role="status">正在试调 · 仅本清单</small>
            {(!preview||!sheet)&&<Button size="sm" type="button" variant="ghost" onClick={back}>取消试调</Button>}</>
          :discard?<><span role="alert" className="bom-fill">放弃未保存的调整？</span>
            <Button type="button" size="sm" variant="ghost" onClick={()=>exit(discard,true)}>放弃修改</Button>
            <Button type="button" size="sm" onClick={()=>setDiscard(undefined)}>保留修改</Button></>
          :versions?<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={back}><ChevronLeft size={15}/>返回清单</Button>
          :<>
            {link?<>{!!link.templates.length&&<select aria-label="带入我的清单" className="bom-template"
              value={draft.template?draft.template.document+"@"+draft.template.revision:""} disabled={busy}
              onChange={e=>{
                const choice=link.templates.find(v=>v.document+"@"+v.revision===e.target.value);
                if(draft.steps.length&&!window.confirm("带入后将替换当前未保存的物料调整，继续吗？"))return;
                patch({steps:[],template:choice?{document:choice.document,revision:choice.revision}:undefined});
              }}>
              <option value="">当前明细 · 可带入我的清单</option>
              {link.templates.map(v=><option key={v.document+"@"+v.revision} value={v.document+"@"+v.revision}>
                {v.title} · V{v.revision}</option>)}
            </select>}</>:<>
            <Button type="button" size="sm" variant="ghost" disabled={busy}
              onClick={()=>void run(async()=>setVersions(await materialRequest<Version[]>("bom")))}><History size={15}/>历史清单</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>exit("new")}><Plus size={15}/>新建</Button></>}
            {!readonly&&draft.steps.length>0&&<Button type="button" size="sm" variant="ghost" disabled={busy}
              onClick={undoLast}><Undo2 size={14}/>撤销上步</Button>}
            <small className="bom-fill" role="status">{message||(link?"随明细一起保存":!readonly&&dirty?"未保存":"")}</small>
            {readonly?historical?<small>历史版本 · 只读</small>:
              <Button type="button" size="sm" disabled={busy} onClick={reprice}><RotateCcw size={14}/>按现价继续调整</Button>
            :<Button type="button" size="sm" onClick={save} disabled={locked||!sheet||!!alert||!!sheet.warnings.length}>
              <ListTree size={16}/>{busy?"处理中…":link?"应用到明细":"保存版本"}</Button>}
          </>}
        </div>
      </>}
    </DialogContent>
  </Dialog>;
}
