import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import {api,issue,physical,fromSelection,resume,type Context,type Plan,type Desk,type Edition,type Archive} from "./sales-studio";
import {mobileMesh} from "./sales-mobile-mesh";
import type {SalesModel} from "./sales-scene";
import {fieldsOf} from "./sales-studio";

export function useDesk(ctx:Context){
  const [desk,put]=useState<Desk>(),[versions,store]=useState<Edition[]>([]);
  const [error,fail]=useState(""),[saving,pending]=useState(false),[load,read]=useState(0);
  const cursor=useRef(0),current=useRef<Desk|undefined>(undefined),committed=useRef<Desk|undefined>(undefined),timer=useRef(0),live=useRef(false);
  const queue=useRef(Promise.resolve());
  const enqueue=useCallback((snapshot:Desk,freeze?:{model:SalesModel;reason:string})=>{
    clearTimeout(timer.current);
    if(live.current)pending(true);
    const next=queue.current.then(async()=>{
      if(!freeze&&committed.current===snapshot)return;
      const packet=await api<{seq:number;time:number;version:number}>(ctx,freeze?"freeze":"save",{
        seq:cursor.current,desk:snapshot,...(freeze?{mesh:mobileMesh(freeze.model),reason:freeze.reason}:{})});
      cursor.current=packet.seq;committed.current=snapshot;
      if(live.current){
        fail("");
        if(freeze)store(old=>[{version:packet.version,time:packet.time,reason:freeze.reason,
          plan:snapshot.plans.find(p=>p.id===snapshot.active)!,revision:ctx.line.revision,cover:snapshot.cover},...old]);
      }
    });
    queue.current=next.catch(e=>{if(live.current)fail(issue(e));});
    const work=queue.current;
    void work.then(()=>{if(live.current&&work===queue.current)pending(false);});
    return next;
  },[ctx.quote,ctx.line.key,ctx.line.revision,ctx.actor]);
  const flush=useCallback(async()=>{
    clearTimeout(timer.current);
    const next=current.current;
    if(next&&next!==committed.current)await enqueue(next);
    else await queue.current;
    if(current.current!==committed.current)throw Error("草稿还有更新，请保存后重试。");
  },[enqueue]);
  useEffect(()=>{
    let gone=false;live.current=true;
    api<Archive>(ctx,"read").then(r=>{
      if(gone)return;
      cursor.current=r.seq;
      const desk=resume(r.desk,fromSelection(ctx));
      current.current=desk;committed.current=r.desk||desk;
      put(desk);store(r.versions);fail("");
      if(r.desk&&desk!==r.desk)void enqueue(desk).catch(()=>{});
    }).catch(e=>{if(!gone)fail(issue(e));});
    function hidden(){if(document.hidden)void flush().catch(()=>{});}
    function leave(event:BeforeUnloadEvent){
      if(current.current!==committed.current){event.preventDefault();event.returnValue="";void flush().catch(()=>{});}
    }
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("beforeunload",leave);
    return ()=>{
      gone=true;live.current=false;
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("beforeunload",leave);
      clearTimeout(timer.current);
      if(current.current!==committed.current)void flush().catch(()=>{});
    };
  },[load,flush]);
  function patch(edit:Partial<Desk>,immediate=false){
    const next={...current.current!,...edit};
    current.current=next;put(next);pending(true);clearTimeout(timer.current);
    if(immediate)void enqueue(next).catch(()=>{});
    else timer.current=window.setTimeout(()=>void enqueue(current.current!).catch(()=>{}),430);
  }
  return {desk,versions,patch,flush,error,saving,dirty:current.current!==committed.current,
    discard:()=>{clearTimeout(timer.current);current.current=committed.current;},
    reload:()=>read(n=>n+1),freeze:(model:SalesModel,reason:string)=>enqueue(current.current!,{model,reason})};
}

// Geometry-free changes keep the mounted model. ScenePool coalesces simultaneous loads in both panes.
export function useProposal(ctx:Context,plan?:Plan){
  const same=!!plan&&physical(plan)===physical(fromSelection(ctx));
  const fields=plan&&!same?fieldsOf(ctx,plan):undefined;
  const key=fields?ctx.keyFor(fields):"";
  const [record,set]=useState<{key:string;model?:SalesModel;error?:string}>(),[attempt,again]=useState(0);
  const fits=!!fields&&[fields.width,fields.height,fields.depth,fields.thickness].every(v=>Number(v)>0&&Number(v)<=15000);
  const model=same?ctx.model:key&&record?.key===key?record.model:undefined;
  useLayoutEffect(()=>model?.retain(),[model]);
  useEffect(()=>{
    if(!key||!fields||!fits||!ctx.adopt)return;
    let current=true;
    const timer=window.setTimeout(()=>{
      ctx.pool.load(key,ctx.quote,ctx.line.key,ctx.line.revision,fields)
        .then(model=>{if(current)set({key,model});})
        .catch(e=>{if(current)set({key,error:issue(e)});});
    },300);
    return ()=>{current=false;clearTimeout(timer);};
  },[key,ctx.quote,ctx.pool,ctx.line.key,ctx.line.revision,!!ctx.adopt,fits,attempt]);
  const error=plan&&!same?(!ctx.adopt?"当前产品只读，请改看已存版本。":!fits?"请补全有效的柜体尺寸及料厚。":record?.key===key?record.error:""):"";
  return {model,error,retry:()=>{set(undefined);again(n=>n+1);}};
}
