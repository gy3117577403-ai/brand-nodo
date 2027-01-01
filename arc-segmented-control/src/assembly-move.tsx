import * as Menu from "@radix-ui/react-dropdown-menu";
import {useEffect,useRef,useState} from "react";
import {Check,Undo2,X} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {materialRequest} from "./price-library-api";
import {notifyMaterialsChanged} from "./material-events";
import {failed} from "./assembly-readout";
import {canMove,kindTitle,readiness,unique,type Line} from "./assembly-directory";
import type {ConfigBook} from "./standard-api";

type Move={action:"move";kind:string;ids:string[]}|{action:"restore";batch:number};
type Plan={changes:{id:string;name:string;code:string;specification:string;before:{kind:string};after:{kind:string};
  beforeNames:string[];refs:Record<string,number>}[];check:string};
type Operation={input:Move;plan?:Plan;error?:string};
const kinds=["auxiliary","accessory"];
export function useMove(enabled:boolean,clear:()=>void,book:ConfigBook) {
  const [op,open]=useState<Operation>(),[saved,note]=useState<{id?:number;text:string}>();
  const lock=useRef(false),[saving,wait]=useState(false);
  const token=useRef<AbortController|null>(null);
  useEffect(()=>()=>token.current?.abort(),[]);
  function dismiss(){
    if(lock.current)return;
    token.current?.abort();open(undefined);
  }
  async function preview(input:Move){
    if(!enabled||lock.current)return;
    token.current?.abort();
    const controller=new AbortController();
    token.current=controller;
    const time=window.setTimeout(()=>controller.abort(),20000);
    open({input});
    try{
      const plan=await materialRequest<Plan>("preview",input,controller.signal);
      if(!controller.signal.aborted)open({input,plan});
    }catch(e){
      if(token.current===controller)open(old=>old?.input===input?{input,error:controller.signal.aborted?"读取超时，请重试":failed(e)}:old);
    }finally{clearTimeout(time);}
  }
  async function apply(){
    if(!enabled||!op?.plan||lock.current)return;
    lock.current=true;wait(true);
    const stop=new AbortController();
    const time=window.setTimeout(()=>stop.abort(),30000);
    try {
      const result=await materialRequest<{id:number;count:number}>("apply",{...op.input,check:op.plan.check},stop.signal);
      clear();open(undefined);
      note(op.input.action==="move"?{id:result.id,text:"已更新 "+result.count+" 个规格"}:{text:"已撤销类型调整"});
      notifyMaterialsChanged();
    } catch(e){
      if(stop.signal.aborted){
        open({input:op.input,error:"提交未收到回执，正在重新读取物料总库。请先核对当前类型。"});
        notifyMaterialsChanged();
      }else open({input:op.input,error:failed(e)});
    } finally{clearTimeout(time);lock.current=false;wait(false);}
  }
  function options(rows:Line[]){
    const stock=unique(rows.filter(canMove).flatMap(r=>r.stock));
    return kinds.map(kind=>{
      const ids=stock.filter(s=>s.kind!==kind).map(s=>s.id);
      return <Menu.Item key={kind} disabled={!ids.length||!enabled} onSelect={()=>preview({action:"move",ids,kind})}>
        {!ids.length&&<Check size={14}/>}{kindTitle(kind)}</Menu.Item>;
    });
  }
  const banner=saved&&<span className="ad-feedback" role="status">{saved.text}
    {saved.id&&<button disabled={!enabled} onClick={()=>preview({action:"restore",batch:saved.id!})}><Undo2/>撤销</button>}
    <button aria-label="关闭提示" onClick={()=>note(undefined)}><X/></button></span>;
  const dialog=<Dialog open={!!op} onOpenChange={v=>{if(!v)dismiss();}}>
    <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title={op?.input.action==="restore"?"撤销类型调整":"确认调整物料类型"}
      closeLabel="关闭" aria-describedby={undefined}>
      {op?.error?<div role="alert" className="std-warn">{op.error}</div>:!op?.plan?<p role="status">正在读取物料影响范围…</p>:<>
        <p>物料总库 · {op.plan.changes.length} 个规格　沿用原编号、装配关系和价格记录。新核算按调整后的类型取价，历史报价保持原值。</p>
        <div className="ad-impact">{op.plan.changes.map(c=>{
          const item=book.references?.[c.id],missing=item?readiness(item,c.after.kind):"请核对当前计价依据";
          return <div key={c.id}><b>{c.name}　{c.specification}</b>
            <strong>{kindTitle(c.before.kind)} → {kindTitle(c.after.kind)}</strong>
            <small>{c.code} · {c.beforeNames.join("、")||"未关联柜型"}</small>
            <span data-warning={!!missing}>{missing?missing+"，不按零元计":c.after.kind==="accessory"?"按绑定公式核算":"按采购单价核算"}</span>
          </div>;
        })}</div>
        {!enabled&&<p role="alert">请先处理当前规则草稿或等待刷新。</p>}
      </>}
      <div className="std-actions std-footer">
        <Button size="sm" variant="secondary" onClick={dismiss} disabled={saving}>取消</Button>
        {op?.error?<Button size="sm" onClick={()=>preview(op.input)} disabled={!enabled}>重新读取</Button>:
          <Button size="sm" disabled={saving||!op?.plan||!enabled} onClick={apply}>{saving?"正在提交…":op?.input.action==="restore"?"确认撤销":"确认调整"}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
  return {options,banner,dialog};
}
