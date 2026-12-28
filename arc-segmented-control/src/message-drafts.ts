import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {pending, productKey, type Draft, type Mail} from "./message-service";

type Drafts=Record<string,Draft>;
type Row={actor:string; key:string; saved:number; data:Draft};
const store="drafts";
const lifetime=7*24*60*60*1000;

// Only this origin's current account may restore its own unsent files. Files
// stay local (structured clone) until the author explicitly sends a message.
function openStore(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open("nodo-message-drafts",1);
    req.onupgradeneeded=()=>{
      const records=req.result.createObjectStore(store,{keyPath:["actor","key"]});
      records.createIndex("saved","saved");
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}

export const issueKey=(room:string,p:{task:string;line:number})=>"question/"+productKey(room,p);

export function useMessageDrafts(me:string,mail:Mail|undefined,expired:boolean){
  const [drafts,setDrafts]=useState<Drafts>({});
  const [ready,setReady]=useState(false);
  const [failed,setFailed]=useState(false);
  const [writing,setWriting]=useState(0);
  const database=useRef<IDBDatabase|undefined>(undefined);
  const previous=useRef<Drafts>({});
  useEffect(()=>{
    let live=true;
    const finish=(items:Row[]=[])=>{
      if(!live)return;
      const loaded=Object.fromEntries(items.map(r=>[r.key,r.data]));
      previous.current=loaded;
      setDrafts(local=>({...loaded,...local}));
      setReady(true);
    };
    const fail=()=>{if(live){setFailed(true);finish()}};
    void openStore().then(db=>{
      if(!live){db.close();return}
      database.current=db;
      db.onversionchange=()=>{db.close();if(live)setFailed(true)};
      const tx=db.transaction(store,"readwrite");
      const records=tx.objectStore(store);
      const range=IDBKeyRange.upperBound(Date.now()-lifetime);
      const cursor=records.index("saved").openKeyCursor(range);
      cursor.onsuccess=()=>{
        const expired=cursor.result;
        if(expired){records.delete(expired.primaryKey);expired.continue()}
      };
      const request=records.getAll(IDBKeyRange.bound([me,""],[me,[]]));
      tx.oncomplete=()=>finish(request.result.filter((r:Row)=>Date.now()-r.saved<lifetime));
      tx.onabort=fail;
    }).catch(fail);
    return ()=>{live=false;database.current?.close();database.current=undefined};
  },[me]);

  useEffect(()=>{
    if(!ready||(!mail&&!expired))return;
    const allowed=new Set<string>();
    if(mail&&!expired)for(const r of mail.rooms){
      if(!r.post)continue;
      allowed.add(r.id);
      if(r.card?.orderRoom)for(const line of r.card.lines){
        allowed.add(productKey(r.id,line));
        if(line.ask)allowed.add(issueKey(r.id,line));
      }
    }
    setDrafts(old=>Object.keys(old).some(k=>!allowed.has(k))?
      Object.fromEntries(Object.entries(old).filter(([k])=>allowed.has(k))):old);
  },[ready,mail,expired]);

  useLayoutEffect(()=>{
    const db=database.current;
    if(!ready||!db)return;
    const old=previous.current;
    const keys=[...new Set([...Object.keys(old),...Object.keys(drafts)])].filter(k=>old[k]!==drafts[k]);
    if(!keys.length)return;
    try{
      const tx=db.transaction(store,"readwrite");
      const records=tx.objectStore(store);
      setWriting(n=>n+1);
      tx.oncomplete=()=>setWriting(n=>n-1);
      tx.onabort=()=>{setWriting(n=>n-1);setFailed(true)};
      for(const key of keys){
        const data=drafts[key];
        if(pending(data))records.put({actor:me,key,saved:Date.now(),data} satisfies Row);
        else records.delete([me,key]);
      }
      previous.current=drafts;
    }catch{setFailed(true)}
  },[drafts,me,ready]);

  useEffect(()=>{
    if(!writing&&(!failed||!Object.values(drafts).some(pending)))return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[writing,drafts,failed]);
  return {drafts,setDrafts,failed,ready};
}