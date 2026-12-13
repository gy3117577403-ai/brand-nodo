import { useEffect, useRef, useState } from "react";
import { ChevronRight, KeyRound, Monitor, Smartphone } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { Avatar, PortraitButton, setPortrait } from "./portrait";

type Profile = {
  name:string; number:string; team:string; id:string; photo:string; thumb:string;
  version:number; verified:boolean;
  sessions:{device:string; via:string; started:number|null; expires:number; current:boolean}[];
};
type Props = { id:string; job:string; tab:"profile"|"security"; onClose:()=>void; onPhoto:(src:string)=>void };
const time=(t:number)=>new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",
  timeZone:"Asia/Shanghai",hourCycle:"h23"}).format(new Date(t*1000));

export function AccountSettings({id,job,tab,onClose,onPhoto}:Props) {
  const [data, setData]=useState<Profile>();
  const [edit, change]=useState<string>();
  const [busy, setBusy]=useState(false);
  const [confirm, ask]=useState<"discard"|"end">();
  const [error, fail]=useState("");
  const [success, notify]=useState("");
  const [open, show]=useState(true);
  const controller=useRef<AbortController|null>(null);
  async function request(body?:object) {
    controller.current?.abort();
    const current=new AbortController();
    controller.current=current;
    fail("");notify("");setBusy(true);
    try {
      const res=await fetch("/api/workspace/account-profile",{credentials:"same-origin",cache:"no-store",
        signal:current.signal,method:body?"POST":"GET",headers:{"X-NODO-Request":"account-profile",
          ...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify({...body,id}):undefined});
      const info = await res.json();
      if (!res.ok) throw Error(info.error || "无法更新资料，请重试。");
      if (info.id !== id) throw Error("登录账号已更换，请刷新页面。");
      if (!current.signal.aborted) {
        setData(info);change(undefined);ask(undefined);
        onPhoto(info.thumb);setPortrait(id,info.thumb);
        if(body)notify(tab==="profile"?"头像已保存":"已退出其他会话");
      }
    } catch(err) {
      if (!current.signal.aborted)fail(err instanceof TypeError?"连接中断，请稍后重试。":(err as Error).message);
    } finally { if(!current.signal.aborted)setBusy(false); }
  }
  useEffect(()=>{void request();return ()=>controller.current?.abort();},[id]);
  const dirty=edit!==undefined && edit!==data?.photo;
  function dismiss(){
    if (busy && data) return;
    if (dirty) ask("discard");else show(false);
  }
  return <Dialog open={open} onOpenChange={v=>{if(!v)dismiss();}}>
    <DialogContent title={tab==="profile"?"个人资料":"账号安全"} className="arc-workbench-theme np-settings"
      closeLabel="关闭账号设置" onCloseAutoFocus={ev=>{ev.preventDefault();queueMicrotask(()=>{
        onClose();document.querySelector<HTMLButtonElement>("#workspace-account button")?.focus();
      });}}>
      {!data && !error && <div className="np-help" role="status">正在读取账号信息…</div>}
      {data && tab==="profile" && <>
        <div className="np-summary">
          {data.verified ? <PortraitButton id={id} name={data.name} size={88} value={edit??data.photo} disabled={busy}
            onChange={v=>{change(v);ask(undefined);notify("");fail("");}}/> :
            <Avatar id={id} name={data.name} size={88} src={data.photo}/>}
          <div><strong>{data.name}</strong>{job!==data.name&&<span>{job}</span>}</div>
        </div>
        <dl className="np-details">{[["登录工号",data.number],["办理组",data.team],["登录方式",data.sessions[0]?.via]].map(
          ([k,v])=><div key={k}><dt>{k}</dt><dd>{v||"未记录"}</dd></div>)}</dl>
      </>}
      {data && tab==="security" && <>
        <a href="/account/password" className="np-password"><KeyRound size={17}/>修改密码<ChevronRight size={16}/></a>
        <h3>有效会话</h3>
        {data.sessions.map((s,i)=><div className="np-session" key={i}>
          {/Android|iPhone|iPad/.test(s.device)?<Smartphone size={20}/>:<Monitor size={20}/>}
          <div><b>{s.device}</b>{s.current && <em>当前会话</em>}
            <span>{s.via} · {s.started?time(s.started)+" 登录":"登录时间未记录"}</span>
            <span>{time(s.expires)} 到期</span></div>
        </div>)}
      </>}
      {data && !data.verified && <p className="np-help">通过切换账号进入，仅可查看本次会话。请使用密码登录后管理头像和其他设备。</p>}
      {error && <p role="alert" className="np-error">{error}</p>}
      {success && <p role="status" className="np-help">{success}</p>}
      {confirm && <p role="alert" className="np-error">{confirm==="end"?"其他设备需要重新登录，确定继续吗？":"头像尚未保存，确定放弃吗？"}</p>}
      <div className="np-actions">
        {confirm ? <>
          <Button variant="secondary" disabled={busy} onClick={()=>ask(undefined)}>返回</Button>
          <Button variant="danger" disabled={busy} onClick={()=>confirm==="end"?void request({action:"endOthers"}):show(false)}>
            {confirm==="end"?"确认退出":"放弃修改"}</Button></> : <>
          {!data && error && <Button variant="secondary" onClick={()=>void request()}>重试</Button>}
          <Button variant="secondary" disabled={busy && !!data} onClick={dismiss}>{dirty?"取消":"关闭"}</Button>
          {tab==="profile" && data?.verified && dirty && <Button loading={busy}
            onClick={()=>void request({action:"portrait",photo:edit,version:data.version})}>保存头像</Button>}
          {tab==="security" && data?.verified && data.sessions.length>1 &&
            <Button variant="danger" onClick={()=>ask("end")}>退出其他会话</Button>}
        </>}
      </div>
    </DialogContent>
  </Dialog>;
}
