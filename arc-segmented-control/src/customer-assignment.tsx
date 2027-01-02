import { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Search } from "lucide-react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { accountLabel, normalizedName, notifyChanges, request, type Member } from "./customers-api";
import { canAssign, directoryRead, type Access, type Row, type Target } from "./customer-list";
import { optionFor } from "./customer-tools";

function readRecipients(key:string):string[]{
  try {
    const values=JSON.parse(localStorage.getItem(key)||"[]");
    return Array.isArray(values)?values.filter(v=>typeof v==="string").slice(0,3):[];
  } catch {return [];}
}

export function StaffList({desk,counts,close,choose}:{desk:Access;counts:Record<string,number>;
  close:()=>void;choose:(id:string)=>void}){
  const [text,setText]=useState("");
  const unavailable=Object.keys(counts).filter(id=>!desk.people.some(p=>p.sales&&p.id===id));
  const rows=desk.people.filter(p=>p.sales&&normalizedName(accountLabel(p)).includes(normalizedName(text)))
    .sort((a,b)=>(counts[b.id]||0)-(counts[a.id]||0)||a.name.localeCompare(b.name,"zh-CN"));
  return <Dialog open onOpenChange={value=>{if(!value)close();}}>
    <DialogContent className="crm-dialog hub-staff arc-workbench-theme" title="人员交接"
      description="选择原负责人，查看你有权处理的在用客户。" closeLabel="关闭人员交接">
      <label className="hub-search"><Search size={16}/><input type="search" value={text} onChange={e=>setText(e.target.value)}
        placeholder="姓名、工号或团队" aria-label="查找原负责人"/></label>
      <div className="hub-people">
        {rows.map(p=><button type="button" key={p.id} disabled={!counts[p.id]} onClick={()=>choose(p.id)}>
          <span><strong>{p.name}</strong><small>{[p.number||p.account,p.team,p.department].filter(Boolean).join(" · ")}</small></span>
          <span>{counts[p.id]||0} 家</span><ArrowRight size={15}/></button>)}
        {!text&&unavailable.map((id,i)=><button type="button" key={id} onClick={()=>choose(id)}>
          <span>账号待核对 {i+1}<small>请先查看名下客户</small></span><span>{counts[id]} 家</span><ArrowRight size={15}/>
        </button>)}
        {!rows.length&&(text||!unavailable.length)&&<p>没有匹配的销售人员</p>}
      </div>
    </DialogContent>
  </Dialog>;
}

type Issue={id:string;message:string;status:number};
type AssignmentResult={count:number;failed:Issue[]};
type Props={
  desk:Access; selection:Target[]; allowNext:boolean; continued:boolean; query:object; end:()=>void;
  finished:(notice:string,next:boolean,success:string[])=>void; refresh:()=>void;
};

