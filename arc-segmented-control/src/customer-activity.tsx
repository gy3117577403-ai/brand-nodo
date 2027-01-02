import { useState } from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { newRecordId } from "./record-id";
import { assignedStatus, notifyChanges, request, type Customer } from "./customers-api";
import type { WorkDocument } from "./customer-profile";
import "./customer-activity.css";

type Log = {id:string; at:string; kind:string; source:string; text:string; title?:string; author?:string;
  result?:string; next?:string|null; side?:string; href?:string};
export type Activity = { tags:string[]; records:Log[]; added?:number };
const stamp = (at:string)=>new Date(Date.parse(at)+28800000).toISOString().slice(0,16).replace("T"," ");
const channels:Record<string,string>={email:"邮件",wechat:"微信",wecom:"企业微信",platform:"客户平台"};

export function timeline(records:Log[],docs:WorkDocument[]){
  const rows:Log[]=[];
  const groups=new Map<string,Log[]>();
  for(const r of records){
    if(r.source!=="chat"){rows.push(r.kind === "询盘" ? { ...r, kind: "其他" } : r);continue}
    const key=stamp(r.at).slice(0,10);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(r);
  }
  for(const [key,items] of groups){
    items.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const last=items.at(-1)!;
    const focus=items.filter(i=>i.side==="客户").at(-1)??last;
    rows.push({id:"thread-"+key,at:last.at,kind:"客户会话",source:"chat",title:focus.text.slice(0,60),
      text:items.map(i=>stamp(i.at).slice(11)+" "+i.author+"　"+i.text).join("\n"),author:items.length+" 条消息"});
  }
  for(const d of new Map(docs.filter(d=>d.kind.includes("报价")).map(d=>[d.key,d])).values()){
    const issued=d.dispatchedAt||d.firstSentAt;
    if(issued) rows.push({id:"sent-"+d.key,at:issued,source:"system",kind:channels[d.channel||""]||"发出报价",
      title:"发送报价单 "+d.code, text:d.subject, href:d.href});
    const f=d.followup;
    if(f?.recordedAt)rows.push({id:"follow-"+d.key,at:f.recordedAt,source:"system",kind:"报价跟进",
      title:d.code+" · "+d.subject,text:f.note,next:f.nextAt,href:d.href});
  }
  return rows.filter(r=>Number.isFinite(Date.parse(r.at))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
}

export function Timeline({rows,compact=false}:{rows:Log[];compact?:boolean}){
  return rows.length?<ol className="ci-log">{(compact?rows.slice(0,3):rows).map(r=>
    <li key={r.id}>
      <small>{stamp(r.at)} · {r.kind} · {r.source==="manual"?"人工记录":r.source==="chat"?"聊天归档":"系统记录"}{r.author&&" · "+r.author}</small>
      <strong>{r.href?<a href={r.href}>{r.title}</a>:r.title}</strong>
      {r.source==="chat"? !compact&&<details><summary>查看会话</summary><p>{r.text}</p></details>:r.text&&<p>{r.text}</p>}
      {!compact&&<div>{r.result&&<em data-good={r.result==="有效"}>{r.result}</em>}{r.next&&"下次跟进日期 "+r.next.slice(0,10)}</div>}
    </li>)}</ol>:<p className="ci-empty">暂无跟进记录</p>;
}

function boardTags(customers:Customer[],owner:string,current:Customer){
  const choices=new Set<string>();
  for(const c of [current,...customers]){
    for(const v of [c.category,assignedStatus(c),c.region,c.profile?.industry])if(v&&v.length<=40)choices.add(v);
  }
  try{
    const config=JSON.parse(localStorage.getItem("nodo:customer-board-columns:"+owner)||"{}");
    for(const col of config.custom??[]){
      if(!col.source&&Array.isArray(col.options))for(const value of col.options)
        if(typeof value==="string"&&value.trim()&&value.length<=40)choices.add(value);
    }
  }catch{ /* Local board preferences are optional. */ }
  return [...choices];
}
function readMessages(text:string){
  return text.trim().split(/\r?\n/).filter(l=>l.trim()).map((line,i)=>{
    const m=line.trim().match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)\s+(客户|我方)(?:[（(]([^()（）]+)[）)])?\s*[:：]\s*(.+)$/);
    if(!m)throw Error("第 "+(i+1)+" 行无法识别，请按示例填写时间、身份和内容。");
    return {at:m[1]+"T"+m[2]+"+08:00",side:m[3],author:m[4],text:m[5]};
  });
}
type Mode="客户标签"|"记录跟进"|"导入聊天"|"";
export function ActivityTools({c,customers,owner,activity,onSaved,host,show,rows,quick=false}:{
  c:Customer;customers:Customer[];owner:string;activity?:Activity;onSaved:(v:Activity)=>void;
  host:HTMLElement|null;show:boolean;rows:Log[];quick?:boolean
}){
  const [mode,setMode]=useState<Mode>(quick?"记录跟进":"");
  const [tags,setTags]=useState<string[]>([]);
  const [custom,setCustom]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [nonce,setNonce]=useState(()=>newRecordId());
  const now=stamp(new Date().toISOString()).replace(" ","T");
  const allowed=!!activity&&!!c.canEdit&&!c.paused&&!c.poolTeam&&!c.pendingOwner;
  function open(v:Mode){
    setError("");setNotice("");setNonce(newRecordId());setCustom("");setTags(activity?.tags??[]);setMode(v);
  }
  function add(){
    if(custom.trim())setTags([...new Set([...tags,custom.trim()])]);
    setCustom("");
  }
  async function submit(form:HTMLFormElement){
    if(busy)return;
    setBusy(true);setError("");
    try{
      const f=new FormData(form);
      const field=(name:string)=>String(f.get(name)||"").trim();
      const payload=mode==="客户标签"?{action:"tags",tags:[...new Set([...tags,custom.trim()].filter(Boolean))],previous:activity?.tags}
        :mode==="导入聊天"?{action:"chatImport",messages:readMessages(field("messages"))}
        :{action:"communication",id:nonce,at:field("at")+"+08:00",kind:field("kind"),result:field("result"),
          title:field("title"),text:field("text"),next:field("next")};
      const saved=await request<Activity>("/"+c.id+"/action","POST",{revision:c.revision,...payload});
      onSaved(saved);
      notifyChanges();
      if(mode==="导入聊天")setNotice("新增 "+saved.added+" 条消息，重复消息已跳过。");
      setMode("");
    }catch(e){setError(e instanceof Error?e.message:"保存失败，请重试。")}
    finally{setBusy(false)}
  }
  const choices=mode==="客户标签"?boardTags(customers,owner,c):[];
  return <>
    {host&&allowed&&createPortal(<button type="button" className="hub-button" onClick={()=>open("记录跟进")}>记录跟进</button>,host)}
    {show&&<section className="ci-panel"><header><h3>跟进记录</h3>
      {allowed&&<div className="ci-actions"><button onClick={()=>open("客户标签")}>客户标签</button>
        <button onClick={()=>open("导入聊天")}>导入聊天</button></div>}</header>
      {notice&&<p role="status">{notice}</p>}<Timeline rows={rows}/></section>}
    <Dialog open={!!mode&&allowed} onOpenChange={v=>{if(!v&&!busy)setMode("")}}>
      <DialogContent className="arc-workbench-theme ci-dialog" title={mode} closeLabel="关闭" description={c.name}>
        <form key={mode} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget)}}>
          {mode==="客户标签"?<>
            <h4>选择客户标签</h4>
            <div className="ci-tags">{[...new Set([...choices,...tags])].map(v=>
              <button key={v} type="button" aria-pressed={tags.includes(v)}
                onClick={()=>setTags(tags.includes(v)?tags.filter(x=>x!==v):[...tags,v])}>{v}</button>)}</div>
            <label>自定义标签<div className="ci-actions"><input maxLength={40} value={custom} placeholder="输入标签名称"
              onChange={e=>setCustom(e.currentTarget.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();add()}}}/>
              <button type="button" onClick={add}>添加</button></div></label>
          </>:mode==="记录跟进"?<>
            <div className="ci-pair"><label>沟通方式<select name="kind">{["电话","拜访","邮件","微信","会议","其他"].map(v=><option key={v}>{v}</option>)}</select></label>
            <label>沟通时间（北京时间）<input required type="datetime-local" name="at" defaultValue={now}/></label></div>
            <label>跟进主题<input name="title" required maxLength={120} placeholder="例如，确认柜体尺寸"/></label>
            <label>跟进内容<textarea name="text" rows={3} maxLength={3000} placeholder="沟通要点及下一步安排"/></label>
            <div className="ci-pair"><label>沟通结果<select required name="result" defaultValue=""><option value="" disabled>请选择</option>
              {["有效","待跟进","未接通","无效"].map(v=><option key={v}>{v}</option>)}</select></label>
              <label>下次跟进日期<input type="date" required name="next"/></label></div>
          </>:<><label>客户聊天记录（北京时间）<textarea name="messages" rows={8} required
            placeholder={"2026-12-23 10:20 客户：图纸收到了吗？\n2026-12-23 10:21 我方（张工）：已收到，正在核算。"}/></label>
            <p>仅粘贴该客户授权的会话，每行一条，按天自动归档并去重。可在身份后用括号标明姓名。</p></>}
          {error&&<p role="alert" className="customer-error">{error}</p>}
          <footer><Button type="button" variant="secondary" disabled={busy} onClick={()=>setMode("")}>取消</Button>
            <Button type="submit" disabled={busy}>{busy?"保存中…":mode==="导入聊天"?"导入":"保存"}</Button></footer>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
