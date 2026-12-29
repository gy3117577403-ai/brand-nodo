import {useEffect,useRef,useState} from "react";
import {workspaceUrl} from "./trial-route";
import {ChevronRight, X} from "lucide-react";
import {Attachment, Icon} from "./message-panels";
import type {EngineeringRequest, Impact, OrderCard, ProductLine} from "./message-service";
import {Fault,request} from "./message-service";

const impactLabels={price:"成交价",due:"交期",agreement:"客户约定"};
const titles={approved:"待应用",returned:"已退回",applied:"已应用"};
export function changeStatus(item:EngineeringRequest){
  if(item.withdrawn)return "已撤回";
  if(item.failed)return "应用失败";
  return item.state==="pending"?(item.stage==="supervisor"?"待主管复核":"待销售确认"):titles[item.state];
}

// CAD finishes outside a user request. Poll only the current room while a
// revision is applying, and refresh the inbox once the pending set changes.
export function useApplying(me:string,room:string,card:OrderCard,offline:boolean){
  const pending=card.changes?.filter(r=>r.state==="approved"&&!r.failed).map(r=>r.id).join(",")||"";
  useEffect(()=>{
    if(!pending||offline)return;
    const controller=new AbortController();
    const {signal}=controller;
    let timer=0;
    async function check(){
      if(signal.aborted)return;
      if(!document.hidden){
        try{
          const response=await request<{ids:string[]}>(me,"applying",{room},signal);
          if(!signal.aborted&&pending.split(",").some(id=>!response.ids.includes(id))){
            window.dispatchEvent(new Event("nodo:message-refresh"));
            return;
          }
        }catch(e){
          if(signal.aborted)return;
          if(e instanceof Fault&&[401,403,404,409].includes(e.status)){
            window.dispatchEvent(new Event("nodo:message-refresh"));
            return;
          }
        }
      }
      timer=window.setTimeout(check,3000);
    }
    timer=window.setTimeout(check,2500);
    return ()=>{controller.abort();window.clearTimeout(timer)};
  },[me,room,pending,offline]);
}

export function EngineeringCard({item,line,first,open}:{
  item:EngineeringRequest;line:ProductLine;first:boolean;open:()=>void;
}){
  return <div className="mc-order-card">
    {first&&<div className="mc-facts">
      <div className="mc-facts-title"><strong>工程变更</strong><span>{changeStatus(item)}</span></div>
      <b>{line.name}</b>
      <div className="mc-change-summary">{item.summary}</div>
      {item.impacts.length>0&&<small>{item.impacts.map(i=>impactLabels[i]).join(" · ")}</small>}
    </div>}
    <button type="button" className="mc-link" onClick={open}>
      {!first&&<small>{changeStatus(item)}</small>}
      {item.canDecide?"查看并处理":"查看变更"}<ChevronRight/>
    </button>
  </div>;
}

export function EngineeringReview({card,item,line,me,offline,close,busyChange,showQuestion,drawing,timer}:{
  card:OrderCard;item:EngineeringRequest;line:ProductLine;me:string;offline:boolean;close:()=>void;
  busyChange:(next:boolean)=>void;showQuestion:(id:string)=>void;drawing:()=>void;timer:React.ReactNode;
}){
  const [note,setNote]=useState("");
  const [impacts,setImpacts]=useState<Impact[]>(item.impacts);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef(false);
  const first=item.stage==="sales";
  const request=useRef({key:"",nonce:""});
  async function submit(approve:boolean){
    if(active.current||!item.canDecide||offline)return;
    if(!approve&&!note.trim()){setError("请填写退回原因");return}
    const params={ref:item.task,projectId:item.projectId,draftVersion:item.version,stage:item.stage,changeId:item.id,
      decision:approve?"approve":"return",note:note.trim(),impacts:first&&approve?impacts:undefined};
    const key=JSON.stringify([card.ref,card.version,params]);
    if(request.current.key!==key)request.current={key,nonce:crypto.randomUUID()};
    active.current=true;busyChange(true);setBusy(true);setError("");
    try{
      if(!window.NodoOrderDiscussion)throw new Error("当前页面无法办理，请从工作台进入。");
      await window.NodoOrderDiscussion.submit(card.ref,card.version,"decideEngineering",params,request.current.nonce);
      close();
    }catch(e){setError(e instanceof Error?e.message:"处理失败，请重试")}
    finally{
      window.dispatchEvent(new Event("nodo:message-refresh"));
      active.current=false;busyChange(false);setBusy(false);
    }
  }
  return <div className="mc-edit" role="region" aria-label="工程变更详情">
    <div className="mc-edit-head"><strong>工程变更 · {changeStatus(item)}</strong>
      <Icon label="返回聊天" icon={X} click={close} disabled={busy}/></div>
    <div className="mc-scroll mc-edit-body">
      <b>{line.line+1} · {line.name}</b>
      <small>{item.author} · V{item.revision}{item.appliedRevision?" → V"+item.appliedRevision:""}</small>
      <div className="mc-change-lines">{item.summary.split("；").map((text,i)=><div key={i}>{text}</div>)}</div>
      <p>{item.reason}</p>
      <div className="mc-change-links">
        <a className="mc-link" href={workspaceUrl(card.href)}>查看订单</a>
        {line.fileId&&<button type="button" className="mc-link" disabled={busy} onClick={drawing}>核对原图</button>}
        {item.canModel&&<a className="mc-link" href={"./project-workbench.html?view=models&cabinetProject="+encodeURIComponent(item.projectId)}>查看三维</a>}
        {item.question&&<button type="button" className="mc-link" disabled={busy} onClick={()=>showQuestion(item.question!)}>关联疑问</button>}
      </div>
      {item.files?.map(f=><Attachment key={f.id} me={me} file={f}/>)}
      {item.salesName&&<small>销售确认 · {item.salesName} {item.salesNote}</small>}
      {item.reviewer&&<small>{first?"销售确认":"主管复核"} · {item.reviewer} {item.note}</small>}
      {first&&item.canDecide?<div className="mc-change-impacts">
        <b>影响范围</b>
        {(Object.keys(impactLabels) as Impact[]).map(key=><label className="mc-check-line" key={key}>
          <input type="checkbox" disabled={busy||item.impacts.includes(key)} checked={impacts.includes(key)}
            onChange={e=>setImpacts(e.target.checked?[...impacts,key]:impacts.filter(k=>k!==key))}/>
          {impactLabels[key]}</label>)}
      </div>:item.impacts.length>0&&<b>影响{item.impacts.map(k=>impactLabels[k]).join("、")}</b>}
      {item.canDecide&&<label>处理意见<textarea rows={3} disabled={busy} maxLength={1500}
        placeholder="退回时请填写原因" value={note} onChange={e=>setNote(e.target.value)}/></label>}
    </div>
    {(error||offline)&&<div className="mc-error" role="alert">{offline?"暂时离线，正在重连…":error}</div>}
    {item.canDecide&&<div className="mc-edit-actions">
      <button type="button" className="mc-secondary" disabled={busy||offline} onClick={()=>submit(false)}>退回</button>
      <button type="button" className="mc-primary" disabled={busy||offline} onClick={()=>submit(true)}>
        {busy?timer:first&&impacts.length?"同意并提交主管":"同意变更"}</button>
    </div>}
  </div>;
}
