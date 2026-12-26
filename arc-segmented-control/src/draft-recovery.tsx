import {useLayoutEffect, useRef, useState} from "react";
import {draftScope, DraftJournal, type Copy, type DraftScope, type RecoveryState} from "./draft-journal";
import "./draft-recovery.css";

const descriptions:Record<RecoveryState,string>={
  idle:"",pending:"正在备份草稿…",cached:"本机已备份",
  offline:"正在恢复连接，修改已保存在本机",
  restored:"已找回本页草稿",saved:"草稿已同步",
  blocked:"同步暂停，请核对登录身份与草稿",
  conflict:"另一页已更新，两个版本均保留",volatile:"本机存储不可用，请保留此页面",
};

export function downloadDraft(value:unknown){
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  link.download="NODO-草稿-"+Date.now()+".json";
  link.click();window.setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}

export function useDraftRecovery<T extends object>(
  kind:DraftScope["kind"],id:string,enabled:boolean,restore:(value:T)=>boolean
){
  const [state,report]=useState<RecoveryState>("idle");
  const [choices,offer]=useState<Copy<T>[]>([]);
  const ref=useRef<DraftJournal<T>|null>(null);
  const latest=useRef(restore);
  useLayoutEffect(()=>{latest.current=restore;});
  useLayoutEffect(()=>{
    report("idle");offer([]);
    if(!enabled)return;
    const scope=draftScope(kind,id);
    if(!scope)return;
    const journal=new DraftJournal<T>(scope,report,value=>latest.current(value),offer);
    ref.current=journal;
    void journal.start().catch(()=>{if(ref.current===journal)report("volatile");});
    window.addEventListener("online",journal.wake);
    return ()=>{
      window.removeEventListener("online",journal.wake);
      journal.close();
      ref.current=null;
    };
  },[enabled,kind,id]);

  const retry=()=>ref.current?.wake();
  const notice=state==="idle"&&!choices.length?null:<div className="nodo-recovery" data-state={state}>
    <span role="status" aria-live="polite">{descriptions[state]}</span>
    {["blocked","conflict","volatile"].includes(state)&&ref.current?.current()&&
      <button type="button" onClick={()=>downloadDraft(ref.current?.current())}>导出本页草稿</button>}
    {kind!=="cabinet"&&["blocked","offline"].includes(state)&&
      <button type="button" onClick={retry}>重新连接</button>}
    {choices.length>0&&<details><summary>保留的其他草稿 · {choices.length}</summary>
      {choices.map(c=><div key={c.writer}>
        <time>{new Date(c.time).toLocaleString("zh-CN",{hour12:false})}</time>
        <button type="button" onClick={()=>downloadDraft(c.value)}>导出副本</button>
        <button type="button" onClick={async()=>{
          if(await ref.current?.resume(c))offer(list=>list.filter(row=>row.writer!==c.writer));
          else report("conflict");
        }}>尝试恢复</button>
      </div>)}
    </details>}
  </div>;
  return {ref,notice,state,report,hasAlternatives:choices.length>0};
}

// Observe form fields without writing the initial blank form over a recovery copy.
// Changing the recovered data must never repeat a business action.
export function useIntakeBackup<T extends object>(id:string,open:boolean,value:T,apply:(data:T)=>boolean){
  const result=useDraftRecovery("intake",id,open,apply);
  const previous=useRef(value);
  useLayoutEffect(()=>{
    const before=previous.current;
    previous.current=value;
    if(open&&result.ref.current&&Object.keys(value).some(k=>value[k as keyof T]!==before[k as keyof T]))
      result.ref.current.put(value);
  });
  return {notice:result.notice,clear:()=>result.ref.current?.put(null)};
}

type SelectionBasis={lines:{key:string;revision:number;status:string}[];review?:{status:string}|null};
export function useSelectionBackup<T extends {revision:number}>(id:string,doc:SelectionBasis|null,
  busy:boolean,edits:Record<string,T>,setEdits:(value:Record<string,T>)=>void){
  const recovery=useDraftRecovery<Record<string,T>>("selection",id,!!doc,copy=>{
    if(!doc||doc.review?.status==="approval"||busy||Object.keys(edits).length&&JSON.stringify(edits)!==JSON.stringify(copy))return false;
    if(!Object.entries(copy).every(([key,row])=>doc.lines.some(line=>line.key===key&&
      line.revision===row.revision&&(doc.review?.status==="revision"||line.status!=="submitted"))))return false;
    setEdits(copy);
    return true;
  });
  const previousEdits=useRef(edits);
  useLayoutEffect(()=>{
    if(previousEdits.current===edits)return;
    previousEdits.current=edits;
    recovery.ref.current?.put(Object.keys(edits).length?edits:null);
  },[edits,recovery.ref]);
  return recovery;
}

// Only repeat a read for an existing quote. Never replay a create or submit.
export function useQuoteReadRetry(id:string,existing:boolean,error:string,retry:()=>void){
  const action=useRef(retry);
  useLayoutEffect(()=>{action.current=retry;});
  useLayoutEffect(()=>{
    if(!existing||!error.startsWith("未连接到选型服务")||!draftScope("selection",id))return;
    const timer=window.setTimeout(()=>action.current(),3200);
    return ()=>clearTimeout(timer);
  },[id,existing,error]);
}
