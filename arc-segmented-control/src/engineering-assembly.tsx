import { useEffect, useState, type ReactNode } from "react";
import { previewAssembly, previewLocalBom, type CabinetDraft } from "./engineering-api";
import { matchesCabinet } from "./fitting-geometry";
import { getSpec } from "./fitting-layout";
import type { LockPlan, LockRules } from "./lock-pattern";
import { AutomaticAssembly } from "./automatic-assembly";
import type { Sheet } from "./bom-data";
import type { MeshData, TrialItem } from "./fitting-layout";

type Props={
  project:string; onHinge:(settings:import("./hinge-layout").HingeSettings)=>void; onLock:(rules:LockRules)=>void; revision?:number; frozen?:Sheet; draft?:CabinetDraft; items:TrialItem[];
  cabinet?:MeshData; fallback:ReactNode; selectedId:string; onPick:(v:string)=>void; onAdjust:(id:string)=>void;
};

export function usePlateLocks(project:string,draft?:CabinetDraft) {
  const [result,update]=useState<{key:string;groups:LockPlan[];error?:string}>();
  const key=JSON.stringify([project,draft?.model,draft?.doorHinge,draft?.dimensions,draft?.sheetStock,draft?.parts,draft?.holes,draft?.lockRules]);
  useEffect(()=>{
    if (!draft) return;
    const ac=new AbortController();
    const timer=window.setTimeout(()=>previewAssembly(project,draft,ac.signal)
      .then(s=>{if(!ac.signal.aborted)update({key,groups:s.lockPlan??[]});})
      .catch(()=>{if(!ac.signal.aborted)update({key,groups:[],error:"锁孔预览不可用，请在三维装配核对。"});}),160);
    return ()=>{ac.abort();window.clearTimeout(timer);};
  },[key]);
  return result?.key===key?result:undefined;
}

export function EngineeringAssembly({project,onLock,onHinge,revision,frozen,draft,items,cabinet,fallback,selectedId,onPick,onAdjust}:Props){
  const [result,update]=useState<{key:string;project:string;sheet?:Sheet;error?:string}>();
  const [attempt,retry]=useState(0);
  // Keep the last matching scene while server-side hole and keeper checks settle.
  const inputs=draft && {model:draft.model,doorHinge:draft.doorHinge,dimensions:draft.dimensions,
    sheetStock:draft.sheetStock,parts:draft.parts,holes:draft.holes,lockRules:draft.lockRules,hingeSettings:draft.hingeSettings};
  const key=JSON.stringify([project,revision,inputs]);
  useEffect(()=>{
    if(!draft && (frozen || !revision))return;
    const controller=new AbortController(), signal=controller.signal;
    const timer=window.setTimeout(()=>{
      const job=inputs ? previewAssembly(project,inputs,signal) : previewLocalBom(project,revision!,signal);
      job.then(sheet=>{if(!signal.aborted)update({key,project,sheet});})
        .catch(e=>{if(!signal.aborted)update({key,project,error:e.message||"装配清单暂不可用"});});
    },draft?180:0);
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[key,frozen,attempt]);
  const current=result?.key===key?result:undefined;
  const sheet=(!draft && frozen) || current?.sheet;
  if (!sheet && current?.error) return <>
    <div className="bom-line mat-warning" role="alert">自动装配待核对 · {current.error}
      <button type="button" onClick={()=>{update(undefined);retry(n=>n+1);}}>重试</button></div>
    {fallback}
  </>;
  const preview=sheet || (draft && result?.project===project && result.sheet?.spec.model===draft.model ? result.sheet : undefined);
  if(!preview) return <div className="eng-plate-empty" role="status">正在匹配柜型与装配件…</div>;
  const spec=getSpec({model:preview.spec.model,dimensions:preview.spec,doorHinge:preview.spec.hinge});
  return <AutomaticAssembly sheet={preview} refreshing={!sheet} items={items}
    cabinet={matchesCabinet(spec,cabinet)?cabinet:undefined} gauge={draft?.sheetStock.door?.thickness}
    hingeSettings={draft?.hingeSettings} onHinge={draft?onHinge:undefined}
    manualHoles={draft?.holes} lockRules={draft?.lockRules} onLock={draft?onLock:undefined}
    selectedId={selectedId} onPick={onPick} onAdjust={draft?onAdjust:undefined}/>;
}
