import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { difference, type CabinetEditor } from "./assembly-choices";
import { localRoof } from "./assembly-layout";
import {activeHoles} from "./hole-policy";
import { previewAssembly, previewLocalBom, type CabinetDraft } from "./engineering-api";
import { matchesCabinet } from "./fitting-geometry";
import { getSpec } from "./fitting-layout";
import type { LockPlan, LockRules } from "./lock-pattern";
import { AssemblyScene } from "./automatic-assembly";
import { fittingCandidate, useFittingData } from "./fitting-data";
import type { Sheet } from "./bom-data";
import type { MeshData, TrialItem } from "./fitting-layout";

type Props={
  stock?:CabinetDraft["sheetStock"];
  live:ReturnType<typeof usePlateLocks>;retryLive:()=>void;
  onApply:CabinetEditor["apply"];replace:CabinetEditor["replace"];startEdit?:()=>void;undo?:()=>void;
  readOnly:boolean; reviewOpen:boolean; onReviewClose:(adjust?:boolean)=>void;
  onFixing:(settings:import("./fixing-layout").Fixing,reselect?:boolean,position?:boolean)=>void;
  project:string; onHinge:(settings:import("./hinge-layout").HingeSettings)=>void; onLock:(rules:LockRules)=>void; revision?:number; frozen?:Sheet; savedHoles?:CabinetDraft['holes']; draft?:CabinetDraft; items:TrialItem[];
  cabinet?:MeshData; fallback:ReactNode; selectedId:string; onPick:(v:string)=>void; onAdjust:(id:string)=>void;
};

export function usePlateLocks(project:string,draft?:CabinetDraft,attempt=0) {
  const previousProject=useRef("");
  const [result,update]=useState<{key:string;sheet?:Sheet;groups:LockPlan[];structure?:Sheet["structurePlan"];fixings?:CabinetDraft["holes"];issue?:string;error?:string}>();
  const key=JSON.stringify([project,attempt,draft?.model,draft?.doorHinge,draft?.dimensions,draft?.sheetStock,draft?.parts,draft?.holes,draft?.holeReview,draft?.lockRules,draft?.fixingSettings,draft?.assemblyOptions,draft?.hingeSettings,draft?.mountUpdates]);
  useEffect(()=>{
    if (!draft) return;
    const ac=new AbortController();
    const delay=previousProject.current===project?180:0;
    previousProject.current=project;
    const timer=window.setTimeout(()=>previewAssembly(project,draft,ac.signal)
      .then(s=>{if(!ac.signal.aborted)update({key,sheet:s,groups:s.lockPlan??[],structure:s.structurePlan,fixings:[...s.fixingPlan?.holes??[],...s.structurePlan?.panels?.holes??[],...s.structurePlan?.entry?.holes??[],...s.structurePlan?.fastening?.holes??[]],
        issue:s.structurePlan?.fastening?.issues[0]||(s.structurePlan?.fastening?.pending?"请在三维装配中核对内门与资料盒固定点。":"")||
          s.structurePlan?.entry?.issues[0]||(s.structurePlan?.entry?.pending?"请先在三维装配中核对底板开口和固定点。":"")||
          s.structurePlan?.controls?.issues[0]||(s.structurePlan?.controls?.pending?"请先在三维装配中核对顶板种焊。":"")||
          s.structurePlan?.panels?.issues[0]||(s.structurePlan?.panels?.pending.length?"请先在三维装配中核对图纸孔组。":"")||s.structurePlan?.issues[0]||s.fixingPlan?.issues[0]||(s.fixingPlan?.outfit?.pending?"请在三维装配中核对底座与防雨顶孔位。":undefined)});})
      .catch(err=>{if(!ac.signal.aborted)update({key,groups:[],error:err.message||"联动孔预览不可用，请在三维装配核对。"});}),delay);
    return ()=>{ac.abort();window.clearTimeout(timer);};
  },[key,attempt]);
  return result?.key===key?result:undefined;
}

export function EngineeringAssembly({stock,live,retryLive,project,onApply,replace,startEdit,undo,readOnly,reviewOpen,onReviewClose,onLock,onHinge,onFixing,revision,frozen,savedHoles,draft,items,cabinet,fallback,selectedId,onPick,onAdjust}:Props){
  const [result,update]=useState<{key:string;project:string;sheet?:Sheet;error?:string}>();
  const [attempt,retry]=useState(0);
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
  // Draft model is already known. Fetch its eligible materials while resolving the
  // project BOM. Archived jobs still use the model on their own frozen revision.
  const model=sheet?.spec.model??draft?.model;
  const {records:catalog,status}=useFittingData(model?{model}:undefined,!!model,"project");
  const preview=sheet || (draft && result?.project===project && result.sheet?.spec.model===draft.model ? result.sheet : undefined);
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
  if (!sheet && current?.error) return <>
    <div className="bom-line mat-warning" role="alert">自动装配待核对 · {current.error}
      {undo&&<button type="button" onClick={undo}>撤销上一步</button>}
      <button type="button" onClick={()=>{update(undefined);if(draft)retryLive();else retry(n=>n+1);}}>重试</button></div>
    {fallback}
  </>;
  if(!preview) return <div className="eng-plate-empty" role="status">正在匹配柜型与装配件…</div>;
  const spec=getSpec({model:preview.spec.model,dimensions:preview.spec,doorHinge:preview.spec.hinge});
  const editable=draft&&!readOnly;
  return <AssemblyScene sheet={preview} refreshing={!sheet} items={items} records={records} projectCatalog={catalog} status={status}
    engineering={{stock,project,draft:editable?draft:undefined,apply:onApply,replace,startEdit,undo,refreshMounts:editable?retryLive:undefined,
      revision:draft?undefined:revision,frozen:!!frozen&&!draft,notice,dismiss:()=>notify(undefined)}}
    reviewOpen={reviewOpen} onReviewClose={onReviewClose}
    cabinet={matchesCabinet(spec,cabinet)?cabinet:undefined} gauge={draft?.sheetStock.door?.thickness}
    fixingSettings={draft?.fixingSettings} onFixing={editable?onFixing:undefined}
    hingeSettings={draft?.hingeSettings} onHinge={editable?onHinge:undefined}
    manualHoles={draft?activeHoles(draft):undefined} savedHoles={draft?undefined:savedHoles} lockRules={draft?.lockRules} onLock={editable?onLock:undefined}
    selectedId={selectedId} onPick={onPick} onAdjust={editable?onAdjust:undefined}/>;
}
