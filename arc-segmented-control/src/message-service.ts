import { useEffect, useState } from "react";

export type Person = { id:string; name:string; handle:string; job:string };
export type Topic = { kind:"order"|"quote"|"handoff"|"exception"; ref:string; task:string };
export type Card = Topic & { number:string; label:string; title:string; status:string; eligible:string[]; href:string };
export type Room = {
  id:string; title:string; kind:"direct"|"group"|"project"|"notice"; members:string[];
  revision:number; count:number; owner:string; post:boolean; manage:boolean; card:Card|null;
  pinned:boolean; muted:boolean; unread:number; important:number; cursor:number; summary:string; last:number; updated:number;
};
export type Upload = { id:string; name:string; size:number; picture:number; mime:string };
export type Post = {
  seq:number; author:string; name:string; room:string; sent:number; text:string; files:Upload[];
  mentions:{id:string;name:string}[]; reply:{seq:number; name:string; text:string}|null;
};
export type Draft = { text:string; reply?:Post; files:File[]; nonce:string; mentions:Person[] };
export type Mail = { people:Person[]; rooms:Room[]; publish:boolean; since:string };
export type HistoryPage = { items:Post[]; older:boolean; newer:boolean };
export type Locate = (id:string,seq?:number)=>void;
export type Start = "direct"|"group"|"project"|Topic|{edit:Room};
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

// One subscription per workbench. The server wakes a pending request after a committed change.
export function useInbox(me:string){
  const [mail,setMail]=useState<Mail>();
  const [offline,setOffline]=useState(false);
  const [expired,setExpired]=useState(false);
  useEffect(()=>{
    let current:AbortController|undefined, timer=0, failures=0;
    function stop(){current?.abort();window.clearTimeout(timer)}
    async function listen(since=""){
      stop();
      if (document.hidden) return;
      current=new AbortController();
      const {signal}=current;
      try{
        const result=await request<Mail>(me,"sync",{since},signal);
        if (signal.aborted) return;
        failures=0;
        setOffline(false);
        setExpired(false);
        setMail(result);
        timer=window.setTimeout(()=>listen(result.since),60);
      } catch(e){
        if(signal.aborted) return;
        if(e instanceof Fault && [401,403,409].includes(e.status)){
          setMail(undefined);
          setExpired(true);
          return;
        }
        setOffline(true);
        timer=window.setTimeout(()=>listen(),Math.min(30000,1000*2**failures++));
      }
    }
    const resume=()=>{void listen()};
    resume();
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("online",resume);
    return ()=>{ stop();document.removeEventListener("visibilitychange",resume);window.removeEventListener("online",resume) };
  },[me]);
  return {mail,offline,expired};
}
