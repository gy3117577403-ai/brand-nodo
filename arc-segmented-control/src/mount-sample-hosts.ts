import {useEffect,useMemo,useState} from "react";
import type {Data,Subject} from "./mount-review";
import {identity} from "./mount-review";
import type {Design} from "./mount-registry";
import {materialRequest} from "./price-library-api";
import {planAssembly} from "./assembly-layout";
import {useAssemblyMeshes} from "./fitting-data";
import type {Mount,Spec} from "./fitting-layout";
import {innerDefault,innerMount,previewInner} from "./inner-door-layout";
import type {Sheet} from "./bom-data";

type Parts=Record<string,Mount>;
// Read only the hosts of this design and this exact door hand. Rendering a
// thumbnail never saves a placement, promotes a draft or expands applicability.
export function useSampleHosts(data:Data,list:Subject[],spec?:Spec,design?:Design){
  const [retry,again]=useState(0);
  const input=useMemo(()=>{
    const refs:Record<string,Subject>={};
    const sources:Record<string,string>={};
    if(spec&&design)for(const [key,ids] of Object.entries(design.hosts)){
      if(ids.length!==1)continue;
      const scope=design.leaves===1?spec.model+":"+spec.hinge:spec.model;
      const s=list.find(s=>s.item.id===ids[0]&&s.scope===scope&&s.ready);
      if(!s)continue;
      sources[key]=ids[0];
      if(key!=="inner")refs[key]=s;
    }
    return {refs,sources,spec};
  },[list,spec,design]);
  const [result,setResult]=useState<{input:typeof input;parts:Parts;errors:string[]}>();
  useEffect(()=>{
    if(!input.spec)return;
    const {width,height,depth}=input.spec;
    const controller=new AbortController();
    // A retry must not blank or re-request already resolved hosts.
    const parts:Parts=result?.input===input?{...result.parts}:{},errors:string[]=[];
    if(input.sources.inner&&!parts.inner){
      const plan=previewInner(input.spec,innerDefault,data.items);
      const leaf=plan.fits&&plan.parts.find(p=>p.kind==="leaf"&&p.item===input.sources.inner);
      const record=data.items.find(r=>r.id===input.sources.inner);
      if(leaf&&record)parts.inner=innerMount(leaf,record);
      else errors.push("inner");
    }
    setResult({input,parts:{...parts},errors:[...errors]});
    for(const [id,s] of Object.entries(input.refs)){
      if(parts[id])continue;
      materialRequest<Sheet>("mount-trial",{...identity(s),dims:{width,height,depth}},controller.signal).then(sheet=>{
        if(controller.signal.aborted)return;
        const plan=planAssembly(sheet,data.items),current=plan.spec;
        const m=plan.mounts.find(m=>m.material.id===s.item.id&&m.material.version===s.item.version);
        if(current.model!==input.spec!.model||design?.leaves===1&&current.hinge!==input.spec!.hinge||
          current.width!==width||current.height!==height||current.depth!==depth||
          !m?.outfit||m.outfit.invalid||m.outfit.side)throw Error("没有匹配的部件基准");
        parts[id]=m;
      }).catch(()=>errors.push(id)).finally(()=>{
        if(!controller.signal.aborted)setResult({input,parts:{...parts},errors:[...errors]});
      });
    }
    return ()=>controller.abort();
  },[input,data,retry]);
  const state=result?.input===input?result:undefined;
  const records=Object.values(input.sources).flatMap(id=>{
    const material=data.items.find(item=>item.id===id);
    return material?[{material}]:[];
  });
  const {assets,errors,reload}=useAssemblyMeshes(records);
  const parts:Parts={},failed:string[]=[],loading:string[]=[];
  for(const [key,id] of Object.entries(input.sources)){
    const part=state?.parts[key];
    if(errors[id]||state?.errors.includes(key))failed.push(key);
    else if(!part||!assets[id])loading.push(key);
    else parts[key]=part;
  }
  return {sources:input.sources,parts,assets,failed,loading,retry:()=>{if(Object.keys(errors).length)reload();if(state?.errors.length)again(n=>n+1);}};
}
export type SampleHosts=ReturnType<typeof useSampleHosts>;
