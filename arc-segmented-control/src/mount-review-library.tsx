import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ArrowRight,BookOpenCheck,Box,Boxes,Check,ChevronRight,Columns2,DoorOpen,Flag,
  FolderOpen,GripHorizontal,Layers,Maximize2,Minimize2,PanelLeft,PanelTop,RefreshCcw,SearchX,ShieldCheck,Wrench} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import Progress from "./arc/progress/progress";
import {SearchField} from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import {errorText} from "./standard-config";
import {loadLibrary,subjects,groups,labels,states,isMain,type RecordEntry,type Subject,type State,type Data,type Dims} from "./mount-review";
import {RuleDetail,Status} from "./mount-review-detail";
import {partTitle} from "./part-review-data";
import "./mount-review.css";
import "./roof-review.css";
import "./part-review.css";

const icons=[PanelTop,Wrench,GripHorizontal,DoorOpen,Columns2,Layers,Box,Boxes,FolderOpen];
type Filter={scope:string;kind:string;group:string;status:string;query:string};
const reset:Filter={scope:"",kind:"",group:"",status:"",query:""};
const options=[{value:"",label:"全部"},{value:"pending",label:"待核对"},{value:"confirmed",label:"已确认"},
  {value:"issue",label:"需修改"},{value:"missing",label:"待补资料"},{value:"undefined",label:"未定义"},{value:"reference",label:"仅参考"}];
const filterState=(state:State)=>state==="draft"?"pending":state==="disabled"?"undefined":state;
const priority:State[]=["issue","missing","draft","pending","undefined","disabled","reference","confirmed"];
function byItem(rows:Subject[]){
  const map=new Map<string,Subject[]>();
  for(const r of rows){
    const group=map.get(r.item.id)??[];group.push(r);map.set(r.item.id,group);
  }
  return [...map.values()];
}
function statusOf(list:Subject[]){
  return [...list].sort((a,b)=>priority.indexOf(a.state)-priority.indexOf(b.state))[0];
}
function canReview(s:Subject){return s.ready&&(s.state==="pending"||s.state==="draft");}
function queueFor(list:Subject[]){
  // Work through different articles at one door setting before moving to the other hand.
  return Object.keys(labels).flatMap(scope=>list.filter(q=>q.scope===scope));
}
const searchText=(s:Subject)=>[s.item.code,s.item.name,s.item.specification,s.item.modelCode,s.item.category,
  s.item.purpose,s.area,s.place,s.current?.note].join(" ").toLowerCase().replace(/\s/g,"");
const resume="nodo.mountReview.list.v1";
function readFilter():Filter{
  try{return {...reset,...JSON.parse(sessionStorage.getItem(resume)??"{}")};}catch{return reset;}
}

