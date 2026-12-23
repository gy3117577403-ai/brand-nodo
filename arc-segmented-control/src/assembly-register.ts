import {useEffect,useState} from "react";
import {materialsChanged} from "./material-events";
import {materialRequest,type MaterialCatalog,type PriceRecord} from "./price-library-api";
import {labels,subjects,withRoofSample,type Index,type Data} from "./mount-review";
import type {Directory} from "./mount-directory-data";
import {proof,proofLabels,statusFor,summarize,type Proof} from "./assembly-evidence";

type Pairs=Map<string,Proof>;
type Ledger={rows:Map<string,Pairs>;directory:Directory};
export function register(data:Data):Ledger{
  const rows=new Map<string,Pairs>();
  for(const s of subjects(data)){
    const cases=rows.get(s.item.id)??new Map<string,Proof>();
    cases.set(s.scope,statusFor(s,data.directory));
    rows.set(s.item.id,cases);
  }
  return {rows,directory:data.directory};
}
export function forItem(book:Ledger|undefined,item:PriceRecord,model=""){
  if(!book)return proof("unknown","未取得当前装配记录");
  const rows=[...(book.rows.get(item.id)??[])].filter(([scope])=>
    !["AE-101","AE-202"].includes(model)||scope.split(":")[0]===model||scope==="reference");
  const r2=book.directory.roofSample;
  const pdf=r2?.id===item.id&&r2.scopes.some(s=>!["AE-101","AE-202"].includes(model)||s.split(":")[0]===model);
  const detail=rows.map(([s,p])=>[labels[s]??s,p.label,p.detail].filter(Boolean).join(" · ")).join("\n");
  if(pdf){
    const note=[detail,"PDF R2 · 试装通过"].filter(Boolean).join("\n");
    if(!rows.length)return {...proof("trial",note,"R2 试装通过"),pdf:true};
    const original=summarize(rows.map(([,p])=>p),note);
    return {...original,label:original.grade==="confirmed"?"原版已确认":original.label,pdf:true};
  }
  if(!rows.length)return item.selectable===false?proof("reference"):!item.meshUrl?
    proof("missing","缺少三维模型"):proof("undefined","未绑定当前柜型或装配规则");
  return summarize(rows.map(([,p])=>p),detail);
}
export const priceGrades=["confirmed","partial","trial","pending","issue","draft","missing","undefined","reference","disabled","unknown"] as const;
export const filterLabels=priceGrades.map(k=>proofLabels[k]);
export function matchProof(p:Proof&{pdf?:boolean},label?:string){
  return !label||proofLabels[p.grade]===label||!!p.pdf&&label===proofLabels.trial;
}

// Fetch by capability. Pricing, measurements and placement permissions stay on their original paths.
export function useRegister(items:PriceRecord[]|undefined,info:MaterialCatalog|undefined,enabled:boolean,directory?:Directory){
  const [version,reload]=useState(0);
  const [state,store]=useState<{items:PriceRecord[];book?:Ledger;failed?:boolean;version:number}>();
  useEffect(()=>{
    if(!enabled)return;
    const refresh=()=>reload(n=>n+1);
    window.addEventListener(materialsChanged,refresh);
    window.addEventListener("focus",refresh);
    window.addEventListener("nodo:review-closed",refresh);
    return ()=>{
      window.removeEventListener(materialsChanged,refresh);
      window.removeEventListener("focus",refresh);
      window.removeEventListener("nodo:review-closed",refresh);
    };
  },[enabled]);
  useEffect(()=>{
    if(!enabled||!items||!info)return;
    const ac=new AbortController(),signal=ac.signal;
    const request=directory?Promise.resolve(directory):materialRequest<Directory>("mount-directory",undefined,signal);
    Promise.all([materialRequest<Index>("mount-reviews",undefined,signal),
      request.then(d=>withRoofSample(d,items,signal))]).then(([index,d])=>{
      if(!signal.aborted)store({items,version,book:register({directory:d,index,items,info})});
    }).catch(()=>{if(!signal.aborted)store({items,version,failed:true});});
    return ()=>ac.abort();
  },[items,info,enabled,directory,version]);
  const current=enabled&&state?.items===items&&state?.version===version?state:undefined;
  return {book:current?.book,failed:current?.failed,reload:()=>reload(n=>n+1)};
}
