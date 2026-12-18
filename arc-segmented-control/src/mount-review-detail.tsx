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
import {RoofPanel,roofSample} from "./roof-review";

export function Status({row}:{row:Subject}){
  return <span className="mr-state" data-state={row.state}>{states[row.state]}</span>;
}
type Props={subject:Subject;data:Data;siblings:Subject[];before?:string;after?:string;advance:boolean;projectSize?:Dims;
  visit:(key?:string)=>void;guard:(fn?:()=>void)=>void;save:(record:RecordEntry,next:boolean)=>void;
  busy:boolean;wait:(v:boolean)=>void;refresh:()=>void;onDirty:(dirty:boolean)=>void};
const summary=(moves:Changes)=>Object.entries(moves).map(([i,m])=>Number(i)+1+" 号 · "+changeText(m)).join(" / ");
const displaySize=(d:Dims)=>[d.width,d.height,d.depth].join(" × ")+" mm";
function Effects({sheet,code}:{sheet:import("./bom-data").Sheet;code:string}){
  const rows=sheet.rows.filter(r=>!r.depth);
  const lock=sheet.lockPlan?.find(g=>g.id.split("/")[0]===rows.find(r=>r.code===code)?.id);
  const hinge=sheet.hingePlan;
  const roof=sheet.fixingPlan?.outfit?.parts.find(p=>p.face==="top");
  const seats=sheet.fixingPlan?.stations??[];
  const boxes=sheet.structurePlan?.fastening?.boxes??[];
  return <div className="mr-effects">
    <b>整柜试算</b>
    {lock&&<p>锁中心 · 距锁边 {lock.edge} mm，距门底 {lock.y} mm</p>}
    {roof&&<p>顶板 · {roof.points.length} 个固定点</p>}
    {seats.length>0&&<p>{seats.length} 处安装中心 · 配套件同轴定位</p>}
    {boxes.map(b=><p key={b.option.id+b.option.index}>资料盒 · {b.points.length} 个固定点</p>)}
    {hinge&&code.startsWith("302090")&&<p>铰链轴高 · {hinge.levels.join(" / ")} mm</p>}
    {rows.map(r=><div key={r.id}><span>{r.name}</span><span>{r.rod?.length?r.rod.length+" mm":"× "+r.perUnit}</span></div>)}
  </div>;
}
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
  const [preview,show]=useState(false);
  const [restore,revert]=useState<number>();
  const live=s.entry.active,version=live?.number??1;
  const releasing=JSON.stringify(live?.moves??{})!==JSON.stringify(moves);
  const linked=preview||(!original&&mode==="rule"&&!report&&!releasing&&!!live);
  const trialData=useTrialData(s,data.items,dims,linked?moves:undefined);
  const {trial,ready}=trialData;
  const roof=roofSample(s.item)&&s.ready;
  const roofPanel=roof&&(preview||(!report&&mode!=="history"));
  const parts=trial?.pieces??[],selected=parts[instance]??parts[0];
  const source=facts(s,selected,trial?.sheet);
  const parent=parentAssembly(s,data);
  const changed=JSON.stringify(s.current?.moves??{})!==JSON.stringify(moves);
  const dirty=changed||note!==(s.current?.note??"")||!!restore;
  const modified=Object.keys(moves).length>0;
  const orphan=ready&&Object.keys(moves).some(k=>Number(k)>=parts.length);
  const canConfirm=ready&&!orphan&&!original&&!stale;
  const conflicting=roof&&linked&&!!trial?.sheet.reviewPlate?.conflicts.length;
  const editor=useRef<HTMLDivElement>(null),savingRef=useRef(false);
  const top=useRef<HTMLButtonElement>(null);
  useEffect(()=>{top.current?.focus({preventScroll:true});},[]);
  useEffect(()=>onDirty(dirty),[dirty,onDirty]);
  useEffect(()=>{editor.current?.scrollTo(0,0);if(report)editor.current?.querySelector("textarea")?.focus();},[mode,!!report,preview]);
  function edit(next:Changes,first=true){
    revert(undefined);
    if(first)undo(a=>[...a.slice(-39),moves]);
    setMoves(next);compare(false);fail("");
  }
  function back(){if(history.length){setMoves(history.at(-1)!);undo(history.slice(0,-1));compare(false);revert(undefined);}}
  function select(t:string){tab(t);flag(undefined);compare(false);show(false);fail("");}
  function rollback(number:number,next:Changes,measure:Dims){
    size(measure);pick(0);edit(next);revert(number);select("history");show(true);
  }
  async function store(state:Result,next:boolean){
    if(savingRef.current||busy||stale||((state==="confirmed"||state==="draft")&&!canConfirm))return;
    if(state==="confirmed"&&conflicting){fail("请先调整标红孔位与折边的距离。");return;}
    if(state==="confirmed"&&releasing&&!preview){show(true);expand(false);return;}
    if((state==="issue"||state==="missing")&&!note.trim()){fail("请简要记录问题，方便同事跟进。");return;}
    savingRef.current=true;wait(true);mark(state);fail("");
    try{
      const entry=await materialRequest<RecordEntry>("mount-reviews",{...identity(s),state,note,dims,moves,restore:state==="confirmed"?restore:undefined});
      save(entry,next);flag(undefined);undo([]);write(entry.note);onDirty(false);show(false);revert(undefined);
    }catch(e){fail(errorText(e));outdated(e instanceof PriceRequestError&&e.status===409);}
    finally{wait(false);mark(undefined);savingRef.current=false;}
  }
  const sameModel=siblings.filter(a=>a.scope!=="reference");
  const adjacent=sameModel.find(other=>other.scope!==s.scope&&other.scope.startsWith("AE-101:")&&
    s.scope.startsWith("AE-101:")&&other.entry.active&&Object.keys(other.entry.active.moves).length&&
    other.entry.active.version===s.item.version&&other.entry.active.count===parts.length);
  const current=s.current,prior=s.entry.history[0];
  const canIssue=!modified||canConfirm;
  return <section className="mr-detail" aria-label="逐件核对" onKeyDown={e=>{
    if(!e.currentTarget.contains(e.target as Node)||e.nativeEvent.isComposing||e.defaultPrevented||busy||e.repeat)return;
    if(!report&&canConfirm&&e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();void store("confirmed",true);}
    if(e.altKey&&e.key==="ArrowRight"&&after){e.preventDefault();visit(after);}
    if(e.altKey&&e.key==="ArrowLeft"&&before){e.preventDefault();visit(before);}
  }}>
    <div className="mr-detailbar">
      <Button ref={top} variant="ghost" size="sm" disabled={busy} onClick={()=>visit()}><ArrowLeft/>{roof?"返回清单":"清单"}</Button>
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
      <TrialStage s={s} trialData={trialData} moves={linked?{}:moves} original={original} instance={instance} pick={pick}
        adjust={!preview&&mode==="adjust"&&!report} all={all} apply={edit}/>
      <div className="mr-right">
        {roofPanel?<RoofPanel s={s} items={data.items} dims={dims} trial={trial} moves={moves} edit={edit} linked={linked}
          version={version} restore={restore} preview={preview} releasing={releasing} original={original} dirty={dirty}
          editing={mode==="adjust"} select={select} status={<Status row={s}/>} note={note} source={source}
          adjacent={adjacent&&!modified?<Button variant="secondary" size="sm" title="仅复制位置，当前门向单独确认"
            onClick={()=>edit(adjacent.entry.active!.moves)}>试用{labels[adjacent.scope]}的校正</Button>:null}/>:
        <><div className="mr-id"><div><strong>{roof?"防雨顶":s.item.name}</strong>{s.ready&&<button className="mr-live" onClick={()=>select("history")} type="button" title="查看生效版本和回退记录">生效 V{version}</button>}<Status row={s}/></div>
          {!roof&&<span>{[s.item.code,s.item.specification&&(/×/.test(s.item.specification)?"原规格 ":"")+s.item.specification,
            s.item.version?"模型 V"+s.item.version:""].filter(Boolean).join(" · ")}</span>}
        </div>
        {parts.length>1&&!report&&<div className="mr-pieces" role="group" aria-label="选择安装实例">
          <span>安装位置</span>{parts.map((p,i)=><button key={p.id} aria-pressed={i===instance} type="button"
            title={p.hardware==="hinge"||p.hardware==="tube"?(p.hand==="left"?"左":"右")+"侧 · 距底 "+p.y+" mm":undefined}
            onClick={()=>{pick(i);compare(false);}}>{p.hardware==="seal"?(p.index?"下":"上"):i+1}</button>)}
        </div>}
        {!preview&&!report&&<Segments label="核对内容" fullWidth value={mode} options={tabs.map(t=>({...t,disabled:t.value==="adjust"&&!s.ready}))}
          onValueChange={select}/>}
        <div className="mr-editor" ref={editor}>
          {preview?<div className="mr-release">
            <h4>{restore?"回退至 V"+restore+" 的位置":"联动预览"}<span>V{version} <ArrowRight size={14}/> V{version+1}</span></h4>
            <b>{labels[s.scope]} · {displaySize(dims)}</b>
            <p>{summary(moves)||"恢复原位"}</p>
            <dl className="mr-facts">
              <div><dt>生效范围</dt><dd>本物料 · 当前柜型和门向</dd></div>
              <div><dt>已有工程</dt><dd>保留原版，手动升级</dd></div>
              <div><dt>加工</dt><dd>仅联动已启用的孔位</dd></div>
              <div><dt>图纸与清单</dt><dd>随工程修订更新</dd></div>
            </dl>
            {trial&&<Effects sheet={trial.sheet} code={s.item.code}/>}
          </div>:report?<div className="mr-report">
            <h4>记录问题</h4>
            <Segments label="处理方式" options={[{value:"issue",label:"需修改"},{value:"missing",label:"待补资料"}]} fullWidth
              value={report} onValueChange={value=>flag(value==="issue"?"issue":"missing")}/>
            <Textarea label="核对备注" value={note} onChange={e=>write(e.target.value)} rows={5} maxLength={600}
              placeholder="例如，门侧应为高端，需核对固定板孔距"/>
            <div className="mr-tags">{["方向有误","位置有误","缺少图纸","配套件待核"].map(text=>
              <button type="button" key={text} onClick={()=>write(v=>v.includes(text)?v:[v,text].filter(Boolean).join("，").slice(0,600))}>{text}</button>)}</div>
            {modified&&<p>保留当前校正，暂不确认。</p>}
          </div>:mode==="history"?<>
            {live&&<div className="mr-reset"><strong>当前生效 V{version}</strong>
              {!!Object.keys(live.moves).length&&<Button variant="secondary" size="sm" onClick={()=>rollback(1,{},dims)}><RotateCcw/>回退至 V1</Button>}</div>}
            {!s.entry.history.length&&<div className="mr-message"><History/>还没有核对记录</div>}
            {s.entry.history.map(log=><article className="mr-log" key={log.revision}>
              <strong>{log.edition?"装配 V"+log.edition.number+(log.edition.restore?" · 恢复 V"+log.edition.restore+" 的位置":""):"核对 "+log.revision} · {states[log.state]}</strong>
              <span>{({admin:"管理员",engineering:"技术岗"} as Record<string,string>)[log.actor]??log.actor} · {stamp(log.created)}</span>
              <small>{labels[s.scope]} · {displaySize(log.dims)} · {log.version?"模型 V"+log.version:"无模型"} · {log.rule?"规则 V"+log.rule:s.type}</small>
              <p>{summary(log.moves)||"沿用原位"}</p>{log.note&&<p>{log.note}</p>}
              {!log.matches?<small>来源已变更，仅供对照</small>:log.edition&&log.edition.number!==version&&JSON.stringify(log.edition.moves)!==JSON.stringify(live?.moves)?
                <Button variant="secondary" size="sm" onClick={()=>rollback(log.edition!.number,log.moves,log.dims)}><RotateCcw/>回退至 V{log.edition.number}</Button>:s.ready&&log!==current&&
                <Button variant="secondary" size="sm" onClick={()=>{size(log.dims);pick(0);edit(log.moves);select("adjust");}}>载入试装</Button>}
            </article>)}
            {!!current&&current.state!=="pending"&&!dirty&&<Button variant="secondary" size="sm" disabled={busy} onClick={()=>store("pending",false)}>
              <RotateCcw/>退回待核对</Button>}
          </>:mode==="adjust"?<>
            {adjacent&&!modified&&<Button variant="secondary" size="sm" title="按相同柜体坐标复制偏移，当前门向单独确认"
              onClick={()=>edit(adjacent.entry.active!.moves)}>试用{labels[adjacent.scope]}的校正</Button>}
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
          {!preview&&modified&&mode!=="history"&&!report&&<div className="mr-changed"><strong>{releasing?"待生效":"当前校正"}</strong><p>{summary(moves)}</p></div>}
          {orphan&&<p role="alert">本规格的实例数量已减少，请恢复原规格或清空校正。<Button size="sm" variant="ghost" onClick={()=>edit({})}>清空校正</Button></p>}
          {trial?.problem&&<p className="mr-callout">{linked?"联动提示":"原装配提示"} · {trial.problem}</p>}
          {trial?.sheet.warnings.length? <details><summary>整柜提示 · {trial.sheet.warnings.length}</summary>
            {trial.sheet.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>:null}
        </div>
        </>}
        {!preview&&!report&&mode!=="history"&&(modified||history.length>0)&&<div className="mr-edit-tools">
          <Button size="sm" variant="ghost" disabled={!history.length} onClick={back}><Undo2/>撤销</Button>
          {roof&&<Button size="sm" variant="ghost" disabled={!modified||original} onClick={()=>edit({})}>恢复原位</Button>}
          <Button size="sm" variant="secondary" disabled={!modified} aria-pressed={original} onClick={()=>compare(!original)}>{original?"查看校正":"对比原位"}</Button>
        </div>}
      </div>
    </div>
    {problem&&<div className="mr-failure" role="alert">{problem}{stale&&<Button size="sm" variant="secondary" onClick={()=>guard(refresh)}>刷新规则</Button>}</div>}
    <footer className="mr-foot">
      <span className="mr-footnote">{original?"当前为原位对照":roof?dirty&&!preview?"校正尚未保存":"":preview?"仅新工程默认使用，历史版本保留":dirty?"尚未保存 · 当前生效 V"+version:s.ready?releasing?"校正待生效":"沿用当前版本，不新增版本":"仅供核对资料"}</span>
      <span className="mr-spacer"/>
      {roof&&preview&&!restore&&<Button variant="ghost" disabled={busy} onClick={()=>{show(false);flag("issue");}}><Flag/>标记问题</Button>}
      {preview?<><Button variant="secondary" disabled={busy} onClick={()=>{if(restore){setMoves(current?.moves??{});revert(undefined);select("history");}else select("adjust");}}>{restore?"取消回退":"继续校正"}</Button>
        <Button loading={saving==="confirmed"} disabled={!canConfirm||busy||conflicting} onClick={()=>store("confirmed",!restore)}><Check/>{restore?"确认回退":advance?"生效并下一件":"确认生效"}</Button></>:report?<><Button variant="ghost" disabled={busy} onClick={()=>{flag(undefined);fail("");write(current?.note??"");}}>取消</Button>
        <Button loading={saving===report} disabled={!canIssue||busy||stale} onClick={()=>store(report,true)}>{advance?"记录并下一件":"记录并返回"}<ArrowRight/></Button></>:
      <><Button variant="ghost" disabled={busy} onClick={()=>{flag(s.state==="missing"?"missing":"issue");compare(false);}}><Flag/>标记问题</Button>
        {s.ready&&<>{(dirty||mode==="adjust")&&<Button variant="secondary" loading={saving==="draft"} disabled={busy||!canConfirm||!dirty}
          onClick={()=>store("draft",false)}><Save/>保存校正</Button>}
          <Button loading={saving==="confirmed"} disabled={!canConfirm||busy} title="Ctrl + Enter"
            onClick={()=>store("confirmed",true)}>{releasing?<><ArrowRight/>预览生效</>:<><Check/>{advance?"确认并下一件":"确认并返回"}</>}</Button></>}
        {!s.ready&&<Button disabled={busy} onClick={()=>visit(after)}>{after?"跳过并下一件":"返回清单"}<ArrowRight/></Button>}</>}
    </footer>
  </section>;
}