export type ReviewLaunch={id?:string;scope?:string;dims?:Dims};
type Props={open:boolean;close:()=>void;start?:ReviewLaunch};
export function MountReviewLibrary({open,close,start}:Props){
  const [data,set]=useState<Data>();
  const [error,fail]=useState("");
  const [reload,revive]=useState(0);
  const [filter,filterBy]=useState<Filter>(readFilter);
  const [wide,max]=useState(false),[small,fold]=useState(false);
  const [active,focus]=useState(""),[queue,order]=useState<string[]>([]);
  const [notice,say]=useState("");
  const [busy,wait]=useState(false),[dirty,change]=useState(false);
  const [discard,ask]=useState<{run:()=>void}>();
  const initial=useRef(start);
  const scroller=useRef<HTMLDivElement>(null),scroll=useRef(0);
  const last=useRef("");
  const again=useCallback(()=>{revive(n=>n+1);},[]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    set(undefined);fail("");say("");ask(undefined);change(false);focus("");
    loadLibrary(controller.signal).then(value=>{
      if(controller.signal.aborted)return;
      set(value);
      const list=subjects(value),target=initial.current;
      if(target?.id){
        const match=list.find(q=>q.item.id===target.id&&q.scope===target.scope)??list.find(q=>q.item.id===target.id);
        if(match){
          const relevant=queueFor(list.filter(q=>isMain(q)===isMain(match)));
          order(relevant.map(q=>q.key));focus(match.key);
        }else say("此物料尚未关联 AE，已打开全库。");
        filterBy({...reset,group:match&&!isMain(match)?"related":""});
        initial.current=undefined;
      }
    }).catch(e=>{if(!controller.signal.aborted)fail(errorText(e));});
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>{
    if(!notice)return;
    const t=setTimeout(()=>say(""),3400);return ()=>clearTimeout(t);
  },[notice]);
  const list=useMemo(()=>data?subjects(data):[],[data]);
  const entry=list.find(q=>q.key===active);
  const related=filter.group==="related";
  const main=list.filter(isMain),extra=list.filter(q=>!isMain(q));
  const query=filter.query.toLowerCase().replace(/\s/g,"");
  const scoped=main.filter(q=>(!filter.scope||q.scope===filter.scope)&&(!filter.kind||q.item.kind===filter.kind));
  const pool=(related?extra:scoped).filter(r=>(related||!filter.group||r.area===filter.group)&&(!query||searchText(r).includes(query)));
  const visible=pool.filter(q=>!filter.status||filterState(q.state)===filter.status);
  const rows=byItem(visible),toDo=queueFor(visible.filter(canReview));
  const progress=scoped.filter(q=>q.ready);
  const done=progress.filter(q=>q.state==="confirmed").length;
  const selected=queue.indexOf(active);
  // Manual navigation can revisit a reference or a previous verdict. Automatic advance
  // stays on actionable cases, without unexpectedly signing off another door setting.
  const following=queue.slice(selected+1).find(key=>{
    const candidate=list.find(q=>q.key===key);
    return candidate?.ready&&(canReview(candidate)||candidate.state===filter.status);
  });
  const preview=entry?list.filter(q=>q.item.id===entry.item.id):[];
  const go=(key="")=>{
    change(false);focus(key);ask(undefined);
    if(key)last.current=key;
  };
  const guard=(action=close)=>{
    if(busy)return;
    if(dirty)ask({run:action});else action();
  };
  const visit=(key?:string)=>guard(()=>{if(key&&!queue.includes(key))order(queueFor(list.filter(isMain)).map(q=>q.key));go(key);});
  const begin=(s:Subject,batch=false)=>{
    const cases=batch?toDo:queueFor(visible);
    scroll.current=scroller.current?.scrollTop??0;
    order(cases.map(q=>q.key));go(s.key);say("");
  };
  useEffect(()=>{
    if(active||!data||!scroller.current)return;
    scroller.current.scrollTop=scroll.current;
    const b=Array.from(scroller.current.querySelectorAll<HTMLButtonElement>("[data-selected]"))[0];
    if(last.current&&b)b.focus({preventScroll:true});
  },[active,!!data]);
  function update(value:Partial<Filter>){
    filterBy(old=>{const next={...old,...value};try{sessionStorage.setItem(resume,JSON.stringify(next));}catch{/* private mode */}return next;});
    if(scroller.current)scroller.current.scrollTop=0;
    last.current="";
  }
  function saved(log:RecordEntry,next:boolean){
    if(!data||!entry)return;
    const {item,entry:old,scope}=entry;
    const revised={...old,revision:log.revision,active:log.edition??old.active,history:[log,...old.history].filter((e,i)=>i<30||e.matches&&e.edition)};
    set({...data,index:{...data.index,[item.id]:{...data.index[item.id],[scope]:revised}}});
    change(false);
    if(next)go(following);
    say(partTitle(entry.item)+" · "+(log.edition?"V"+log.edition.number+" 已生效":states[log.state])+(next&&!following?"，本轮已结束":""));
  }
  const scopeName=(s:Subject)=>s.scope==="reference"?"未绑定":s.scope==="AE-202"?"AE-202":s.scope.endsWith("left")?"101 左开":"101 右开";
  const total=byItem(scoped).length;
  return <Dialog open={open} onOpenChange={v=>{if(!v){if(discard)ask(undefined);else guard();}}}>
    <DialogContent className="arc-workbench-theme fit-dialog mr-dialog" title={entry?partTitle(entry.item):"装配规则库"}
      data-wide={wide||undefined} closeLabel="关闭装配规则库" onPointerDownOutside={e=>e.preventDefault()}
      onEscapeKeyDown={e=>{if(discard||busy||entry){e.preventDefault();if(discard)ask(undefined);else if(entry)visit();}}}>
      <button className="mr-max" type="button" aria-label={wide?"还原窗口":"最大化"} onClick={()=>max(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      <div className="mr-body" inert={!!discard}>
        {!data?<div className="mr-message" role="status">{error?<>{error}<Button onClick={again}>重新读取</Button></>:<><span className="mr-spin"/>正在读取装配规则…</>}</div>:
        entry?<RuleDetail key={entry.key} subject={entry} data={data} siblings={preview}
          projectSize={entry.scope===start?.scope?start?.dims:undefined}
          before={queue[selected-1]} after={queue[selected+1]} advance={!!following} visit={visit} save={saved} guard={guard}
          busy={busy} wait={wait} onDirty={change} refresh={again}/>:<>
          <div className="mr-bar">
            <Button variant="ghost" size="sm" aria-label={small?"展开分类":"折叠分类"} onClick={()=>fold(!small)}><PanelLeft/></Button>
            <select aria-label="适用柜型" value={filter.scope} disabled={related} onChange={e=>update({scope:e.target.value})}>
              <option value="">AE 箱 · 全部</option><option value="AE-101:left">AE-101 · 左开</option>
              <option value="AE-101:right">AE-101 · 右开</option><option value="AE-202">AE-202 · 双门</option>
            </select>
            <Segments label="物料来源" value={filter.kind} onValueChange={kind=>update({kind,group:related?"":filter.group})}
              options={[{value:"",label:"全部来源"},{value:"accessory",label:"自制件"},{value:"auxiliary",label:"采购件"}]}/>
            <span className="mr-spacer"/>
            <div className="mr-search"><SearchField label="搜索装配规则" placeholder="搜索物料、编码或备注" clearLabel="清空搜索"
              value={filter.query} onValueChange={query=>update({query})}/></div>
            <Button variant="ghost" size="sm" aria-label="刷新规则" onClick={again}><RefreshCcw/></Button>
          </div>
          <div className="mr-grid" data-fold={small||undefined}>
            <nav className="mr-groups" aria-label="安装系统">
              <button type="button" aria-pressed={!filter.group} onClick={()=>update({group:"",status:""})}><Boxes/>全部物料<span>{total}</span></button>
              {groups.map((group,i)=>{
                const Icon=icons[i],count=byItem(scoped.filter(q=>q.area===group)).length;
                return count||filter.group===group?<button key={group} type="button" aria-pressed={filter.group===group}
                  onClick={()=>update({group,status:related?"":filter.status})}><Icon/>{group}<span>{count}</span></button>:null;
              })}
              {extra.length>0&&<button type="button" aria-pressed={related} className="mr-related" onClick={()=>update({...reset,group:"related"})}>
                <BookOpenCheck/>关联参考<span>{byItem(extra).length}</span></button>}
            </nav>
            <div className="mr-results">
              <div className="mr-states">
                <Segments variant="workbench" label="核对状态" value={filter.status} onValueChange={status=>update({status})}
                  options={options.map(o=>({...o,accessory:<span>{byItem(pool.filter(q=>!o.value||filterState(q.state)===o.value)).length}</span>}))}/>
              </div>
              <div className="mr-list" ref={scroller}>
                <div className="mr-head mr-line"><span>物料名称 / 编码</span><span>安装位置</span><span>规则来源</span><span>适用柜型</span><span>核对状态</span><span/></div>
                {rows.map(group=>{
                  const row=statusOf(group),p=row.item,cases=pool.filter(q=>q.item.id===p.id);
                  const count=cases.filter(r=>r.state==="confirmed").length;
                  const types=group.map(g=>g.place);
                  return <button type="button" key={p.id} className="mr-row mr-line" data-selected={cases.some(c=>c.key===last.current)||undefined}
                    onClick={()=>begin(row)}><span title={[p.name,p.code,p.specification].filter(Boolean).join(" · ")}><strong>{partTitle(p)}</strong>
                      <small>{[p.kind==="accessory"?"自制件":"采购件",p.specification?.includes("钢")?p.specification:""].filter(Boolean).join(" · ")}</small></span>
                    <span>{new Set(types).size>1?"按柜型定位":row.place}</span>
                    <span>{row.type}{cases.some(c=>c.entry.active)&&<small className="mr-live">{cases.filter(c=>c.entry.active).map(c=>scopeName(c)+" V"+c.entry.active!.number).join(" · ")}</small>}</span><span>{group.length===3?"AE-101 / 202":group.length===2?"AE-101":scopeName(row)}</span>
                    <span><Status row={row}/>{cases.length>1&&count>0&&count<cases.length&&<small>{count} / {cases.length} 已确认</small>}</span>
                    <ChevronRight/></button>;
                })}
                {!rows.length&&<div className="mr-message"><SearchX/>没有匹配的物料<Button variant="secondary" size="sm" onClick={()=>update(reset)}>清空筛选</Button></div>}
              </div>
            </div>
          </div>
          <footer className="mr-foot">
            {related?<span>未绑定 AE 的候选模型，不计入进度</span>:<>
              <div className="mr-progress"><ShieldCheck/><span>已确认 <b>{done}</b> / {progress.length} 项</span>
                <Progress value={done} max={Math.max(1,progress.length)} aria-labelledby="mr-progress-description"/></div>
              <small id="mr-progress-description">按柜型与门向分别核对</small></>}
            <span className="mr-spacer"/><span className="mr-count">{rows.length} 条物料</span>
            {!related&&<Button disabled={!toDo.length} onClick={()=>begin(toDo[0],true)}>
              {done?"继续核对":"开始连续核对"}<ArrowRight/></Button>}
          </footer>
        </>}
      </div>
      {discard&&<div className="mr-discard" role="alertdialog" aria-label="尚未保存"><div>
        <Flag/><strong>放弃尚未保存的校正或备注？</strong>
        <Button autoFocus variant="secondary" onClick={()=>ask(undefined)}>继续编辑</Button>
        <Button variant="danger" onClick={()=>{ask(undefined);change(false);discard.run();}}>放弃修改</Button>
      </div></div>}
      <div role="status" className="mr-toast">{notice&&<span><Check/>{notice}</span>}</div>
    </DialogContent>
  </Dialog>;
}
