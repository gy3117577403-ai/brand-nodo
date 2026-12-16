import {useEffect,useRef,useState} from "react";
import {assetUrl,loadPrices,modelKinds} from "./price-library-api";
import type {MeshData} from "./fitting-layout";
import type {Library} from "./control-rig";
import {rails} from "./interior-layout";
import {refs} from "./control-layout";

// An unassigned preview can supply geometry. It must never be used as a selection or rate.
const empty:Library={};
export function useControlAssets(active:boolean,railLengths=""){
  const [assets,ready]=useState(empty);
  const loaded=useRef<Library>(empty);
  useEffect(()=>{
    if(!active){loaded.current=empty;ready(empty);return;}
    const ctrl=new AbortController(),signal=ctrl.signal;
    const catalog=Promise.all(modelKinds.map(kind=>loadPrices(kind,undefined,signal).catch(()=>null)));
    catalog.then(async data=>{
      if(signal.aborted)return;
      const choices=data.flatMap(d=>d?.items??[]);
      const files:Library={...loaded.current};
      const needed:Partial<Record<keyof Library,string>>={...refs};
      for(const [code,len] of Object.entries(rails))if(railLengths.split(",").includes(String(len)))needed[`rail${len}`]=code;
      await Promise.all((Object.keys(needed) as (keyof Library)[]).map(async id=>{
        if(files[id])return;
        const record=choices.find(m=>m.code===needed[id]&&m.modelCode===needed[id]&&m.version===1&&m.meshUrl);
        if(!record?.meshUrl)return;
        try{
          const r=await fetch(assetUrl(record.meshUrl),{signal,cache:"no-cache"});
          if(!r.ok)return;
          const mesh:MeshData=await r.json();
          if(mesh.parts?.length&&mesh.parts.every(p=>p.vertices?.length&&p.triangles?.length))files[id]=mesh;
        }catch{/* The dimensioned fallback remains visible for offline or restricted previews. */}
      }));
      if(!signal.aborted){loaded.current=files;ready(files);}
    });
    return ()=>ctrl.abort();
  },[active,railLengths]);
  return active?assets:empty;
}
