import {useEffect,useMemo,useState} from "react";
import {loadAssemblyPrices,modelKinds} from "./price-library-api";
import {readAssetMesh} from "./asset-mesh";
import type {Library} from "./control-rig";
import {stay,type Plan,type Spot} from "./control-layout";
import {controlMeshPlan} from "./control-mesh-plan";

// An unassigned preview can supply geometry. It must never be used as a selection or rate.
const empty:Library={};
export function useControlAssets(plan?:Plan,detail?:Spot){
  const [assets,ready]=useState(empty);
  // A drag or door motion can change the plan without changing its models.
  const needed=controlMeshPlan(plan,detail);
  const key=JSON.stringify(needed);
  const ids=Object.keys(needed) as (keyof Library)[];
  useEffect(()=>{
    if(!ids.length){ready(empty);return;}
    const ctrl=new AbortController(),signal=ctrl.signal;
    const catalog=Promise.all(modelKinds.map(kind=>loadAssemblyPrices(kind,signal).catch(()=>null)));
    catalog.then(async data=>{
      if(signal.aborted)return;
      const choices=data.flatMap(d=>d?.items??[]);
      const files:Library={};
      async function read(code:string,version:number,legacy=false){
        const record=choices.find(m=>m.code===code&&m.modelCode===code&&m.meshUrl&&
          (m.version===version||legacy&&m.modelHistory?.some(v=>v.version===version)));
        if(!record?.meshUrl)return;
        try{
          const mesh=await readAssetMesh(record,signal,record.version===version?undefined:version);
          if(mesh.parts?.length&&mesh.parts.every(p=>p.vertices?.length&&p.triangles?.length))return mesh;
        }catch{/* The dimensioned fallback remains visible for offline or restricted previews. */}
      }
      await Promise.all(ids.map(async id=>{
        const code=needed[id]!;
        let mesh=await read(code,id==="stop"?stay.modelVersion:1,id==="originalStop");
        // Legacy stays prefer v1. Request the current fallback only if v1
        // failed and another leaf is not already loading the current stay.
        if(!mesh&&id==="originalStop"&&!needed.stop&&!signal.aborted)mesh=await read(code,stay.modelVersion);
        if(mesh)files[id]=mesh;
      }));
      if(!signal.aborted)ready(files);
    });
    return ()=>ctrl.abort();
  },[key]);
  return useMemo(()=>{
    if(!ids.length)return empty;
    const current:Library={};
    for(const id of ids)if(assets[id])current[id]=assets[id];
    return current;
  },[assets,key]);
}
