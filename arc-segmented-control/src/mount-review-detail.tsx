import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Check,ChevronLeft,ChevronRight,Flag,History,RotateCcw,Save,Undo2} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {Textarea} from "./arc/textarea/textarea";
import {materialRequest,PriceRequestError} from "./price-library-api";
import {errorText} from "./standard-config";
import {type Changes} from "./review-pose";
import {type Subject,type Data,type Dims,type RecordEntry,type Result,example,facts,identity,labels,states,parentAssembly} from "./mount-review";
import {Adjust,changeText,Sizes,TrialStage,useTrialData} from "./mount-trial";

export function Status({row}:{row:Subject}){
  return <span className="mr-state" data-state={row.state}>{states[row.state]}</span>;
}
type Props={subject:Subject;data:Data;siblings:Subject[];before?:string;after?:string;advance:boolean;projectSize?:Dims;
  visit:(key?:string)=>void;guard:(fn?:()=>void)=>void;save:(record:RecordEntry,next:boolean)=>void;
  busy:boolean;wait:(v:boolean)=>void;refresh:()=>void;onDirty:(dirty:boolean)=>void};
const summary=(moves:Changes)=>Object.entries(moves).map(([i,m])=>Number(i)+1+" 号 · "+changeText(m)).join(" / ");
const displaySize=(d:Dims)=>[d.width,d.height,d.depth].join(" × ")+" mm";
const localTime=new Intl.DateTimeFormat("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const stamp=(value:string)=>localTime.format(new Date(value));
const tabs=[{value:"rule",label:"装配规则"},{value:"adjust",label:"方向与位置"},{value:"history",label:"记录"}];

export function RuleDetail({subject:s,data,siblings,before,after,advance,projectSize,visit,guard,save,busy,wait,refresh,onDirty}:Props){
  const [dims,size]=useState(projectSize??s.current?.dims??example(s));
  const inProject=projectSize&&displaySize(projectSize)===displaySize(dims);
  const [sizing,expand]=useState(false);
  const [mode,tab]=useState("rule");
  const [instance,pick]=useState(0);
  const [all,sync]=useState(false);
  const [history,undo]=useState<Changes[]>([]);
  const [moves,setMoves]=useState<Changes>(s.current?.moves??{});
  const [original,compare]=useState(false);
  const [note,write]=useState(s.current?.note??"");
  const [report,flag]=useState<"issue"|"missing">();
  const [problem,fail]=useState(""),[stale,outdated]=useState(false);
  const [saving,mark]=useState<Result>();
  const trialData=useTrialData(s,data.items,dims);
  const {trial,ready}=trialData;
  const parts=trial?.pieces??[],selected=parts[instance]??parts[0];
  const source=facts(s,selected,trial?.sheet);
  const parent=parentAssembly(s,data);
  const changed=JSON.stringify(s.current?.moves??{})!==JSON.stringify(moves);
  const dirty=changed||note!==(s.current?.note??"");
  const modified=Object.keys(moves).length>0;
  const orphan=ready&&Object.keys(moves).some(k=>Number(k)>=parts.length);
  const canConfirm=ready&&!orphan&&!original&&!stale;
  const editor=useRef<HTMLDivElement>(null),savingRef=useRef(false);
  const top=useRef<HTMLButtonElement>(null);
  useEffect(()=>{top.current?.focus({preventScroll:true});},[]);
  useEffect(()=>onDirty(dirty),[dirty,onDirty]);
  useEffect(()=>{editor.current?.scrollTo(0,0);if(report)editor.current?.querySelector("textarea")?.focus();},[mode,!!report]);
  function edit(next:Changes,first=true){
    if(first)undo(a=>[...a.slice(-39),moves]);
    setMoves(next);compare(false);fail("");
  }
  function back(){if(history.length){setMoves(history.at(-1)!);undo(history.slice(0,-1));compare(false);}}
  function select(t:string){tab(t);flag(undefined);compare(false);}
  async function store(state:Result,next:boolean){
    if(savingRef.current||busy||stale||((state==="confirmed"||state==="draft")&&!canConfirm))return;
    if((state==="issue"||state==="missing")&&!note.trim()){fail("请简要记录问题，方便同事跟进。");return;}
    savingRef.current=true;wait(true);mark(state);fail("");
    try{
      const entry=await materialRequest<RecordEntry>("mount-reviews",{...identity(s),state,note,dims,moves});
      save(entry,next);flag(undefined);undo([]);write(entry.note);onDirty(false);
    }catch(e){fail(errorText(e));outdated(e instanceof PriceRequestError&&e.status===409);}
    finally{wait(false);mark(undefined);savingRef.current=false;}
  }
  const sameModel=siblings.filter(a=>a.scope!=="reference");
  const current=s.current,prior=s.entry.history[0];
  const canIssue=!modified||canConfirm;
  return <section className="mr-detail" aria-label="逐件核对" onKeyDown={e=>{
    if(e.nativeEvent.isComposing||e.defaultPrevented||busy||e.repeat)return;
    if(!report&&canConfirm&&e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();void store("confirmed",true);}
    if(e.altKey&&e.key==="ArrowRight"&&after){e.preventDefault();visit(after);}
    if(e.altKey&&e.key==="ArrowLeft"&&before){e.preventDefault();visit(before);}
  }}>
    <div className="mr-detailbar">
      <Button ref={top} variant="ghost" size="sm" disabled={busy} onClick={()=>visit()}><ArrowLeft/>清单</Button>
      {sameModel.length>0&&<Segments label="试装柜型" options={sameModel.map(q=>({value:q.key,
        label:(q.scope==="AE-202"?"202 双门":q.scope.endsWith("left")?"101 左开":"101 右开"),
        accessory:q.state==="confirmed"?<Check size={13}/>:undefined}))}
        value={s.key} onValueChange={v=>{if(v!==s.key&&!busy)visit(v);}}/>}
      {s.ready&&<Button size="sm" variant="secondary" aria-expanded={sizing} disabled={busy}
        onClick={()=>expand(!sizing)}>{inProject?"本柜 · ":""}{displaySize(dims)} <ChevronRight className={sizing?"mr-down":""}/></Button>}
      <span className="mr-spacer"/>
      <Button variant="ghost" size="sm" aria-label="上一件" title="上一件 Alt + ←" disabled={!before||busy} onClick={()=>visit(before)}><ChevronLeft/>上一件</Button>
      <Button variant="ghost" size="sm" aria-label="下一件" title="跳过本件 Alt + →" disabled={!after||busy} onClick={()=>visit(after)}>下一件<ChevronRight/></Button>
    </div>
    {sizing&&<Sizes s={s} dims={dims} projectSize={projectSize} change={n=>{if(!busy){size(n);pick(0);}}}/>}
    <div className="mr-split" inert={busy}>
      <TrialStage s={s} trialData={trialData} moves={moves} original={original} instance={instance} pick={pick}
        adjust={mode==="adjust"&&!report} all={all} apply={edit}/>
      <div className="mr-right">
        <div className="mr-id"><div><strong>{s.item.name}</strong><Status row={s}/></div>
          <span>{[s.item.code,s.item.specification&&(/×/.test(s.item.specification)?"原规格 ":"")+s.item.specification,
            s.item.version?"模型 V"+s.item.version:""].filter(Boolean).join(" · ")}</span>
        </div>
        {parts.length>1&&!report&&<div className="mr-pieces" role="group" aria-label="选择安装实例">
          <span>安装位置</span>{parts.map((p,i)=><button key={p.id} aria-pressed={i===instance} type="button"
            title={p.hardware==="hinge"||p.hardware==="tube"?(p.hand==="left"?"左":"右")+"侧 · 距底 "+p.y+" mm":undefined}
            onClick={()=>{pick(i);compare(false);}}>{p.hardware==="seal"?(p.index?"下":"上"):i+1}</button>)}
        </div>}
        {!report&&<Segments label="核对内容" fullWidth value={mode} options={tabs.map(t=>({...t,disabled:t.value==="adjust"&&!s.ready}))}
          onValueChange={select}/>}
        <div className="mr-editor" ref={editor}>
          {report?<div className="mr-report">
            <h4>记录问题</h4>
            <Segments label="处理方式" options={[{value:"issue",label:"需修改"},{value:"missing",label:"待补资料"}]} fullWidth
              value={report} onValueChange={value=>flag(value==="issue"?"issue":"missing")}/>
            <Textarea label="核对备注" value={note} onChange={e=>write(e.target.value)} rows={5} maxLength={600}
              placeholder="例如，门侧应为高端，需核对固定板孔距"/>
            <div className="mr-tags">{["方向有误","位置有误","缺少图纸","配套件待核"].map(text=>
              <button type="button" key={text} onClick={()=>write(v=>v.includes(text)?v:[v,text].filter(Boolean).join("，").slice(0,600))}>{text}</button>)}</div>
            {modified&&<p>保留当前校正，暂不确认。</p>}
          </div>:mode==="history"?<>
            {!s.entry.history.length&&<div className="mr-message"><History/>还没有核对记录</div>}
            {s.entry.history.map(log=><article className="mr-log" key={log.revision}>
              <strong>R{log.revision} · {states[log.state]}</strong>
              <span>{({admin:"管理员",engineering:"技术岗"} as Record<string,string>)[log.actor]??log.actor} · {stamp(log.created)}</span>
              <small>{labels[s.scope]} · {displaySize(log.dims)} · {log.version?"模型 V"+log.version:"无模型"} · {log.rule?"规则 V"+log.rule:s.type}</small>
              <p>{summary(log.moves)||"沿用原位"}</p>{log.note&&<p>{log.note}</p>}
              {!log.matches?<small>来源已变更，仅供对照</small>:s.ready&&log!==current&&
                <Button variant="secondary" size="sm" onClick={()=>{size(log.dims);pick(0);edit(log.moves);select("adjust");}}>载入试装</Button>}
            </article>)}
            {!!current&&current.state!=="pending"&&!dirty&&<Button variant="secondary" size="sm" disabled={busy} onClick={()=>store("pending",false)}>
              <RotateCcw/>退回待核对</Button>}
          </>:mode==="adjust"?<>
            {selected&&<Adjust key={trialData.token} parts={parts} instance={instance} moves={moves} apply={edit} together={all} sync={sync}/>}
            {!selected&&<p>请先在适用尺寸下完成试装。</p>}
          </>:<>
            {s.reason&&<p className="mr-callout">{s.reason}</p>}
            {s.item.selectable===false&&<p>随总成或配套机构核对，不单独选配。</p>}
            {parent&&<Button size="sm" variant="secondary" className="mr-correct" onClick={()=>visit(parent.key)}>核对{parent.name}<ArrowRight/></Button>}
            {s.scope==="reference"&&<p>候选资料未正式绑定 AE，不参与核对进度。</p>}
            {prior&&!prior.matches&&<p className="mr-callout">模型或规则已变化，旧版记录仍可查看。</p>}
            {note&&<p className="mr-callout">{note}</p>}
            <dl className="mr-facts"><div><dt>规则来源</dt><dd>{s.type}{s.entry.rule?" V"+s.entry.rule:""}</dd></div>
            {source.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
            {s.ready&&<Button size="sm" variant="secondary" className="mr-correct" onClick={()=>select("adjust")}>校正方向与位置 <ArrowRight/></Button>}
            {!!s.usage.length&&<details><summary>数量与选用条件</summary>{s.usage.map((line,i)=><p key={i}>{line}</p>)}</details>}
            {!!trial?.sheet.rows.length&&<details><summary>同柜配套物料</summary>
              {trial.sheet.rows.filter(q=>q.id!==s.item.id&&!q.depth).map(q=><p key={q.id}>{q.name} × {q.perUnit}</p>)}
            </details>}
            {current&&<small>上次核对 {stamp(current.created)} · {displaySize(current.dims)}</small>}
          </>}
          {modified&&mode!=="history"&&!report&&<div className="mr-changed"><strong>校正后</strong><p>{summary(moves)}</p></div>}
          {orphan&&<p role="alert">本规格的实例数量已减少，请恢复原规格或清空校正。<Button size="sm" variant="ghost" onClick={()=>edit({})}>清空校正</Button></p>}
          {trial?.problem&&<p className="mr-callout">原装配提示 · {trial.problem}</p>}
          {trial?.sheet.warnings.length? <details><summary>整柜提示 · {trial.sheet.warnings.length}</summary>
            {trial.sheet.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>:null}
        </div>
        {!report&&mode!=="history"&&(modified||history.length>0)&&<div className="mr-edit-tools">
          <Button size="sm" variant="ghost" disabled={!history.length} onClick={back}><Undo2/>撤销</Button>
          <Button size="sm" variant="secondary" disabled={!modified} aria-pressed={original} onClick={()=>compare(!original)}>{original?"查看校正":"对比原位"}</Button>
        </div>}
      </div>
    </div>
    {problem&&<div className="mr-failure" role="alert">{problem}{stale&&<Button size="sm" variant="secondary" onClick={()=>guard(refresh)}>刷新规则</Button>}</div>}
    <footer className="mr-foot">
      <span className="mr-footnote">{original?"当前为原位对照":dirty?"校正尚未保存":s.ready?"核对仅保存至规则库，不开孔、不改工程":"仅供核对资料"}</span>
      <span className="mr-spacer"/>
      {report?<><Button variant="ghost" disabled={busy} onClick={()=>{flag(undefined);fail("");write(current?.note??"");}}>取消</Button>
        <Button loading={saving===report} disabled={!canIssue||busy||stale} onClick={()=>store(report,true)}>{advance?"记录并下一件":"记录并返回"}<ArrowRight/></Button></>:
      <><Button variant="ghost" disabled={busy} onClick={()=>{flag(s.state==="missing"?"missing":"issue");compare(false);}}><Flag/>标记问题</Button>
        {s.ready&&<>{(dirty||mode==="adjust")&&<Button variant="secondary" loading={saving==="draft"} disabled={busy||!canConfirm||!dirty}
          onClick={()=>store("draft",false)}><Save/>保存校正</Button>}
          <Button loading={saving==="confirmed"} disabled={!canConfirm||busy} title="Ctrl + Enter"
            onClick={()=>store("confirmed",true)}><Check/>{advance?"确认并下一件":"确认并返回"}</Button></>}
        {!s.ready&&<Button disabled={busy} onClick={()=>visit(after)}>{after?"跳过并下一件":"返回清单"}<ArrowRight/></Button>}</>}
    </footer>
  </section>;
}
