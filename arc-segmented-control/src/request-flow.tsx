import {useState} from "react";
import {Check, CircleDot, CircleDashed, CornerDownLeft, GitBranch, RotateCcw} from "lucide-react";
import type {Asset} from "./request-files";

export type Log={action:string;who:string;name:string;time:string;round:number;text:string;files:Asset[];label?:string;release?:string;targets?:string[]};
type Branch={state:string;tasks:{title:string;done:boolean}[]};
export type Card={
  number:number;code:string;version:number;updated:string;owner:string;mine:boolean;title:string;module:string;page:string;team:string;
  due:string;priority:string;public:boolean;criteria:string;state:string;round:number;lead:string;branches:Record<string,Branch>;
  events:Log[];actions:string[];ready?:string;unread:boolean;mentioned:boolean;following:boolean;
};
export type Feed={cards:Card[];dev:string;name:string;manager:boolean;people:Record<string,string>;today:string;selected?:number;
  releases:{time:string;version:string;title:string;id:string}[]};
export const final=(c:Card)=>["已完成","已撤销"].includes(c.state);
export const overdue=(c:Card,today:string)=>!final(c)&&!!c.due&&c.due<today;
export const pending=(c:Card,dev:string)=>c.actions.some(a=>!["撤销","讨论","转交","移交主责"].includes(a))||
  c.state==="处理中"&&c.branches[dev]?.state==="测试中";
export const status=(c:Card)=>c.state==="处理中"?[...new Set(Object.values(c.branches).map(b=>b.state).filter(s=>s!=="已就绪"))].join(" / "):c.state;
export const stamp=(iso:string)=>iso.slice(5,16).replace("T"," ");

export function Flow({card:c,feed,focus,choose}:{card:Card;feed:Feed;focus:string;choose:(key:string)=>void}){
  const split=Object.keys(c.branches).length>1, live=c.state==="处理中";
  const stopped=c.state==="已撤销",done=c.state==="已完成";
  function node(key:string,label:string,desc:string,on:boolean,complete:boolean){
    const Icon=complete?Check:on?CircleDot:CircleDashed;
    return <button className="rq-node" key={key} data-color={key} data-active={on} data-complete={complete}
      aria-pressed={focus===key} onClick={()=>choose(focus===key?"":key)}>
      <span><Icon size={16}/>{label}</span><small>{desc}</small>
    </button>;
  }
  return <div className="rq-flow-wrap">
    <div className="rq-flow" data-split={split} key={c.round+status(c)}>
      {node("origin","提出需求",c.owner,false,true)}
      <svg className="rq-link" viewBox="0 0 60 140" preserveAspectRatio="none" aria-hidden>
        <path d={split?"M0 70H14Q29 70 29 55V49Q29 33 44 33H60 M14 70Q29 70 29 85V91Q29 107 44 107H60":"M0 70H60"}/>
      </svg>
      <div className="rq-branches">{Object.keys(c.branches).map(k=>{
        const b=c.branches[k];
        return node(k,feed.people[k],(split&&k===c.lead?"主责 · ":"")+b.state,live&&b.state!=="已就绪",b.state==="已就绪");
      })}</div>
      <svg className="rq-link" data-live={live} viewBox="0 0 60 140" preserveAspectRatio="none" aria-hidden>
        <path d={split?"M0 33H14Q29 33 29 49V55Q29 70 44 70H60 M0 107H14Q29 107 29 91V85Q29 70 44 70":"M0 70H60"}/>
      </svg>
      {node("release","发布",["待验收","已完成"].includes(c.state)?"已发布":c.state==="待发布"?"待同步":"等待测试",c.state==="待发布",done||c.state==="待验收")}
      <svg className="rq-link" data-live={c.state==="待发布"} viewBox="0 0 60 140" preserveAspectRatio="none" aria-hidden><path d="M0 70H60"/></svg>
      {node("review",stopped?"已撤销":done?"已完成":"验收",c.owner,c.state==="待验收",done)}
    </div>
    <div className="rq-loop" data-returned={c.round>1}>
      <span><GitBranch size={14}/>第 {c.round} 轮</span>
      {c.round>1&&<button className="rq-btn" aria-pressed={focus==="return"} onClick={()=>choose(focus==="return"?"":"return")}>
        <RotateCcw size={14}/>返修 {c.round-1} 次<CornerDownLeft size={14}/></button>}
    </div>
  </div>;
}

