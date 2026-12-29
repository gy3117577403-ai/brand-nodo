import { useEffect, useState } from "react";
import { shareInbox } from "./shared-inbox";

export type Person = { id:string; name:string; handle:string; job:string };
export type Topic = { kind:"order"|"quote"|"handoff"|"exception"; ref:string; task:string };
export type Product = { task:string; line:number };
export type Region = { fileId:string; page:number; rotation:number; x:number; y:number; w:number; h:number };
export type OrderTarget = { host?:HTMLElement|null; ref:string; task?:string; line?:number; question?:string;
  ask?:boolean; region?:Region; preview?:string; current?:string; prefill?:string; change?:string };
export type ProductLine = Product & {name:string;specification:string;fileId?:string;ask:boolean;lock?:string};
export type Question = Product & {
  id:string; note:string; by:string; at:string; status:"sales"|"review"|"resolved"; kind:"config"|"drawing"|"info";
  current?:string; expected?:string; pause:boolean; answer?:string; canAnswer:boolean; canReview:boolean;
  region?:Region; seq?:number; sourcePost?:number; files?:Upload[];
  history?:{event:"question"|"answerQuestion"|"resolveQuestion"|"reopenQuestion";by:string;at:string;note:string}[];
};
type BusinessCard = Topic & { number:string; label:string; title:string; status:string; eligible:string[]; href:string; autoOrder?:boolean };
export type Impact = "price"|"due"|"agreement";
export type EngineeringRequest = Product & {
  id:string;projectId:string;version:number;revision:number;stage:"sales"|"supervisor";
  state:"pending"|"approved"|"returned"|"applied";withdrawn?:boolean;failed?:boolean;appliedRevision?:number;
  author:string;summary:string;reason:string;impacts:Impact[];files?:Upload[];seq?:number;question?:string;
  canDecide:boolean;canModel:boolean;note?:string;reviewer?:string;salesName?:string;salesNote?:string;
};
export type OrderCard = BusinessCard & {orderRoom:true;version:string;lines:ProductLine[];questions:Question[];salesName:string;changes?:EngineeringRequest[]};
export type Card = BusinessCard & ({orderRoom?:false}|OrderCard);
export const matchesLine = (a:Product,b?:Product)=>a.task===b?.task&&a.line===b.line;
export type Room = {
  id:string; title:string; kind:"direct"|"group"|"project"|"notice"; members:string[];
  revision:number; count:number; owner:string; post:boolean; manage:boolean; card:Card|null;
  pinned:boolean; muted:boolean; unread:number; important:number; cursor:number; summary:string; last:number; updated:number;
};
export type Upload = { id:string; name:string; size:number; picture:number; mime:string };
export type Share = "order"|"quote"|"product"|"drawing";
export type Post = {
  share?: Share;
  seq:number; author:string; name:string; room:string; sent:number; text:string; files:Upload[];
  context?: Product & {question?:string;event?:string;change?:string};
  mentions:{id:string;name:string}[]; reply:{seq:number; name:string; text:string}|null;
};
export type QuestionForm = {
  kind:Question["kind"]; current:string; expected:string; pause:boolean; region?:Region; source?:Post;
  origin?:{key:string; nonce:string};
};
export type Draft = { share?:Share; form?:QuestionForm; text:string; reply?:Post; files:File[]; nonce:string; mentions:Person[] };
export type Mail = { people:Person[]; rooms:Room[]; publish:boolean; since:string };
export type HistoryPage = { items:Post[]; older:boolean; newer:boolean };
export type Locate = (id:string,seq?:number)=>void;
export type Start = "direct"|"group"|"project"|Topic|{edit:Room};
export const pending=(d?:Draft)=>!!(d&&(d.text.trim()||d.files.length||d.reply||d.share||d.form));
export const productKey=(id:string,product?:Product)=>product?JSON.stringify([id,product.task,product.line]):id;
export const preview = (m:Post)=> m.text || m.files.map(f=>f.name).join("、");
export const count = (r:Room)=>r.muted?r.important:r.unread;
export const shortSize = (n:number)=> n<1048576?Math.max(1, Math.ceil(n/1024))+" KB":(n/1048576).toFixed(1)+" MB";
export const same = (a:Topic,b:Topic)=>a.kind===b.kind && a.ref===b.ref && a.task===b.task;
export const draft = ():Draft=>({text:"", files:[], mentions:[], nonce:crypto.randomUUID()});
export const note = (e:unknown)=>e instanceof Fault?e.message:"暂时无法连接，请稍后重试";
export const personMatches = (p:Person,q:string)=>[p.name,p.job,p.handle].some(s=>s.toLowerCase().includes(q.toLowerCase()));
export const day = (t:number)=>new Date(t).toLocaleDateString("zh-CN",{month:"long", day:"numeric",
  year:new Date().getFullYear()===new Date(t).getFullYear()?undefined:"numeric"});
