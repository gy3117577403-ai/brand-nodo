import {useCallback,useEffect,useRef,useState} from "react";
import {ArrowLeft, GitPullRequest, Plus, RefreshCw, Columns3, List, ChartNoAxesColumn, ChevronRight, Search} from "lucide-react";
import {Dialog,DialogContent,DialogTrigger} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {type Feed,type Card,final,overdue,pending,status,stamp,Statistics} from "./request-flow";
import {Create} from "./request-form";
import {Detail} from "./request-detail";
import "./request-center.css";

type View="需求中心"|"发布需求"|"开发统计"|"需求详情";
const group=(c:Card)=>final(c)?"已结束":c.state==="处理中"?"处理中":c.state;
const attention=(c:Card,feed:Feed)=>c.unread||pending(c,feed.dev)||
  (c.mine||c.following||!!c.branches[feed.dev])&&overdue(c,feed.today);

function ListView({feed,open}:{feed:Feed;open:(c:Card)=>void}){
  const [filter,pick]=useState("全部"),[query,search]=useState(""),[board,toggle]=useState(false);
  const [person,who]=useState(""),[stage,limit]=useState("");
  const stages=["处理中","待发布","待验收","已结束"];
  const scopes:Record<string,(c:Card)=>boolean>={"全部":()=>true,"待我处理":c=>pending(c,feed.dev),
    "我提出的":c=>c.mine,"我关注的":c=>c.following,"未读":c=>c.unread,"提到我":c=>c.mentioned,"已超期":c=>overdue(c,feed.today)};
  if(feed.dev)scopes["分配给我"]=c=>!!c.branches[feed.dev];
  const rows=feed.cards.filter(c=>scopes[filter](c)&&(!person||c.branches[person])&&(!stage||group(c)===stage)&&
    [c.code,c.title,c.owner,c.module,c.team,c.criteria,status(c),...c.events.map(e=>e.text)].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Number(attention(b,feed))-Number(attention(a,feed))||b.updated.localeCompare(a.updated)||b.number-a.number);
  const row=(c:Card)=><button key={c.code} className="rq-item" onClick={()=>open(c)}>
    <span><b>{c.unread&&<i aria-label="未读"/>}{c.mentioned?"@我 · ":""}{c.title}</b>
      <small>{c.owner} · {c.module} · {stamp(c.updated)}{c.round>1?" · 第 "+c.round+" 轮":""}</small></span>
    <span className="rq-row">{Object.keys(c.branches).map(k=><span key={k} className="rq-tag" data-color={k}>{feed.people[k]}</span>)}</span>
    <span><strong>{status(c)}</strong><small className={overdue(c,feed.today)||c.priority==="紧急"?"rq-late":""}>
      {c.priority}{c.due?" · "+(overdue(c,feed.today)?"已超期 ":"")+c.due.slice(5):""}</small></span>
    <ChevronRight size={16}/>
  </button>;
  return <>
    <div className="rq-filters">
      <div className="rq-row">{Object.keys(scopes).map(k=><button className="rq-btn" key={k} aria-pressed={filter===k}
        onClick={()=>pick(k)}>{k} {feed.cards.filter(scopes[k]).length||""}</button>)}</div>
      <div className="rq-row">
        <label className="rq-search"><Search size={15}/><input type="search" aria-label="搜索需求" value={query} onChange={e=>search(e.target.value)} placeholder="搜索标题、编号、提出人或内容"/></label>
        <select aria-label="负责人" value={person} onChange={e=>who(e.target.value)}><option value="">全部开发</option>{Object.entries(feed.people).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select>
        <select aria-label="阶段" value={stage} onChange={e=>limit(e.target.value)}><option value="">全部阶段</option>{stages.map(t=><option key={t}>{t}</option>)}</select>
        <button className="rq-btn" aria-label={board?"列表":"看板"} title={board?"列表":"看板"} onClick={()=>toggle(!board)}>{board?<List size={16}/>:<Columns3 size={16}/>}</button>
      </div>
    </div>
    <div className="rq-scroll">{!rows.length?<div className="rq-empty"><GitPullRequest size={26}/>{feed.cards.length?"暂无符合条件的需求":"暂无需求"}</div>:
      board?<div className="rq-board">{stages.filter(t=>!stage||stage===t).map(t=><section key={t}><strong>{t} · {rows.filter(c=>group(c)===t).length}</strong>
        {rows.filter(c=>group(c)===t).map(row)}</section>)}</div>:rows.map(row)}</div>
  </>;
}
export function Requests({actor,onFeed,showRelease,selected}:{actor:string;onFeed:(data:Feed)=>void;showRelease:(id:string)=>void;selected?:{number:number}}){
  const [open,toggle]=useState(false),[feed,set]=useState<Feed>(),[view,go]=useState<View>("需求中心");
  const [id,pick]=useState(0),[error,warn]=useState(""),[busy,wait]=useState(false);
  const lock=useRef(false),seq=useRef(0);
  const request=useCallback(async(data:Record<string,unknown>)=>{
    const resp=await fetch("/api/workspace/releases",{method:"POST",cache:"no-store",signal:AbortSignal.timeout(30000),
      headers:{"X-NODO-Request":"requests","Content-Type":"application/json"},body:JSON.stringify({actor,...data})});
    if(!resp.ok){
      const info=await resp.json().catch(()=>({}));
      if(resp.status===401||info.error?.includes("账号已切换")){set(undefined);toggle(false);}
      throw Error(info.error||"无法读取需求，请刷新重试。");
    }
    return resp;
  },[actor]);
  const fetchFile=useCallback(async(number:number,file:string)=>(await request({number,file,action:"附件"})).blob(),[request]);
  const sync=useCallback(async(data:Record<string,unknown>={})=>{
    if(lock.current)return false;
    const writing=!!data.action,token=++seq.current;
    if(writing){lock.current=true;wait(true);}
    try{
      const next:Feed=await (await request(data)).json();
      if(token!==seq.current)return false;
      set(next);onFeed(next);
      if(writing||data.manual)warn("");
      if(data.action==="发布需求"){pick(next.selected!);go("需求详情");}
      return true;
    }catch(e){if(token===seq.current)warn(e instanceof Error?e.message:"连接失败");return false;}
    finally{if(writing){lock.current=false;wait(false);}}
  },[request,onFeed]);
  useEffect(()=>{
    const check=()=>{if(!document.hidden)void sync();};
    check();const timer=setInterval(check,open?15000:60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[sync,open]);
  useEffect(()=>{if(selected){pick(selected.number);go("需求详情");toggle(true);}},[selected]);
  const card=feed?.cards.find(c=>c.number===id);
  const count=feed?.cards.filter(c=>attention(c,feed)).length||0;
  const enter=(c:Card)=>{go("需求详情");pick(c.number);warn("");if(c.unread)void sync({number:c.number,version:c.version,action:"已读"});};
  return <Dialog open={open} onOpenChange={v=>{if(!busy){toggle(v);if(v){go("需求中心");warn("");}}}}>
    <DialogTrigger asChild><button className="rc-trigger" title="需求中心" type="button" aria-label="需求中心">
      <GitPullRequest size={16}/><span>需求中心</span>{count>0&&<b>{count>99?"99+":count}</b>}</button></DialogTrigger>
    <DialogContent className="arc-workbench-theme rc-modal rq-modal" title={view} closeLabel="关闭需求中心" aria-describedby={undefined}>
      <div className="rq">
        <div className="rq-tools">
          {view!=="需求中心"&&<button className="rq-btn" disabled={busy} aria-label="返回需求中心" onClick={()=>{go("需求中心");warn("");}}><ArrowLeft size={17}/></button>}
          {view==="需求中心"&&feed&&(feed.manager||feed.dev)&&<button className="rq-btn" title="开发统计" aria-label="开发统计" onClick={()=>go("开发统计")}><ChartNoAxesColumn size={17}/></button>}
          <button className="rq-btn" aria-label="刷新需求" title="刷新需求" disabled={busy} onClick={()=>sync({manual:true})}><RefreshCw size={16}/></button>
          {view==="需求中心"&&feed&&<Button size="sm" onClick={()=>go("发布需求")}><Plus size={15}/>发布需求</Button>}
        </div>
        {error&&<div role="alert">{error}</div>}
        {!feed&&!error&&<div className="rq-empty">正在读取需求…</div>}
        {feed&&view==="需求中心"&&<ListView feed={feed} open={enter}/>}
        {feed&&view==="发布需求"&&<Create feed={feed} actor={actor} busy={busy} send={sync} open={enter}/>}
        {feed&&view==="开发统计"&&<Statistics feed={feed}/>}
        {feed&&view==="需求详情"&&(card?<Detail key={card.code} c={card} feed={feed} busy={busy}
          send={data=>sync({number:card.number,version:card.version,...data})} fetchFile={fetchFile}
          showRelease={rid=>{toggle(false);showRelease(rid);}}/>:<p>需求不可用</p>)}
      </div>
    </DialogContent>
  </Dialog>;
}
