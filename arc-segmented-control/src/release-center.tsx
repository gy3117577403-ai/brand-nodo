import {useCallback, useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {ChevronDown, History, RefreshCw, Search, CheckCheck, SlidersHorizontal, Settings2} from "lucide-react";
import {Dialog, DialogContent, DialogTrigger} from "./arc/dialog/dialog";
import "./release-center.css";
import {Requests} from "./request-center";
import type {Feed as RequestFeed} from "./request-flow";

type Release = {
  id:string; version:string; module:string; title:string; detail:string; author:string;
  time:string; kind:string; read:boolean; publisher:string; impact:string; action:string;
  tone?:string; mode:string; commit?:string; source?:string; files?:string[];
};
type Plan = Pick<Release,"title"|"author"|"time"|"detail"> & {
  source:string; commit:string; status:string; files:string[]; remaining:number;
  conflicts:string[]; operator:string;
};
type Management = {
  plans:Plan[]; drift:string[]; mismatch:boolean; revision:string;
  failures:{title:string; time:string; operator:string; reason:string}[];
};
type Feed = {items:Release[]; management?:Management; unconfigured?:boolean};
const date = (value:string) => value.slice(0,19).replace("T"," ");
const manage = "发布管理";

function Files({files}:{files:string[]}) {
  return <details><summary>查看 {files.length} 个变动文件</summary>
    <div className="rc-paths">{files.join("\n")}</div></details>;
}

function Plans({info,matches}:{info:Management; matches:(row:object)=>boolean}) {
  const warning = info.drift.length > 0 || info.mismatch;
  const plans = info.plans.filter(matches);
  const failures = info.failures.filter(matches);
  return <>
    <div className={warning ? "rc-warning" : "rc-status"}>
      <strong>{warning ? "现场有未登记变动，常规发布将被拦截" : "现场文件与登记记录一致"}</strong>
      <div>登记版本 {info.revision.slice(0,10)} · 仅比较已上报的改动</div>
      {info.mismatch && <div>运行版本号与登记不符</div>}
      {info.drift.length > 0 && <div className="rc-paths">{info.drift.join("\n")}</div>}
    </div>
    <h3>本地与服务器</h3>
    {!plans.length && <p className="rc-empty">暂无符合条件的上报</p>}
    {plans.map((p,i)=><article className="rc-plan" key={p.commit+i}>
      <strong>{p.title}</strong>
      <dl><dt>同步状态</dt><dd>{p.status} · {p.remaining} 个文件未同步</dd>
        <dt>更新人</dt><dd>{p.author}</dd><dt>上报时间</dt><dd>{date(p.time)}</dd>
        <dt>本地来源</dt><dd>{p.source} · {p.commit.slice(0,10)}</dd></dl>
      <div className="rc-text">{p.detail}</div>
      {!!p.conflicts.length && <div className="rc-warning">请先合并冲突{"\n"+p.conflicts.join("\n")}</div>}
      <Files files={p.files}/>
    </article>)}
    {!!failures.length && <h3>最近拦截与失败</h3>}
    {failures.map((f,i)=><div key={i} className="rc-warning">
      {f.title+"\n"+f.operator+" · "+date(f.time)+"\n"+f.reason}</div>)}
  </>;
}

function Center({actor}:{actor:string}) {
  const [data,setData] = useState<Feed>();
  const [open,setOpen] = useState(false);
  const [searching,showSearch] = useState(false);
  const [filtering,showFilters] = useState(false);
  const [filter,select] = useState("全部");
  const [expanded,expand] = useState("");
  const [query,search] = useState("");
  const [message,feedback] = useState("");
  const [busy,setBusy] = useState(false);
  const fetching = useRef(false);
  const pending = useRef(new Set<string>());
  const failed = useRef<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const sync = useCallback(async (ids:string[]=[])=>{
    ids.forEach(id=>pending.current.add(id));
    if(fetching.current) return;
    fetching.current=true;
    setBusy(true);
    const seen = [...new Set([...failed.current,...pending.current])];
    pending.current.clear();
    try {
      const resp=await fetch("/api/workspace/releases",{
        method:"POST", cache:"no-store", signal:AbortSignal.timeout(15000),
        headers:{"Content-Type":"application/json","X-NODO-Request":"releases"},
        body:JSON.stringify({actor,seen})
      });
      if([401,403,409].includes(resp.status)){
        setData(undefined);
        failed.current=[];
        pending.current.clear();
        select("全部");
        expand("");
        window.dispatchEvent(new CustomEvent("nodo:release-access",{detail:resp.status}));
        feedback(resp.status===401?"登录已过期，请在新标签页重新登录原账号后重试。":
          resp.status===409?"账号已切换，请切回原账号后重试。":"当前账号无权查看更新，请核对工作台权限。");
        return;
      }
      if(!resp.ok) throw new Error("service");
      const result:Feed=await resp.json();
      if(!Array.isArray(result.items)) throw new Error();
      failed.current=[];
      setData(result);
      feedback("");
      window.dispatchEvent(new CustomEvent("nodo:release-access",{detail:200}));
    } catch (error) {
      failed.current=seen;
      const reason=!navigator.onLine?"网络已断开":error instanceof Error&&error.name==="TimeoutError"?"读取超时":
        error instanceof TypeError?"无法连接更新服务":"更新服务暂不可用";
      feedback(reason+(seen.length?"，已读未保存，请重试。":"，请重试。"));
    } finally {
      fetching.current=false;
      setBusy(false);
      if(pending.current.size) void sync();
    }
  },[actor]);
  useEffect(()=>{
    const update=()=>{ if(!document.hidden) void sync(); };
    update();
    const timer=setInterval(update,60000);
    document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  },[sync]);
  const rows=data?.items??[];
  const unread=rows.filter(r=>!r.read);
  const count=unread.length;
  const matches=(row:object)=>Object.values(row).join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const visible=rows.filter(r=>matches(r)&&(filter==="全部"||filter===r.module||
    filter==="未读"&&(!r.read||expanded===r.id)));
  const tabs=["全部","工程端","销售端","系统","未读"];
  const reset=()=>{expand("");list.current?.scrollTo(0,0);};
  const [requests,saveRequests] = useState<RequestFeed>();
  const [selected,chooseRequest] = useState<{number:number}>();
  return <>
  <Requests actor={actor} onFeed={saveRequests} selected={selected} showRelease={id=>{
    select("全部");search("");expand(id);setOpen(true);void sync([id]);
    setTimeout(()=>document.getElementById("rc-"+id)?.scrollIntoView({block:"nearest"}),300);
  }}/>
  <Dialog open={open} onOpenChange={v=>{setOpen(v);if(v) void sync();}}>
    <DialogTrigger asChild>
      <button className="rc-trigger" type="button" title={count ? "更新中心，" + count + " 条未读" : "更新中心"}
        aria-label={count?"更新中心，"+count+" 条未读":"更新中心"}>
        <History size={16} strokeWidth={1.7}/><span>更新中心</span>
        {count>0&&<b>{count>99?"99+":count}</b>}
      </button>
    </DialogTrigger>
    <DialogContent className="arc-workbench-theme rc-modal" title={filter===manage ? manage : "更新中心"}
      aria-describedby={undefined} closeLabel="关闭更新中心">
      <div id="release-center">
        <div className="rc-tools">
          <button type="button" title="搜索" aria-label="搜索" aria-pressed={searching}
            onClick={()=>{showSearch(!searching);search("");reset();}}><Search size={16}/></button>
          {filter!==manage&&<button type="button" title="筛选" aria-label="筛选" aria-pressed={filtering}
            onClick={()=>{showFilters(!filtering);select("全部");reset();}}><SlidersHorizontal size={16}/></button>}
          <button className="rc-reload" type="button" aria-label="刷新" title="刷新" disabled={busy}
            onClick={()=>void sync()}><RefreshCw size={16}/></button>
          {filter!==manage&&<button type="button" title="全部已读" aria-label="全部已读" disabled={!count||busy}
            onClick={()=>{expand("");void sync(unread.map(r=>r.id));}}><CheckCheck size={17}/></button>}
          {data?.management&&<button type="button" title={filter===manage?"返回更新中心":manage}
            aria-label={filter===manage?"返回更新中心":manage} aria-pressed={filter===manage}
            onClick={()=>{select(filter===manage?"全部":manage);showFilters(false);search("");reset();}}>
            <Settings2 size={16}/></button>}
        </div>
        {searching&&<div className="rc-bar">
          <label><Search size={16}/><input autoFocus type="search" aria-label="搜索更新" placeholder="搜索内容、人员或版本"
            value={query} onChange={e=>{search(e.target.value);reset();}}/></label>
        </div>}
        {filtering&&filter!==manage&&<div className="rc-tabs">{tabs.map(name=><button key={name} type="button"
          aria-pressed={name===filter} onClick={()=>{select(name);reset();}}>{name}</button>)}</div>}
        {message&&<div className="rc-feedback" role="alert">{message} <button type="button" onClick={()=>void sync()}>重试</button></div>}
        <div className="rc-list" ref={list}>
          {filter===manage && data?.management ? <Plans info={data.management} matches={matches}/> :
            visible.map(row=><article className="rc-item" key={row.id} id={"rc-"+row.id}>
              <button className="rc-entry" type="button" aria-expanded={expanded===row.id}
                onClick={()=>{
                  expand(expanded===row.id?"":row.id);
                  if(!row.read) void sync([row.id]);
                }}>
                <strong className="rc-name">{!row.read&&<i aria-label="未读"/>}{row.title}</strong>
                <time dateTime={row.time} title="北京时间">{date(row.time)}</time>
                <span className="rc-person" data-tone={row.tone||"gray"}>{row.publisher}</span>
                <ChevronDown size={16}/>
              </button>
              {expanded===row.id&&<div className="rc-detail">{row.detail}
                {requests?.cards.filter(c=>c.events.some(e=>e.release===row.id)).map(c=>
                  <button type="button" key={c.code} onClick={()=>{setOpen(false);chooseRequest({number:c.number});}}>
                    {c.code} · {c.title}</button>)}</div>}
            </article>)}
          {filter!==manage&&!visible.length&&!message&&<p className="rc-empty">
            {!data?"正在读取更新…":data.unconfigured?"尚未接入发布记录":filter==="未读"?"没有符合条件的未读更新":"暂无符合条件的更新"}
          </p>}
        </div>
      </div>
    </DialogContent>
  </Dialog></>;
}

const account=JSON.parse(document.querySelector("#nodo-account")?.textContent||"null");
if(account?.id&&!document.getElementById("rc-launcher")){
  const host=document.createElement("div");
  host.id="rc-launcher";
  const mount=()=>{
    const rail=document.querySelector(".workspace-rail-tools");
    const slot=rail||document.querySelector("#costing-session");
    if(slot&&host.parentNode!==slot)
      slot.insertBefore(host,rail?rail.querySelector(":scope > .workspace-account"):slot.firstChild);
  };
  mount();
  createRoot(host).render(<Center actor={account.id}/>);
  // Navigation can recreate the rail without reloading the authenticated page.
  new MutationObserver(()=>{if(!host.isConnected)mount();}).observe(document.body,{childList:true,subtree:true});
}
