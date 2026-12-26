import { useEffect, useState } from "react";
import { loadAssemblyPrices, loadPrices, assetUrl, modelKinds, type ModelContext, type PriceRecord } from "./price-library-api";
import { installedTrialIds } from "./door-lock-policy";
import { kindOf, lockFit } from "./lock-pattern";
import { archivedModel, baseRule, eligible, isAE, overlaps, pose, ruleKey, type Spec, type Mount, type TrialItem, type Rules, type MeshData } from "./fitting-layout";
import { sizeOf } from "./fitting-geometry";
import { onSnapshotClear } from "./workspace-snapshot";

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

// Only reuse a mesh after checking the exact bytes against the signed-in
// catalogue's digest. The full identity includes material, URL and revision.
const verified=new Map<string,{mesh:MeshData;size:number}>();
const budget=8*1024*1024;
onSnapshotClear(()=>verified.clear());
function keepMesh(key:string,mesh:MeshData,size:number){
  if(size>budget)return;
  verified.delete(key);
  verified.set(key,{mesh,size});
  let bytes=Array.from(verified.values()).reduce((sum,v)=>sum+v.size,0);
  for(const [name,v] of verified){
    if(bytes<=budget&&verified.size<=20)break;
    bytes-=v.size;
    verified.delete(name);
  }
}

export function useAssemblyMeshes(mounts:Pick<Mount,"material"|"innerAssets">[]) {
  const [files,setFiles]=useState<Record<string,Loaded>>({});
  const [attempt,retry]=useState(0);
  const inputs=Array.from(new Map(mounts.flatMap(m=>[m.material,...m.innerAssets??[]]).map(m=>
    [m.id,[m.id,m.meshUrl,m.version,m.fitting?.digest] as const])).values());
  const key=JSON.stringify(inputs);
  useEffect(()=>{
    const controller=new AbortController();
    const save=(id:string,file:Loaded)=>{
      if (!controller.signal.aborted) setFiles(prev=>({...prev,[id]:file}));
    };
    for(const input of inputs) {
      const [id,url,,digest]=input, name=JSON.stringify(input);
      if (!url || files[id]?.key===name && files[id].mesh) continue;
      const saved=verified.get(name);
      if(saved){save(id,{key:name,mesh:saved.mesh});continue;}
      fetch(assetUrl(url),{signal:controller.signal,cache:"no-cache"}).then(async r=>{
        if(!r.ok) throw new Error();
        const bytes=await r.arrayBuffer();
        if(digest && globalThis.crypto?.subtle) {
          const hash=await crypto.subtle.digest("SHA-256",bytes);
          if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("")!==digest) {
            save(id,{key:name,error:"模型与定位版本不符"}); return;
          }
        }
        if(controller.signal.aborted)return;
        const mesh:MeshData=JSON.parse(new TextDecoder().decode(bytes));
        if(!mesh.parts?.some(p=>p.vertices?.length && p.triangles?.length)) throw new Error();
        if(digest&&globalThis.crypto?.subtle)keepMesh(name,mesh,bytes.byteLength);
        save(id,{key:name,mesh});
      }).catch(()=>save(id,{key:name,error:"模型读取失败"}));
    }
    return ()=>controller.abort();
  },[key,attempt]);
  const assets:Record<string,MeshData>={}, errors:Record<string,string>={};
  for(const input of inputs) {
    const file=files[input[0]];
    if (file?.key!==JSON.stringify(input)) continue;
    if (file.mesh) assets[input[0]]=file.mesh;
    if (file.error) errors[input[0]]=file.error;
  }
  return {assets,errors,reload:()=>retry(n=>n+1)};
}

export function useTrial(spec:Spec, records:PriceRecord[], items:TrialItem[], pending?:Pending) {
  const [assets,setAssets] = useState<Record<string,MeshData>>({});
  const [failure,setFailure] = useState("");
  const matches = items.map(p => {
    const current=records.find(m=>m.id===p.id&&!p.placement);
    if(!current)return;
    const pinned=p.frozenFitting?.datum?p.frozenFitting:undefined;
    if(current.version===p.version)return pinned?{...current,fitting:pinned}:current;
    return archivedModel(current,p.version,pinned);
  });
  const sources = JSON.stringify(matches.flatMap(m => m ? [[m.id,m.meshUrl]] : []));
  useEffect(() => {
    const controller = new AbortController();
    setFailure("");
    setAssets({});
    for (const [id,url] of JSON.parse(sources)) {
      fetch(assetUrl(url),{ signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error();
        const mesh: MeshData = await response.json();
        if (!mesh.parts?.some(p => p.vertices?.length && p.triangles?.length)) throw new Error();
        if (!controller.signal.aborted) setAssets(prev => ({...prev,[id]:mesh}));
      }).catch(() => { if (!controller.signal.aborted) setFailure("模型读取失败，请重新打开试装"); });
    }
    return () => controller.abort();
  },[sources]);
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
