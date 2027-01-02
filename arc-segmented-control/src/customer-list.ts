import { useCallback, useEffect, useRef, useState } from "react";
import { changed, followupDates, normalizedName, request, type Customer, type DirectoryOptions } from "./customers-api";
import type { CustomerEntry, WorkContract, WorkDocument, WorkOrder } from "./customer-profile";

export type Access = DirectoryOptions & { canDistribute:boolean };
export type Row = CustomerEntry & {
  original?:string; ownerLabel?:string; contactLabel?:string; primaryName?:string;
  useLabel?:string; hasActivity?:boolean; next?:string; period?:string;
};
export type Target = Pick<Row,"id"|"name"|"revision"|"ownerId"|"ownerLabel"|"original">;
export type Page = {
  items:Row[]; total:number; page:number; scope:string; desk:Access;
  counts:Record<string,number>; staff:Record<string,number>;
  periods:Record<string,number>; fields:Record<string,string[]>;
};
export type Profile = {desk:Access; entry?:Row};
export const canAssign=(c:Row)=>!c.unfiled&&!c.paused&&!c.poolTeam&&!!(c.canAssignPending||c.canManage);
export const unfiledKey=(name:string)=>"unfiled:"+normalizedName(name);
const clean=(value:string)=>normalizedName(value).replace(/[\s()（）-]+/g,"");

// Only send references from the viewer's own document scope. Never send document content or amounts.
export function documentHints(documents:WorkDocument[],orders:WorkOrder[]|null,contracts:WorkContract[]|null|undefined,term:string){
  const drafts:string[][]=[], linked=new Set<string>(), due:Record<string,string>={};
  const needle=clean(term);
  function match(key:string|undefined,number?:string) {
    if(needle&&key&&number&&clean(number).includes(needle))linked.add(key);
  }
  for(const doc of documents) {
    if(!doc.customerId&&!doc.customerName?.trim())continue;
    const key=doc.customerId||unfiledKey(doc.customerName);
    if(!doc.customerId)drafts.push([doc.key,key,doc.customerName]);
    match(key,doc.code);
    const next=followupDates([doc])[0]?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    if(next&&(!due[key]||next<due[key]))due[key]=next;
  }
  if(needle){
    for(const c of contracts??[])match(c.customerId,c.id);
    for(const o of orders??[]){
      match(o.customerId,o.id);match(o.customerId,o.contractNumber);
      for(const item of o.work?.entries??[])if(!item.reversal)match(o.customerId,item.number);
    }
  }
  return {drafts,linked:[...linked],due};
}

export function useCustomerTerm(value:string){
  const [term,setTerm]=useState(value);
  useEffect(()=>{
    if(!value){setTerm("");return;}
    const timeout=setTimeout(()=>setTerm(value),160);
    return ()=>clearTimeout(timeout);
  },[value]);
  return term;
}

export async function directoryRead<T>(data:object, signal?:AbortSignal):Promise<T>{
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  signal?.addEventListener("abort",cancel);
  const timer=setTimeout(cancel,10000);
  try{
    return await request<T>("/directory","POST",data,controller.signal);
  }catch(e){
    if(controller.signal.aborted)throw new Error("读取超时，请检查网络后重试。");
    throw e;
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener("abort",cancel);
  }
}

// Keep the last page mounted during refresh. One request per distinct query, and late replies never win.
export function useDirectoryRead<T>(active:boolean, params:object, version:number, retain=false){
  const key=JSON.stringify(params);
  const [result,setResult]=useState<{key:string; data?:T; version:number; error?:string}>();
  const [pending,setPending]=useState(false);
  useEffect(()=>{
    if(!active){
      if(!retain)setResult(undefined);
      setPending(false);return;
    }
    const controller=new AbortController();
    setPending(true);
    void directoryRead<T>(JSON.parse(key),controller.signal).then(data=>{
      if(!controller.signal.aborted)setResult({key,data,version});
    }).catch((e:unknown)=>{
      if(!controller.signal.aborted)setResult({key,version,error:e instanceof Error?e.message:"客户读取失败，请重试。"});
    }).finally(()=>{if(!controller.signal.aborted)setPending(false);});
    return ()=>controller.abort();
  },[active,key,version,retain]);
  return {data:result?.data, error:result?.key===key?result.error:"", current:result?.key===key,
    loading:active&&(pending||result?.key!==key||result?.version!==version)};
}

export function useDirectorySync(active:boolean, onExternal:()=>void) {
  const [version,setVersion]=useState(0);
  const reload=useCallback(()=>setVersion(n=>n+1),[]);
  const current=useRef(onExternal);
  current.current=onExternal;
  useEffect(()=>{
    if(!active)return;
    let last=Date.now();
    const refresh=()=>{last=Date.now();reload();};
    const external=(e:StorageEvent)=>{
      if(e.key===changed||e.key===null){current.current();refresh();}
    };
    const focus=()=>{if(Date.now()-last>15000&&document.visibilityState==="visible")refresh();};
    window.addEventListener(changed,refresh);
    window.addEventListener("storage",external);
    window.addEventListener("focus",focus);
    document.addEventListener("visibilitychange",focus);
    const timer=setInterval(()=>{if(document.hasFocus()&&Date.now()-last>=60000)focus();},60000);
    return ()=>{
      clearInterval(timer);
      window.removeEventListener(changed,refresh);
      window.removeEventListener("storage",external);
      window.removeEventListener("focus",focus);
      document.removeEventListener("visibilitychange",focus);
    };
  },[active,reload]);
  return {version,reload};
}

export function useOpenCustomer(){
  const action=useRef<AbortController | undefined>(undefined);
  const stop=useCallback(()=>{action.current?.abort();action.current=undefined;},[]);
  useEffect(()=>stop,[stop]);
  function open(row:Row, show:(c:Customer)=>void, fail:(message:string)=>void){
    stop();
    const controller=new AbortController();
    action.current=controller;
    void directoryRead<Profile>({intent:"profile",focus:row.id},controller.signal).then(({entry})=>{
      if(controller.signal.aborted)return;
      if(!entry||entry.revision!==row.revision)fail("档案已变更，请核对最新内容后重试。");
      else show(entry);
    }).catch((e:Error)=>{if(!controller.signal.aborted)fail(e.message);});
  }
  return {open,stop};
}
