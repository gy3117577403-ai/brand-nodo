import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronLeft, ChevronRight, Ellipsis, RotateCcw, Search, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { moveCustomers, normalizedName, previewRemoval, readRecycle, type CustomerRef, type RemovedCustomer } from "./customers-api";

const errorText=(e:unknown)=>e instanceof Error?e.message:"操作失败，请重试。";

export function CustomerMore({remove=false, choose}:{remove?:boolean;choose:()=>void}){
  return <Popover.Root>
    <Popover.Trigger asChild>
      <Button type="button" size="sm" variant="ghost" className="crm-more" aria-label={remove?"客户档案更多操作":"客户列表更多操作"}>
        <Ellipsis size={18}/>
      </Button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={5} className="arc-workbench-theme crm-more-content"
        aria-label={remove?"档案操作":"目录操作"}>
        <Popover.Close asChild>
          <button className={remove?"crm-remove-link":""} onClick={choose}>
            <Trash2 size={15}/>{remove?"删除客户":"回收站"}
          </button>
        </Popover.Close>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export type RemoveTarget=CustomerRef & {unfiled?:boolean};

export function RemovalDialog({targets, linked, loading, dismiss, complete, refresh}:{
  targets:RemoveTarget[]; linked:(id:string)=>boolean; loading:boolean;
  dismiss:()=>void;complete:(message:string)=>void;refresh:()=>void;
}){
  const [blocked,setBlocked]=useState<Map<string,string>>();
  const [error,setError]=useState("");
  const [attempt,retry]=useState(0);
  const [busy,setBusy]=useState(false);
  const guard=useRef(false);
  useEffect(()=>{
    setBlocked(undefined);setError("");
    if(!targets.length)return;
    const controller=new AbortController();
    const records=targets.filter(r=>!r.unfiled);
    if(!records.length){setBlocked(new Map());return;}
    void previewRemoval(records,controller.signal).then(result=>{
      if(!controller.signal.aborted)setBlocked(new Map(result.blocked.map(r=>[r.id,r.reason])));
    }).catch(e=>{if(!controller.signal.aborted)setError(errorText(e));});
    return ()=>controller.abort();
  },[targets,attempt]);
  const reason=(c:RemoveTarget)=>c.unfiled?"待建档，原单据需保留":blocked?.get(c.id)||(linked(c.id)?"已关联业务单据，只能停用":"");
  const locked=targets.filter(c=>reason(c)).length;
  const ready=blocked&&!loading&&!error;
  async function remove(){
    if(!ready||locked||guard.current)return;
    guard.current=true;setBusy(true);
    try {
      const count=await moveCustomers("trash",targets);
      complete("已将 "+count+" 家客户移入回收站");
    }catch(e){setError(errorText(e));refresh();}
    finally{guard.current=false;setBusy(false);}
  }
  return <Dialog open={targets.length>0} onOpenChange={v=>{if(!v&&!guard.current)dismiss();}}>
    <DialogContent className="arc-workbench-theme crm-dialog crm-remove" title={ready&&locked?"所选客户暂不能删除":"移入回收站？"}
      description={ready&&locked?"请取消勾选受保护的客户，本次不会删除任何档案。":"移入后不能再用于新业务，管理员可在回收站恢复。"}
      closeLabel="关闭删除确认" onInteractOutside={e=>{if(busy)e.preventDefault();}}
      onEscapeKeyDown={e=>{if(busy)e.preventDefault();}}>
      <ul className="crm-removal-list">{targets.map(c=><li key={c.id}>
        <strong>{c.name}</strong><span>{c.code}</span>{reason(c)&&<small>{reason(c)}</small>}
      </li>)}</ul>
      {error?<p role="alert" className="customer-error">{error}</p>:!ready&&<p role="status">正在核对关联业务…</p>}
      <div className="crm-actions">
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={dismiss}>{locked?"返回":"取消"}</Button>
        {error?<Button size="sm" onClick={()=>retry(v=>v+1)}>重新核对</Button>:
          !locked&&<Button size="sm" className="crm-danger" onClick={remove} disabled={busy||!ready}>
            {busy?"正在移入…":targets.length>1?"移入回收站（"+targets.length+" 家）":"移入回收站"}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

export function RecycleDialog({open,close}:{open:boolean;close:()=>void}){
  const [items,setItems]=useState<RemovedCustomer[]>();
  const [error,setError]=useState("");
  const [term,setTerm]=useState("");
  const [page,setPage]=useState(0);
  const [attempt,retry]=useState(0);
  const [pending,setPending]=useState<RemovedCustomer>();
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const guard=useRef(false);
  const search=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setItems(undefined);setError("");setNotice("");setPending(undefined);setPage(0);setTerm("");
    void readRecycle(controller.signal).then(rows=>{if(!controller.signal.aborted)setItems(rows);})
      .catch(e=>{if(!controller.signal.aborted)setError(errorText(e));});
    return ()=>controller.abort();
  },[open,attempt]);
  const matches=items?.filter(c=>[c.name,c.code].some(s=>normalizedName(s).includes(normalizedName(term))))??[];
  const size=10, pages=Math.max(1,Math.ceil(matches.length/size)), current=Math.min(page,pages-1);
  async function restore(){
    if(!pending||guard.current)return;
    guard.current=true;setBusy(true);setError("");
    try{
      await moveCustomers("restore",[pending]);
      setItems(prev=>prev?.filter(r=>r.id!==pending.id));setPending(undefined);
      setNotice("已恢复「"+pending.name+"」");
      search.current?.focus();
    }catch(e){setError(errorText(e));setPending(undefined);}
    finally{guard.current=false;setBusy(false);}
  }
  return <Dialog open={open} onOpenChange={v=>{if(!v&&!guard.current)close();}}>
    <DialogContent title="客户回收站" description="恢复后保留原客户编号、归属及使用状态。" closeLabel="关闭回收站"
      className="arc-workbench-theme crm-dialog crm-recycle" onEscapeKeyDown={e=>{
        if(busy||pending){e.preventDefault();if(!busy)setPending(undefined);}
      }} onInteractOutside={e=>{if(busy)e.preventDefault();}}>
      <label className="customer-search"><Search size={16}/>
        <input ref={search} aria-label="搜索回收站" type="search" placeholder="搜索名称或客户编号" value={term}
          disabled={busy} onChange={e=>{setPage(0);setPending(undefined);setNotice("");setTerm(e.target.value);}}/>
      </label>
      {notice&&<p role="status" className="crm-success">{notice}</p>}
      {error?<p className="customer-error" role="alert">{error} <button onClick={()=>retry(v=>v+1)}>刷新</button></p>:
        !items?<p role="status">正在读取回收站…</p>:!matches.length?
          <div className="crm-bin-empty"><Trash2 size={22}/>{term?"未找到匹配的客户":"回收站为空"}</div>:
          <ul className="crm-recycle-list">{matches.slice(current*size,current*size+size).map(c=>
            <li key={c.id}>
              <div><strong>{c.name}</strong><small>{c.code} · {c.by} · {new Date(c.at).toLocaleString("zh-CN",{hour12:false})}</small></div>
              {pending?.id===c.id?<div className="crm-actions">
                <Button size="sm" variant="secondary" disabled={busy} onClick={()=>setPending(undefined)}>取消</Button>
                <Button size="sm" className="customer-primary" disabled={busy} onClick={restore}>{busy?"正在恢复…":"确认恢复"}</Button>
              </div>:<Button size="sm" variant="secondary" disabled={busy} onClick={()=>{setPending(c);setNotice("");}}>
                <RotateCcw size={14}/>恢复</Button>}
            </li>)}</ul>}
      {items&&matches.length>0&&!error&&<footer className="crm-list-footer"><span>共 {matches.length} 家</span>
        {pages>1&&<div className="crm-page">
          <Button size="sm" variant="secondary" aria-label="回收站上一页" disabled={busy||current===0}
            onClick={()=>{setPage(current-1);setPending(undefined);}}><ChevronLeft size={14}/></Button>
          <span>{current+1} / {pages}</span>
          <Button size="sm" variant="secondary" aria-label="回收站下一页" disabled={busy||current+1===pages}
            onClick={()=>{setPage(current+1);setPending(undefined);}}><ChevronRight size={14}/></Button>
        </div>}
      </footer>}
    </DialogContent>
  </Dialog>;
}