export function Assignment({desk,selection,allowNext,continued,query,end,finished,refresh}:Props){
  const [items,setItems]=useState(selection);
  const [target,setTarget]=useState("");
  const [more,setMore]=useState(continued);
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState("");
  const [issues,setIssues]=useState<Issue[]>([]);
  const lock=useRef(false);
  const people=useMemo(()=>desk.people.filter(p=>p.sales),[desk.people]);
  const single=items.length===1?items[0]:undefined;
  const transfer=items.some(c=>!!c.ownerId);
  const excluded=items.every(c=>c.ownerId===items[0].ownerId)?items[0].ownerId:"";
  const eligible=people.filter(p=>p.id!==excluded);
  const person=eligible.find(p=>p.id===target);
  const hint=items[0].original?.trim();
  const suggested=hint&&!transfer&&items.every(c=>c.original?.trim()===hint)?
    eligible.filter(p=>normalizedName(p.name)===normalizedName(hint)):[];
  const recentKey="nodo:customer-recipients:v1:"+desk.me;
  const recent=readRecipients(recentKey).map(id=>eligible.find(p=>p.id===id)).filter((p):p is Member=>!!p);
  const chosen=items.filter(c=>c.ownerId!==target||!target);
  const operation=transfer?"转移负责人":"分配负责人";
  const byKey=new Map(items.map(c=>[c.id,c]));
  const dismiss=()=>{if(!lock.current)end();};
  async function submit(){
    if(lock.current||!person||!chosen.length||issues.length)return;
    lock.current=true;setWorking(true);setMessage("");
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),20000);
    try{
      const result=await request<AssignmentResult>("/reassign","POST",{
        target:person.id,items:chosen.map(({id,revision,ownerId})=>({id,revision,ownerId}))
      },controller.signal);
      const failed=new Set(result.failed.map(v=>v.id));
      const ids=chosen.filter(c=>!failed.has(c.id)).map(c=>c.id);
      const note="已"+(transfer?"交接":"分配")+" "+result.count+" 家给 "+person.name;
      if(result.count){
        try{localStorage.setItem(recentKey,JSON.stringify([person.id,...recent.filter(p=>p!==person).map(p=>p.id)].slice(0,3)));}catch{/* optional */}
        notifyChanges();
      }else refresh();
      if(!result.failed.length)finished(note,more&&allowNext&&!!single,ids);
      else {
        setIssues(result.failed);
        setMessage((result.count?note+"，":"")+result.failed.length+" 家未处理");
      }
    }catch(e){
      // An interrupted response can follow a successful commit. Never resend blindly.
      refresh();
      setIssues(chosen.map(c=>({id:c.id,status:0,message:"需重新核对当前归属"})));
      setMessage(controller.signal.aborted?"提交超时，请先核对归属。":e instanceof Error?e.message:"提交未确认。");
    }finally{clearTimeout(timeout);setWorking(false);lock.current=false;}
  }
  async function review(){
    if(lock.current)return;
    lock.current=true;setWorking(true);
    try{
      const fresh=await directoryRead<Row[]>({...query,intent:"retry",keys:issues.map(v=>v.id)});
      // Do not substitute a new owner or revision for one the user actually confirmed.
      const remaining=fresh.filter(c=>canAssign(c)&&c.ownerId===byKey.get(c.id)?.ownerId&&c.revision===byKey.get(c.id)?.revision);
      if(!remaining.length){setMessage("归属、权限或版本已变化。请关闭窗口，在列表重新核对。");return;}
      setMessage(remaining.length===issues.length?"已重新核对，请确认接收人。":"已排除归属、权限或版本变化的客户。");
      setItems(remaining);setIssues([]);setMore(false);setTarget("");
    }catch(e){setMessage(e instanceof Error?e.message:"核对失败，请重试。");}
    finally{setWorking(false);lock.current=false;}
  }
  return <Dialog open onOpenChange={value=>{if(!value)dismiss();}}>
    <DialogContent className="crm-dialog hub-assign arc-workbench-theme" title={issues.length?"分配结果":operation}
      closeLabel="关闭分配" aria-describedby={undefined} onEscapeKeyDown={e=>{if(working)e.preventDefault();}}
      onInteractOutside={e=>{if(working)e.preventDefault();}}>
      {issues.length>0?<div className="hub-issues" role="alert">
        <strong>{message}</strong>
        <ul>{issues.map(v=><li key={v.id}>
          <span>{v.status===403||v.status===404?"不可访问的客户":byKey.get(v.id)?.name}</span>{v.message}
        </li>)}</ul>
        <div className="crm-actions">
          <Button size="sm" variant="secondary" disabled={working} onClick={dismiss}>关闭</Button>
          <Button size="sm" loading={working} disabled={working} onClick={()=>void review()}>核对未处理项</Button>
        </div>
      </div>:<>
        <div className="hub-assign-summary">
          <strong>{single?single.name:"已选择 "+items.length+" 家客户"}</strong>
          {single?<span>{single.ownerId?"当前负责人　"+(single.ownerLabel||"待核对"):"待分配"}
            {single.original&&"　·　原业务员 "+single.original}</span>:
            <details><summary>核对所选客户</summary><ul>{items.map(c=><li key={c.id}><span>{c.name}</span>
              <small>{c.ownerId?c.ownerLabel||"待核对":c.original||"待分配"}</small></li>)}</ul></details>}
        </div>
        <Combobox label="新负责人" value={person?.id||""} options={eligible.map(optionFor)} disabled={working}
          onValueChange={setTarget} placeholder="搜索姓名、工号、账号或团队" emptyMessage="没有符合条件的销售人员"/>
        {suggested.length===1&&<div className="hub-shortcuts">原业务员匹配
          <button disabled={working} onClick={()=>setTarget(suggested[0].id)}>{accountLabel(suggested[0])}</button></div>}
        {recent.some(p=>suggested.length!==1||suggested[0]!==p)&&<div className="hub-shortcuts">最近选择
          {recent.filter(p=>suggested.length!==1||suggested[0]!==p).map(p=>
            <button key={p.id} disabled={working} title={accountLabel(p)} onClick={()=>setTarget(p.id)}>{p.name} · {p.number||p.account}</button>)}</div>}
        {transfer&&<p className="hub-care">交接后撤销原报价授权，跨组时移除不符合条件的协办人和内勤。历史单据归属不变。</p>}
        {person&&<div className="hub-route" role="status"><Check size={15}/>{chosen.length} 家 → {accountLabel(person)}
          {chosen.length<items.length&&"（已排除同负责人 "+(items.length-chosen.length)+" 家）"}</div>}
        {message&&<p role="status">{message}</p>}
        <div className="crm-actions">
          {allowNext&&single&&!single.ownerId&&<label className="customer-check"><input type="checkbox"
            disabled={working} checked={more} onChange={e=>setMore(e.target.checked)}/>继续下一家</label>}
          <Button size="sm" variant="secondary" disabled={working} onClick={dismiss}>取消</Button>
          <Button size="sm" loading={working} disabled={working||!person||!chosen.length}
            onClick={()=>void submit()}>{transfer?"确认交接":"确认分配"}</Button>
        </div>
      </>}
    </DialogContent>
  </Dialog>;
}