export const time = (t:number)=>new Date(t).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false});
export const when = (t:number)=>day(t)===day(Date.now())?time(t):day(t);

const endpoint = "/api/workspace/messages";
export class Fault extends Error {
  constructor(public status:number, detail:string){super(detail)}
}
async function checked(response:Response) {
  if (!response.ok || response.redirected) {
    const body = await response.json().catch(()=>({}));
    throw new Fault(response.redirected ? 401 : response.status, body.error || "登录状态已变化，请刷新页面");
  }
  return response;
}
export async function request<T>(actor:string,op:string,data:object={},signal?:AbortSignal):Promise<T>{
  const result=await checked(await fetch(endpoint,{method:"POST",cache:"no-store",credentials:"same-origin",signal,
    headers:{"Content-Type":"application/json","X-NODO-Request":"messages"},body:JSON.stringify({actor,op,data})}));
  return result.json();
}
export async function fileUrl(actor:string,file:Upload,thumb=false,signal?:AbortSignal) {
  const response = await checked(await fetch(endpoint+"?file="+encodeURIComponent(file.id)+(thumb?"&thumb=1":""),{
    signal,cache:"no-store",headers:{"X-NODO-Request":"messages","X-NODO-Actor":actor}}));
  if (response.headers.get("Content-Type")?.split(";")[0] !== (thumb ? "image/jpeg" : file.mime))
    throw new Fault(403,"文件不可用，请刷新后再试");
  return URL.createObjectURL(await response.blob());
}
export async function download(actor:string,file:Upload){
  const url=await fileUrl(actor,file);
  const a=document.createElement("a");
  a.href=url;
  a.download=file.name;
  a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function encode(file:File) {
  return new Promise<{name:string;data:string}>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve({name:file.name,data:String(reader.result).split(",")[1]});
    reader.onerror=reader.onabort=()=>reject(new Fault(422,"无法读取文件，请重新添加"));
    reader.readAsDataURL(file);
  });
}

// One pending subscription per signed-in actor. Followers use short reads only.
export function useInbox(me:string){
  const [mail,setMail]=useState<Mail>();
  const [offline,setOffline]=useState(false);
  const [expired,setExpired]=useState(false);
  useEffect(()=>{
    let current:AbortController|undefined, timer=0, failures=0, leader=false, since="";
    let listening=false;
    let peer:ReturnType<typeof shareInbox>|undefined;
    function cancel(){current?.abort();current=undefined;listening=false;window.clearTimeout(timer)}
    function yieldSlot(){
      if(!leader||!listening)return;
      cancel();
      // Resume with the last successful cursor to include messages received in the gap.
      timer=window.setTimeout(()=>void listen(since),1500);
    }
    function stop(){cancel();peer?.close();peer=undefined;leader=false;}
    function reread(){
      if(!peer||document.hidden)return;
      cancel();
      timer=window.setTimeout(()=>void listen(""),35);
    }
    async function listen(cursor:string){
      if(!peer||document.hidden)return;
      const controller=new AbortController();
      current=controller;
      listening=!!cursor;
      const {signal}=controller;
      try{
        const result=await request<Mail>(me,"sync",{since:cursor},signal);
        if (signal.aborted) return;
        if(since&&since!==result.since)peer.notify();
        failures=0;
        setOffline(false);
        setExpired(false);
        setMail(old=>old&&old.since===result.since&&JSON.stringify(old)===JSON.stringify(result)?old:result);
        since=result.since;
        // A safety refresh also recovers a missed wake-up after tab suspension.
        timer=window.setTimeout(()=>void listen(leader?since:""),leader?(cursor?60:1000):peer.shared?60000:4000);
      } catch(e){
        if(signal.aborted) return;
        if(e instanceof Fault && [401,403,409].includes(e.status)){
          window.dispatchEvent(new Event("nodo-session-expired"));
          peer.notify();
          stop();
          setMail(undefined);
          setExpired(true);
          return;
        }
        setOffline(true);
        timer=window.setTimeout(()=>void listen(""),Math.min(30000,1000*2**failures++));
      } finally {
        if(current===controller){current=undefined;listening=false;}
      }
    }
    const resume=()=>{
      stop();
      if(document.hidden)return;
      peer=shareInbox(me,next=>{
        leader=next;
        if(!next||!current)reread();
      },reread);
      void listen("");
    };
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)resume();};
    resume();
    window.addEventListener("nodo-workspace-wait",yieldSlot);
    window.addEventListener("nodo:message-refresh",reread);
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("online",resume);
    window.addEventListener("pagehide",stop);
    window.addEventListener("pageshow",restore);
    return ()=>{
      stop();document.removeEventListener("visibilitychange",resume);window.removeEventListener("online",resume);
      window.removeEventListener("nodo:message-refresh",reread);
      window.removeEventListener("pagehide",stop);window.removeEventListener("pageshow",restore);
      window.removeEventListener("nodo-workspace-wait",yieldSlot);
    };
  },[me]);
  return {mail,offline,expired};
}
