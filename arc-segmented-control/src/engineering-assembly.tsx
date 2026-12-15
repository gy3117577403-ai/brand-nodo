import { useEffect, useState, type ReactNode } from "react";
import { previewAssembly, previewLocalBom, type CabinetDraft } from "./engineering-api";
import { matchesCabinet } from "./fitting-geometry";
import { getSpec } from "./fitting-layout";
import { AutomaticAssembly } from "./automatic-assembly";
import type { Sheet } from "./bom-data";
import type { MeshData, TrialItem } from "./fitting-layout";

type Props={
  project:string; revision?:number; frozen?:Sheet; draft?:CabinetDraft; items:TrialItem[];
  cabinet?:MeshData; fallback:ReactNode; selectedId:string; onPick:(v:string)=>void; onAdjust:(id:string)=>void;
};

export function EngineeringAssembly({project,revision,frozen,draft,items,cabinet,fallback,selectedId,onPick,onAdjust}:Props){
  const [result,update]=useState<{key:string;project:string;sheet?:Sheet;error?:string}>();
  const [attempt,retry]=useState(0);
  // Exclude holes, form state and notes. Typing in them must not reset the camera.
  const inputs=draft && {model:draft.model,doorHinge:draft.doorHinge,dimensions:draft.dimensions,
    sheetStock:draft.sheetStock,parts:draft.parts};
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
    selectedId={selectedId} onPick={onPick} onAdjust={draft?onAdjust:undefined}/>;
}