function hours(intervals:number[]){
  if(!intervals.length)return "—";
  const minutes=intervals.reduce((a,b)=>a+b,0)/60000/intervals.length;
  return minutes<1?"<1 分钟":minutes<60?Math.round(minutes)+" 分钟":(minutes/60).toFixed(1)+" 小时";
}
function stats(rows:Card[],k:string){
  const response:number[]=[],coding:number[]=[],wait:number[]=[];
  let revisions=0;
  for(const c of rows){
    let assigned=Date.parse(c.events[0].time),started=0,release=0;
    for(const e of c.events){
      const t=Date.parse(e.time);
      if(e.action==="已发布")release=t;
      if(release&&["继续修改","确认完成"].includes(e.action)){wait.push(t-release);release=0;}
      if(e.action==="继续修改"&&e.targets?.includes(k)){assigned=t;revisions++;}
      if(e.action==="转交")assigned=t;
      if(e.who!==k)continue;
      if(e.action==="接单"&&assigned){response.push(t-assigned);assigned=0;}
      if(["接单","恢复","测试退回"].includes(e.action))started=t;
      if(started&&["要求补充","暂停","提交测试"].includes(e.action)){coding.push(t-started);started=0;}
    }
  }
  const done=rows.filter(c=>c.state==="已完成");
  return {"进行中":rows.filter(c=>!final(c)).length,"已完成":done.length,"返修次数":revisions,
    "一次通过":done.length?Math.round(done.filter(c=>!c.events.some(e=>e.targets?.includes(k))).length*100/done.length)+"%":"—",
    "接单均时":hours(response),"开发段均时":hours(coding),"验收均时":hours(wait)};
}
export function Statistics({feed}:{feed:Feed}){
  const [period,pick]=useState("全部");
  const d=new Date(feed.today+"T00:00:00Z");d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  const start=period==="本周"?d.toISOString().slice(0,10):period==="本月"?feed.today.slice(0,7):"";
  const rows=feed.cards.filter(c=>c.events[0].time>=start&&c.state!=="已撤销");
  return <div className="rq-scroll">
    <div className="rq-row"><strong>按提出时间</strong>{["本周","本月","全部"].map(t=><button key={t} className="rq-btn"
      aria-pressed={period===t} onClick={()=>pick(t)}>{t}</button>)}</div>
    <div className="rq-metrics">{Object.entries(feed.people).map(([key,name])=>{
      const group=rows.filter(c=>c.branches[key]);
      return <section key={key}><div className="rq-row"><span data-color={key} className="rq-tag">{name}</span>
        <small>{group.length} 项 · 超期 {group.filter(c=>overdue(c,feed.today)).length}</small></div>
        {Object.entries(stats(group,key)).map(([label,value])=><div className="rq-metric" key={label}>{label}<strong>{value}</strong></div>)}</section>;
    })}</div>
    <div className="rq-metrics">{(["module","team"] as const).map(key=><section key={key}>
      <strong>{key==="module"?"模块":"部门 / 办理组"}</strong>
      {[...new Set(rows.map(c=>c[key]))].map(label=>{
        const n=rows.filter(c=>c[key]===label).length;
        return <div key={label} className="rq-metric">{label}<progress max={rows.length} value={n}/>{n}</div>;
      })}{!rows.length&&<p>暂无数据</p>}</section>)}</div>
    <small>仅统计可见需求，双人协作分别计入当前负责人。一次通过按已完成且本人未被退回计算，开发段不含暂停、测试和等待验收。</small>
  </div>;
}
