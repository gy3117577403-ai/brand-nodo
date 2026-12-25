import {useState} from "react";
import Button from "./arc/button/button";
import {Check, ArrowUpRight} from "lucide-react";
import type {Feed,Card} from "./request-flow";
import {final} from "./request-flow";
import {Uploader,type Upload} from "./request-files";

const blank={title:"",text:"",criteria:"",module:"系统",department:"",due:"",priority:"普通",devs:[] as string[],public:false};
export type Send=(data:Record<string,unknown>)=>Promise<boolean>;
function words(text:string){
  const cleaned=text.toLowerCase().replace(/[\s，。、,.-]/g,"");
  return new Set(Array.from(cleaned.slice(1),(_,i)=>cleaned.slice(i,i+2)));
}
function similarity(title:string,c:Card){
  const a=words(title),b=words(c.title);
  return 2*[...a].filter(w=>b.has(w)).length/(a.size+b.size||1);
}
function draft(key:string){
  try{return {...blank,...JSON.parse(sessionStorage.getItem(key)||"{}")} as typeof blank;}
  catch{return blank;}
}
export function Create({feed,actor,busy,send,open}:{feed:Feed;actor:string;busy:boolean;send:Send;open:(c:Card)=>void}){
  const key="nodo.requests.draft."+actor;
  const [form,set]=useState(()=>draft(key));
  const [files,attach]=useState<Upload[]>([]);
  const [hint,notify]=useState("");
  const update=(patch:Partial<typeof blank>)=>{
    const next={...form,...patch};set(next);
    try{sessionStorage.setItem(key,JSON.stringify(next));notify("文字草稿已存于本标签页");}
    catch{notify("浏览器不支持暂存草稿");}
  };
  const similar=feed.cards.map(c=>({c,score:similarity(form.title,c)})).filter(x=>x.score>=.35)
    .sort((a,b)=>b.score-a.score).slice(0,3);
  const {devs}=form;
  const view=new URLSearchParams(location.search).get("view");
  const page=location.pathname+(view&&/^[\w-]{1,60}$/.test(view)?"?view="+view:"");
  return <form className="rq-scroll rq-form" onSubmit={async e=>{
    e.preventDefault();
    if(await send({...form,files,page,action:"发布需求"}))sessionStorage.removeItem(key);
  }}>
    <label>需求标题<input required autoFocus maxLength={90} placeholder="一句话说明想改什么" value={form.title} onChange={e=>update({title:e.target.value})}/></label>
    {!!similar.length&&<div className="rq-row"><small>相似需求</small>{similar.map(({c})=><button type="button" key={c.code}
      className="rq-btn" onClick={()=>open(c)}>{c.title}<ArrowUpRight size={14}/></button>)}</div>}
    <div className="rq-fields">
      <label>所属模块<select value={form.module} onChange={e=>update({module:e.target.value})}>
        {["系统","销售端","工程端","核算","其他"].map(t=><option key={t}>{t}</option>)}</select></label>
      <label>提出部门<input maxLength={50} value={form.department} placeholder="默认办理组" onChange={e=>update({department:e.target.value})}/></label>
      <label>优先级<select value={form.priority} onChange={e=>update({priority:e.target.value})}>
        {["普通","重要","紧急"].map(t=><option key={t}>{t}</option>)}</select></label>
      <label>期望日期<input type="date" min={feed.today} value={form.due} onChange={e=>update({due:e.target.value})}/></label>
    </div>
    <div className="rq-row"><strong>指定开发</strong>{Object.entries(feed.people).map(([k,name])=>
      <button key={k} type="button" className="rq-btn" data-color={k} aria-pressed={devs.includes(k)}
        onClick={()=>update({devs:devs.includes(k)?devs.filter(d=>d!==k):[...devs,k]})}>
        {devs.includes(k)&&<Check size={15}/>}{name}{devs[0]===k?" · 主责":""}
        <small>{feed.cards.filter(c=>!final(c)&&c.branches[k]).length} 项</small></button>)}
      <small>{Object.keys(feed.people).length?"可双选，首选主责":"尚未绑定开发人员"}</small>
    </div>
    <label>需求说明<textarea required rows={3} maxLength={4000} placeholder="现在遇到什么问题，希望怎么改？" value={form.text} onChange={e=>update({text:e.target.value})}/></label>
    <label>验收标准<textarea rows={2} maxLength={1500} placeholder="改完后，怎样算通过？" value={form.criteria} onChange={e=>update({criteria:e.target.value})}/></label>
    <Uploader files={files} set={attach}/>
    <div className="rq-row"><label className="rq-check"><input type="checkbox" checked={form.public} onChange={e=>update({public:e.target.checked})}/>全员可见（含附件）</label>
      <small>{form.public?"可关注和讨论":"仅提出人、指定开发和管理员可见"}</small></div>
    <div className="rq-row rq-end"><small>{hint}</small><Button type="submit" loading={busy} disabled={busy||!devs.length}>发布需求</Button></div>
  </form>;
}
