import {useCallback,useEffect,useRef,useState} from "react";
import {Star, AtSign, Copy, MessageSquare} from "lucide-react";
import Button from "./arc/button/button";
import {Flow, status, stamp, overdue, type Feed, type Card} from "./request-flow";
import {Attachment,Uploader,Compare,type Asset,type Upload} from "./request-files";
import type {Send} from "./request-form";

export function Detail({c,feed,busy,send,fetchFile,showRelease}:{c:Card;feed:Feed;busy:boolean;send:Send;
  fetchFile:(n:number,id:string)=>Promise<Blob>;showRelease:(id:string)=>void}){
  const {people,dev}=feed;
  const [focus,choose]=useState(""),[round,filter]=useState(0);
  const [action,select]=useState(""),[text,write]=useState(""),[files,attach]=useState<Upload[]>([]);
  const [release,link]=useState(""),[targets,assign]=useState<string[]>([]);
  const [view,open]=useState<Asset>(),[edit,mark]=useState("");
  const [hint,notify]=useState("");
  const [version,base]=useState(c.version);
  const dirty=!!(text||files.length||action);
  useEffect(()=>{if(!dirty)base(c.version);},[c.version,dirty]);
  const stale=dirty&&version!==c.version;
  const cache=useRef(new Map<string,Promise<string>>());
  useEffect(()=>{
    const map=cache.current;
    return ()=>{map.forEach(p=>p.then(URL.revokeObjectURL,()=>{}));map.clear();};
  },[]);
  const get=useCallback((file:Asset)=>{
    const map=cache.current;
    if(!map.has(file.id))map.set(file.id,fetchFile(c.number,file.id).then(blob=>
      URL.createObjectURL(new Blob([blob],{type:file.mime}))).catch(e=>{map.delete(file.id);throw e;}));
    return map.get(file.id)!;
  },[fetchFile,c.number]);
  const options=c.actions.filter(a=>a!=="切换子任务");
  const active=options.includes(action)?action:(options.find(a=>!["讨论","撤销","转交","移交主责"].includes(a))||options[0]);
  const input=useRef<HTMLTextAreaElement>(null);
  const images=c.events.flatMap(e=>e.files.filter(f=>f.mime.startsWith("image/")).map(f=>({...f,name:"第 "+e.round+" 轮 · "+e.name+" · "+f.name})));
  const events=c.events.filter(e=>(!round||e.round===round)&&(!focus||
    (focus==="origin"?e.action==="发布需求"||e.action==="补充资料":
     focus==="release"?!!e.release||e.action==="关联发布":
     focus==="review"?["确认完成","继续修改","撤销"].includes(e.action):
     focus==="return"?e.action==="继续修改":e.who===focus||e.targets?.includes(focus)))).reverse();
  async function submit(){
    if(await send({action:active,text,files,release,targets,version})){
      write("");attach([]);select("");link("");assign([]);choose("");filter(0);notify("");
    }
  }
  const scroller=useRef<HTMLDivElement>(null);
  const last=useRef(c.round);
  useEffect(()=>{
    if(last.current!==c.round){
      last.current=c.round;
      scroller.current?.scrollTo({top:0});
      choose("");filter(0);
    }
  },[c.round]);
  const ref=c.code+":"+c.round;
  return <div className="rq-scroll" ref={scroller}>
    <div className="rq-row"><small>{c.code} · {c.module} · {c.priority}</small>
      <small className={overdue(c,feed.today)?"rq-late":""}>{c.due&&(overdue(c,feed.today)?"已超期 ":"期望 ")+c.due}</small>
      <button className="rq-btn rq-right" aria-pressed={c.following} disabled={busy} onClick={()=>send({action:"关注",follow:!c.following})}>
        <Star size={14}/>{c.following?"已关注":"关注"}</button>
    </div>
    <div className="rq-row"><h2>{c.title}</h2><span className="rq-tag">{status(c)}</span></div>
    <Flow card={c} feed={feed} focus={focus} choose={k=>{choose(k);filter(0);}}/>
    <div className="rq-columns">
      <section>
        <div className="rq-row"><strong>{focus?({origin:"需求说明",release:"发布记录",review:"验收记录",return:"修改意见"} as Record<string,string>)[focus]||people[focus]:"动态"}</strong>
          {focus&&<button className="rq-btn" onClick={()=>choose("")}>全部动态</button>}
          <select className="rq-right" aria-label="筛选轮次" value={round} onChange={e=>filter(Number(e.target.value))}>
            <option value={0}>所有轮次</option>{Array.from({length:c.round},(_,i)=><option key={i} value={i+1}>第 {i+1} 轮</option>)}</select></div>
        {!events.length&&<p>此节点暂无记录</p>}
        {events.map(e=><article className="rq-log" key={c.events.indexOf(e)}>
          <div className="rq-row"><b>{e.name}</b><small>{e.action} · 第 {e.round} 轮</small>
            <time className="rq-right" title={e.time}>{stamp(e.time)}</time></div>
          {e.targets&&<small>返修给 {e.targets.map(k=>people[k]).join("、")}</small>}
          {e.release&&<button className="rq-btn" onClick={()=>showRelease(e.release!)}>{e.label}</button>}
          {e.text&&<p>{e.text}</p>}
          {e.action==="发布需求"&&<small>{c.team} · <span title={c.page}>{c.public?"全员可见":"受限可见"}</span></small>}
          <div className="rq-row">{e.files.map(f=><Attachment key={f.id} file={f} get={get} open={open}/>)}</div>
        </article>)}
      </section>
      <section className="rq-act">
        {c.criteria&&<><strong>验收标准</strong><p>{c.criteria}</p></>}
        {Object.entries(c.branches).map(([key,b])=>!!b.tasks.length&&<div key={key}>
          <strong>{people[key]} · {b.tasks.filter(t=>t.done).length}/{b.tasks.length}</strong>
          {b.tasks.map((t,index)=><label className="rq-check" key={index}><input type="checkbox" checked={t.done}
            disabled={busy||key!==dev||!c.actions.includes("切换子任务")} onChange={()=>send({action:"切换子任务",index})}/>{t.title}</label>)}
        </div>)}
        {c.state==="待发布"&&<div className="rq-row"><small>发布引用</small><button className="rq-btn" onClick={async()=>{
          try{await navigator.clipboard.writeText(ref);notify("已复制");}catch{notify("请手动复制 "+ref);}
        }}><Copy size={14}/>{ref}</button>{hint}</div>}
        {!!active&&<>
          <div className="rq-row">{options.map(a=><button className="rq-btn" aria-pressed={active===a} key={a}
            onClick={()=>{select(a);input.current?.focus({preventScroll:true});}}>{a==="讨论"&&<MessageSquare size={14}/>}{a}</button>)}</div>
          {active==="继续修改"&&<div className="rq-row">退回给{Object.keys(c.branches).map(k=>
            <label className="rq-check" key={k}><input type="checkbox" checked={targets.includes(k)}
              onChange={e=>assign(e.target.checked?[...targets,k]:targets.filter(v=>v!==k))}/>{people[k]}</label>)}</div>}
          {active==="关联发布"&&<select aria-label="发布版本" value={release} onChange={e=>link(e.target.value)}>
            <option value="">选择就绪后发布的版本</option>{feed.releases.filter(r=>r.time>=c.ready!).map(r=>
              <option value={r.id} key={r.id}>{r.version} · {r.title}</option>)}</select>}
          {active==="讨论"&&<div className="rq-row">{[...new Set([c.owner,...Object.keys(c.branches).map(k=>people[k])])].filter(n=>n!==feed.name).map(n=>
            <button key={n} className="rq-btn" onClick={()=>{write(text+"@"+n+" ");input.current?.focus();}}><AtSign size={13}/>{n}</button>)}</div>}
          <textarea rows={2} aria-label="处理说明" ref={input} maxLength={4000} value={text} onChange={e=>write(e.target.value)}
            placeholder={active==="继续修改"?"还有哪些地方要改？":active==="添加子任务"?"子任务名称":active+"说明"}/>
          <Uploader files={files} set={attach} editUrl={edit} clear={()=>mark("")} compact/>
          {stale&&<button className="rq-btn" onClick={()=>{base(c.version);select(active);}}>有新动态，核对后使用最新版本</button>}
          <div className="rq-end rq-row rq-submit"><Button loading={busy} variant={active==="撤销"?"danger":"primary"}
            disabled={stale||busy} onClick={submit}>{active==="讨论"?"发送讨论":active==="撤销"?"确认撤销":active}</Button></div>
        </>}
      </section>
    </div>
    {view&&<Compare get={get} images={images} initial={view} close={()=>open(undefined)} mark={active?url=>{select("讨论");mark(url);}:undefined}/>}
  </div>;
}
