import { useEffect, useState } from "react";
import { loadAssemblyPrices, loadPrices, modelKinds, type ModelContext, type PriceRecord } from "./price-library-api";
import { installedTrialIds } from "./door-lock-policy";
import { kindOf, lockFit } from "./lock-pattern";
import { archivedModel, baseRule, eligible, isAE, overlaps, pose, ruleKey, type Spec, type Mount, type TrialItem, type Rules, type MeshData } from "./fitting-layout";
import { sizeOf } from "./fitting-geometry";
import { assetKey, meshMismatch, readAssetMesh } from "./asset-mesh";

export const label = (p:PriceRecord) => p.fitting?.trialLock
  ? p.fitting.trialLock+" "+p.specification.replace(/配置$/, "")
  : p.modelCode?.startsWith("JN-MS813")
  ? "MS813 " + (p.modelCode.endsWith("ZINC") ? "锌合金" : "不锈钢") : p.name;
export const asTrial = (m:PriceRecord):TrialItem => ({ id:m.id, name:m.name, version:m.version, perUnit:1 });
export type Pending = Record<string, Rules>;
export const fittingCandidate=(m:PriceRecord)=>m.fitting && m.meshUrl && (m.applicable!==false || m.modelHistory?.length);

// Keep the server's model metadata for diagnostics and for already installed
// project parts. The candidate list is still filtered for normal selection.
export async function loadModelCatalog(context:ModelContext|undefined,signal:AbortSignal,installed:string[]=[]) {
  const lists=await Promise.all(modelKinds.map(kind=>isAE(context?.model)
    ?loadAssemblyPrices(kind,signal,installed,context):loadPrices(kind,context,signal)));
  return lists.flatMap(list=>list.items);
}

export function useFittingData(context?:ModelContext,enabled=true,scope:"picker"|"project"="picker",items?:readonly {id:string;code?:string}[]) {
  const [records,setRecords] = useState<PriceRecord[]>([]);
  const [status,setStatus] = useState("正在加载物料…");
  const key = JSON.stringify({context,installed:installedTrialIds(items)});
  const [loadedKey,loaded]=useState<string>();
  useEffect(() => {
    if(!enabled)return;
    const controller = new AbortController();
    loaded(undefined);
    setStatus("正在加载物料…");
    const input=JSON.parse(key);
    loadModelCatalog(input.context,controller.signal,input.installed)
      .then(catalog => {
        if (controller.signal.aborted) return;
        const next = scope==="project" ? catalog : catalog.filter(fittingCandidate);
        setRecords(next);
        loaded(key);
        setStatus(next.length ? "" : "暂无可试装的计件模型");
      }).catch(e => { if (!controller.signal.aborted) setStatus(e.message); });
    return () => controller.abort();
  },[key,enabled,scope]);
  return { records:enabled&&loadedKey===key?records:[],setRecords,status };
}

type Loaded = { key:string; mesh?: MeshData; error?:string };

export function useAssemblyMeshes(mounts:Pick<Mount,"material"|"innerAssets">[]) {
  return useMaterialMeshes(mounts.flatMap(m=>[m.material,...m.innerAssets??[]]));
}

function useMaterialMeshes(records:PriceRecord[]) {
  const [files,setFiles]=useState<Record<string,Loaded>>({});
  const [attempt,retry]=useState(0);
  const inputs=Array.from(new Map(records.map(m=>[m.id,m])).values());
  const key=JSON.stringify(inputs.map(assetKey));
  useEffect(()=>{
    const controller=new AbortController();
    const save=(id:string,file:Loaded)=>{
      if (!controller.signal.aborted) setFiles(prev=>({...prev,[id]:file}));
    };
    const retained:Record<string,Loaded>={};
    for(const item of inputs) {
      const {id}=item, name=assetKey(item);
      if (!item.meshUrl) continue;
      if (files[id]?.key===name && files[id].mesh) {
        retained[id]=files[id];
        continue;
      }
      readAssetMesh(item,controller.signal).then(mesh=>save(id,{key:name,mesh}))
        .catch(e=>save(id,{key:name,error:e?.message===meshMismatch?meshMismatch:"模型读取失败"}));
    }
    // Removed components only live in the bounded shared cache, not this hook.
    setFiles(retained);
    return ()=>controller.abort();
  },[key,attempt]);
  const assets:Record<string,MeshData>={}, errors:Record<string,string>={};
  for(const input of inputs) {
    const file=files[input.id];
    if (file?.key!==assetKey(input)) continue;
    if (file.mesh) assets[input.id]=file.mesh;
    if (file.error) errors[input.id]=file.error;
  }
  return {assets,errors,reload:()=>retry(n=>n+1)};
}

export function useTrial(spec:Spec, records:PriceRecord[], items:TrialItem[], pending?:Pending) {
  const matches = items.map(p => {
    const current=records.find(m=>m.id===p.id&&!p.placement);
    if(!current)return;
    const pinned=p.frozenFitting?.datum?p.frozenFitting:undefined;
    if(current.version===p.version)return pinned?{...current,fitting:pinned}:current;
    return archivedModel(current,p.version,pinned);
  });
  const candidates=matches.flatMap(m=>m?[m]:[]);
  const {assets,errors}=useMaterialMeshes(candidates);
  const failure=candidates.some(m=>!m.meshUrl)||Object.keys(errors).length?"模型读取失败，请重新打开试装":"";
  const mounts:Mount[] = [];
  const absent:string[] = [];
  matches.forEach((m,j) => {
    const item = items[j];
    const rules = m && (pending?.[m.id] ?? m.fitting!.rules);
    const base = rules && baseRule(spec,rules,0);
    if (!m || !rules || !base || (!pending && !eligible(base,spec)) || !(item.perUnit >= 1 && item.perUnit <= 12 && Number.isInteger(item.perUnit))) {
      const reason = !m ? (item.placement ? "沿用原定位" : "未匹配模型") :
        !base ? "没有安装规则" : !base.enabled ? "规则已停用" : !eligible(base,spec) ? "超出适用范围" : "一次可试装 1–12 件";
      absent.push(item.name+" · "+reason);
      return;
    }
    const size = m.fitting!.size ?? (assets[m.id] && sizeOf(assets[m.id]));
    if (!size) return;
    const local = item.fitOverrides?.[ruleKey(spec,item.fitOverrides)];
    for (let i=0;i<item.perUnit;i++) {
      const rule = local?.[i] ?? baseRule(spec,rules,i)!;
      const instance=pose(spec,m,size,rule,i);
      if (kindOf(instance)) instance.issue ||=lockFit(instance,spec).issue;
      mounts.push(instance);
    }
  });
  for (const m of mounts) {
    const other = mounts.find(p => overlaps(p,m));
    if (!m.issue && other) m.issue = "与" + label(other.material) + "重叠";
  }
  const loading = matches.some(m => m && !assets[m.id]);
  return { mounts,assets,absent,failure,loading };
}
