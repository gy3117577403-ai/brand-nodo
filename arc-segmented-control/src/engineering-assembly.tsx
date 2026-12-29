import { OrderElapsed } from "./engineering-order";
import { assemblyDiff } from "./assembly-edit-model";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CabinetMaterialSummary } from "./cabinet-material-list";
import { difference, type CabinetEditor } from "./assembly-choices";
import { localRoof } from "./assembly-layout";
import {activeHoles} from "./hole-policy";
import { previewAssembly, previewLocalBom, type CabinetBoard, type CabinetDraft } from "./engineering-api";
import { draftScope, recoverable } from "./draft-journal";
import { matchesCabinet } from "./fitting-geometry";
import { getSpec } from "./fitting-layout";
import type { LockPlan, LockRules } from "./lock-pattern";
import { AssemblyScene } from "./automatic-assembly";
import { fittingCandidate, useFittingData } from "./fitting-data";
import type { Sheet } from "./bom-data";
import type { MeshData, TrialItem } from "./fitting-layout";

type Props={
  materialHost?: HTMLDivElement | null;
  originalBoards?:readonly CabinetBoard[];draftBoards?:readonly CabinetBoard[];
  originalSheet?:Sheet;onQuestion?:(name:string)=>void;
  originalActive?: boolean;
  stock?:CabinetDraft["sheetStock"];
  live:ReturnType<typeof usePlateLocks>;retryLive:()=>void;
  onApply:CabinetEditor["apply"];replace:CabinetEditor["replace"];startEdit?:()=>void;undo?:()=>void;
  readOnly:boolean; reviewOpen:boolean; onReviewClose:(adjust?:boolean)=>void;
  onFixing:(settings:import("./fixing-layout").Fixing,reselect?:boolean,position?:boolean)=>void;
  locateRequest?:number;onSnapshot?:(value:{project:string;revision:number;sheet:Sheet})=>void;
  project:string; onHinge:(settings:import("./hinge-layout").HingeSettings)=>void; onLock:(rules:LockRules)=>void; revision?:number; frozen?:Sheet; savedHoles?:CabinetDraft['holes']; draft?:CabinetDraft; items:TrialItem[];
  cabinet?:MeshData; fallback:ReactNode; selectedId:string; onPick:(v:string)=>void; onAdjust:(id:string)=>void;
};

export const assemblyKey=(project:string,draft:CabinetDraft|undefined,attempt:number)=>
  JSON.stringify([project,attempt,draft?.model,draft?.doorHinge,draft?.dimensions,draft?.sheetStock,draft?.parts,draft?.holes,draft?.holeReview,draft?.lockRules,draft?.fixingSettings,draft?.assemblyOptions,draft?.hingeSettings,draft?.mountUpdates]);

export function usePlateLocks(project:string,draft?:CabinetDraft,attempt=0,checked?:{current?:{key:string;sheet:Sheet}}) {
  const previousProject=useRef("");
  const [result,update]=useState<{key:string;sheet?:Sheet;groups:LockPlan[];structure?:Sheet["structurePlan"];fixings?:CabinetDraft["holes"];issue?:string;error?:string}>();
  const key=assemblyKey(project,draft,attempt);
  useEffect(()=>{
    // Consume a direct choice's preflight once. If editing also moved a
    // hole or a follower, ask the server about the actual final draft.
    const accepted=checked?.current;
    if(checked)checked.current=undefined;
    if (!draft) return;
    const ac=new AbortController();
    const delay=previousProject.current===project?180:0;
    previousProject.current=project;
    const apply=(s:Sheet)=>{if(!ac.signal.aborted)update({key,sheet:s,groups:s.lockPlan??[],structure:s.structurePlan,fixings:[...s.fixingPlan?.holes??[],...s.structurePlan?.panels?.holes??[],...s.structurePlan?.entry?.holes??[],...s.structurePlan?.fastening?.holes??[]],
        issue:s.structurePlan?.fastening?.issues[0]||s.structurePlan?.entry?.issues[0]||
          s.structurePlan?.controls?.issues[0]||s.structurePlan?.panels?.issues[0]||
          s.structurePlan?.issues[0]||s.fixingPlan?.issues[0]});};
    if(accepted?.key===key){apply(accepted.sheet);return;}
    const preview=()=>previewAssembly(project,draft,ac.signal).then(apply).catch(err=>{
      if(ac.signal.aborted)return;
      if(recoverable(err)&&draftScope("cabinet",project)){
        timer=window.setTimeout(preview,3000);
        return;
      }
      update({key,groups:[],error:err.message||"联动孔预览不可用，请在三维装配核对。"});
    });
    let timer=window.setTimeout(preview,delay);
    return ()=>{ac.abort();window.clearTimeout(timer);};
  },[key,attempt]);
  return result?.key===key?result:undefined;
}

export function EngineeringAssembly({originalBoards,draftBoards,originalSheet,onQuestion,materialHost,originalActive,stock,locateRequest,onSnapshot,live,retryLive,project,onApply,replace,startEdit,undo,readOnly,reviewOpen,onReviewClose,onLock,onHinge,onFixing,revision,frozen,savedHoles,draft,items,cabinet,fallback,selectedId,onPick,onAdjust}:Props){
  const [result,update]=useState<{key:string;project:string;sheet?:Sheet;error?:string}>();
  const [attempt,retry]=useState(0);
  const [pending,setPending]=useState<{id:string;label:string;project:string;revision?:number}>();
  const [original,showOriginal]=useState(false);
  useEffect(()=>{showOriginal(false);setPending(undefined);},[project,revision]);
  useEffect(()=>{if(!draft)showOriginal(false);},[!!draft]);
  // A resumed draft can load before its archived scene was ever mounted.
  useEffect(()=>{
    if(!draft||originalSheet||!materialHost||!revision||!onSnapshot)return;
    const controller=new AbortController();
    previewLocalBom(project,revision,controller.signal).then(sheet=>{
      if(!controller.signal.aborted)onSnapshot({project,revision,sheet});
    }).catch(()=>{/* The active draft remains usable if the archive is unavailable. */});
    return ()=>controller.abort();
  },[project,revision,!!draft,materialHost,originalSheet,onSnapshot]);
  const comparison=useMemo(()=>draft&&originalSheet&&live?.sheet&&materialHost?
    {revision,original,show:showOriginal,rows:assemblyDiff(originalSheet,live.sheet,originalBoards,draftBoards)}:undefined,
    [project,revision,originalSheet,live?.sheet,original,materialHost,!!draft,originalBoards,draftBoards]);
  const viewing=!!(originalSheet&&comparison?.original);
  // Keep the last matching scene while server-side hole and keeper checks settle.
  const inputs=draft && {model:draft.model,doorHinge:draft.doorHinge,dimensions:draft.dimensions,
    mountUpdates:draft.mountUpdates,
    sheetStock:draft.sheetStock,parts:draft.parts,holes:draft.holes,holeReview:draft.holeReview,lockRules:draft.lockRules,hingeSettings:draft.hingeSettings,fixingSettings:draft.fixingSettings,assemblyOptions:draft.assemblyOptions};
  const key=JSON.stringify([project,revision,inputs]);
  useEffect(()=>{
    if(draft){
      if(live)update({key,project,sheet:live.sheet,error:live.error});
      return;
    }
    if(frozen || !revision)return;
    const controller=new AbortController(), signal=controller.signal;
    const timer=window.setTimeout(()=>{
      const job=inputs ? previewAssembly(project,inputs,signal) : previewLocalBom(project,revision!,signal);
      job.then(sheet=>{if(!signal.aborted)update({key,project,sheet});})
        .catch(e=>{if(!signal.aborted)update({key,project,error:e.message||"装配清单暂不可用"});});
    },draft?180:0);
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[key,frozen,attempt,live]);
  const current=result?.key===key?result:undefined;
  const sheet=(!draft && frozen) || current?.sheet;
  useEffect(()=>{
    if(!draft&&!frozen&&sheet&&revision)onSnapshot?.({project,revision,sheet});
  },[project,revision,sheet,draft,frozen,onSnapshot]);
  // Draft model is already known. Fetch its eligible materials while resolving the
  // project BOM. Archived jobs still use the model on their own frozen revision.
  const model=sheet?.spec.model??draft?.model;
  const {records:catalog,status}=useFittingData(model?{model}:undefined,!!model,"project",sheet?.rows??draft?.parts);
  const preview=viewing?originalSheet:sheet || (draft && result?.project===project && result.sheet?.spec.model===draft.model ? result.sheet : draft?originalSheet:undefined);
  const records=useMemo(()=>{
    // Secondary views can recalculate placements from these records. Include
    // just the installed local model, never a different or newer catalogue entry.
    const roof=preview?.rows.find(localRoof);
    const plinth=preview?.fixingPlan?.outfit?.parts.filter(p=>p.windows!==undefined||p.kind==="cover"&&p.parent);
    return catalog.filter(m=>fittingCandidate(m) || plinth?.some(p=>p.item===m.id) || (roof && m.id===roof.id && m.code===roof.code &&
      m.modelCode===roof.modelCode && m.version===roof.modelVersion && m.fitting && m.meshUrl));
  },[catalog,preview]);
  const previous=useRef<{sheet:Sheet;project:string}|undefined>(undefined);
  const [notice,notify]=useState<string[]>();
  useEffect(()=>{
    if(!sheet)return;
    const prior=previous.current;
    previous.current=draft?{sheet,project}:undefined;
    if(!draft||!prior||prior.project!==project){notify(undefined);return;}
    const a=prior.sheet.spec,b=sheet.spec;
    if(["width","height","depth","model","hinge","material"].some(k=>a[k as keyof typeof a]!==b[k as keyof typeof b])){
      const details=difference(prior.sheet,sheet);
      if(draft.assemblyOptions?.actions?.length||draft.parts.length||draft.fixingSettings?.structure?.panels)
        details.push("已保留本柜的手动设置");
      notify(details.length?details:["件数不变，已重算位置和尺寸"]);
    }else notify(undefined);
  },[sheet,project,!!draft]);
  const pendingList = materialHost && !sheet && createPortal(
    <CabinetMaterialSummary message={current?.error || <OrderElapsed label="正在读取装配清单"/>} />, materialHost);
  if (!sheet && current?.error) return <>
    {pendingList}
    <div className="bom-line mat-warning" role="alert">自动装配待核对 · {current.error}
      {undo&&<button type="button" onClick={undo}>撤销上一步</button>}
      <button type="button" onClick={()=>{update(undefined);if(draft)retryLive();else retry(n=>n+1);}}>重试</button></div>
    {fallback}
  </>;
  if(!preview) return <>{pendingList}<div className="eng-plate-empty" role="status"><OrderElapsed label="正在匹配柜型与装配件"/></div></>;
  const spec=getSpec({model:preview.spec.model,dimensions:preview.spec,doorHinge:preview.spec.hinge});
  const editable=draft&&!readOnly&&!viewing;
  return <AssemblyScene key={project} sheet={preview} refreshing={!sheet} items={viewing?[]:items} records={records} projectCatalog={catalog} status={status}
    materialHost={materialHost} originalActive={originalActive}
    engineering={{stock,project,listHost:materialHost,comparison,onQuestion,pending:pending?.project===project&&pending.revision===revision?pending:undefined,
      schedule:(id,label)=>{if(startEdit){setPending({id,label,project,revision});startEdit();}},consume:()=>setPending(undefined),
      draft:editable?draft:undefined,apply:onApply,replace,startEdit,undo,refreshMounts:editable?retryLive:undefined,
      revision:draft?undefined:revision,frozen:!!frozen&&!draft,notice,dismiss:()=>notify(undefined)}}
    reviewOpen={reviewOpen} onReviewClose={onReviewClose}
    cabinet={matchesCabinet(spec,cabinet)?cabinet:undefined} gauge={draft?.sheetStock.door?.thickness}
    fixingSettings={viewing?undefined:draft?.fixingSettings} onFixing={editable?onFixing:undefined}
    hingeSettings={viewing?undefined:draft?.hingeSettings} onHinge={editable?onHinge:undefined}
    manualHoles={!viewing&&draft?activeHoles(draft):undefined} savedHoles={!viewing&&draft?undefined:savedHoles} lockRules={viewing?undefined:draft?.lockRules} onLock={editable?onLock:undefined}
    locateRequest={locateRequest} selectedId={selectedId} onPick={onPick} onAdjust={editable?onAdjust:undefined}/>;
}
