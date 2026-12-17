import {useEffect,useMemo,useRef,useState} from "react";
import {ChevronLeft,ChevronRight,Move,EyeOff,RotateCcw,ShieldCheck,ArrowRight,LockKeyhole,LockKeyholeOpen} from "lucide-react";
import {Button} from "./arc/button/button";
import {useWork} from "./ae-workflow";
import {ignored,blocks,type Problem} from "./ae-issues";
import {partLabel,type Clash} from "./fit-check";
import {arrange} from "./fit-avoid";
import {accessDefault,specPin} from "./ae-layout-advice";
import {rails} from "./interior-layout";
import {useAssemblyMeshes} from "./fitting-data";
import {useReplay} from "./fit-playback";
import {anchorKey,type usePlacement} from "./ae-position";
import {goalPose} from "./lock-motion";
import {limitAngles} from "./control-layout";
import type {Editor} from "./engineering-assembly-list";
import type {Mount} from "./fitting-layout";
import type {Plan} from "./assembly-layout";
import type {Spotlight} from "./fitting-stage";
import type {Sheet} from "./bom-data";
import type {PriceRecord} from "./price-library-api";
import "./fit-review.css";

type Input={editor?:Editor;sheet:Sheet;records:PriceRecord[];plan:Plan;active:string;position:ReturnType<typeof usePlacement>;
  busy:boolean; pick:(id:string)=>void;edit:(id:string)=>void;mode:(v:"normal"|"through"|"solo")=>void;locate:()=>void};
type Row=Problem&{fit:Clash};
const isFit=(q:Problem):q is Row=>!!q.fit;
const related=(p:Row,id:string)=>!!id&&(p.fit.a===id||p.fit.b===id);
const relation=(p:Row)=>[p.fit.a,p.fit.b,p.fit.code,p.fit.kind].join("|");

export function useFitReview({editor,sheet,records,plan,active,position,busy,pick,edit,mode,locate}:Input){
  const work=useWork(),flow=work?.flow,d=editor?.draft;
  const [paused,pause]=useState<string[]>([]);
  const [base,settle]=useState<Sheet>();
  const [notice,hint]=useState("");
  const [proposals,offer]=useState<Awaited<ReturnType<typeof arrange>>>();
  const [choice,chooseMove]=useState(0);
  const [travel,scrub]=useState(0);
  const [wide,setWide]=useState(true);
  const proposal=proposals?.[choice];
  const [compare,original]=useState(false);
  const [running,run]=useState(false);
  const requestAdvice=useRef(false);
  const [access,setAccess]=useState(String(sheet.structurePlan?.fastening?.config.access??accessDefault));
  const [origin,saveOrigin]=useState<Mount>();
  const [focus,refocus]=useState(0);
  const request=useRef<AbortController|null>(null);
  const {mounts,spec}=plan;
  const choices=work?.issues.filter(isFit)??[];
  const sleeping=(q:Row)=>paused.some(id=>related(q,id));
  const pending=choices.filter(q=>!ignored(q)&&!sleeping(q));
  const accepted=choices.filter(ignored);
  const anchor=work?.fixing?.fit?work.fixing as Row:undefined;
  const same=anchor&&choices.find(q=>q.fit.key===anchor.fit.key);
  const q=same??anchor,f=q?.fit;
  const index=pending.findIndex(a=>a.fit.key===f?.key);
  const selected=mounts.find(m=>m.id===active);
  const rail=mounts.find(m=>m.interior&&rails[m.interior.code]&&q&&related(q,m.id));
  const hasBoxes=!!q&&mounts.some(m=>m.fastening&&related(q,m.id))&&mounts.filter(m=>m.fastening).length===2;
  const keepSpec=rail&&specPin(rail.material.id);
  const specLocked=keepSpec&&d?.positionPins?.includes(keepSpec);
  const togglePin=(key:string)=>editor?.apply({positionPins:d?.positionPins?.includes(key)?
    d.positionPins.filter(k=>k!==key):[...d?.positionPins??[],key]});
  const pin=selected?anchorKey(selected):active;
  const pinned=d?.positionPins?.includes(pin);
  const other=q&&active===f?.b?f.a:f?.b;
  const activeName=partLabel(active,mounts,f?.label||"装配件");
  const exists=(id:string)=>!!id&&(mounts.some(m=>m.id===id)||/^(control\/|panel\/v|diagram$|foam$)/.test(id));
  const rest=!!(busy||flow?.busy||running);
  const inside=sheet.fixingPlan?.innerDoor;
  const max=goalPose(spec,true,false);
  const end=sheet.structurePlan?.controls?{...limitAngles(spec,sheet.structurePlan.controls,max),release:1}:max;
  const replay=useReplay(f?.key,q?.contact,end,position.active);
  const remember=useRef({index:0});
  const issueBar=useRef<HTMLDivElement>(null);
  const [check,preview]=useState<{sheet:Sheet;clear:boolean;text:string}>();
  const valid=position.active&&check?.sheet===sheet&&!position.working&&!position.error?check:undefined;
  const stop=()=>{request.current?.abort();request.current=null;run(false);offer(undefined);original(false);};
  function exit(){
    requestAdvice.current=false;stop();hint("");mode("normal");pick("");work?.finish();
  }
  function go(row:Row){
    stop();hint("");work?.visit(row);
  }
  function select(id:string){
    if(!q||!related(q,id)||!exists(id))return;
    pick(id);mode("through");hint("");stop();replay?.reset();refocus(v=>v+1);
  }
  function step(by:number){
    if(pending.length&&!position.active&&!rest)go(pending[((index<0?(by>0?-1:0):index)+by+pending.length)%pending.length]);
  }
  useEffect(()=>{
    if(!anchor||work?.next||position.active||busy||base!==sheet||work?.flow.opened)return;
    if(index!==-1){remember.current.index=index;return;}
    if(ignored(anchor)&&same&&ignored(same))return;
    // Never advance on the empty intermediate render while the server and
    // browser are still recomputing the geometry.
    const next=pending.find(x=>related(x,anchor.fit.a))??
      pending.find(x=>anchor.fit.b&&related(x,anchor.fit.b))??
      pending.find(x=>mounts.some(m=>m.id===x.fit.a&&m.hand===selected?.hand))??
      pending[Math.min(remember.current.index,pending.length-1)];
    if(next)go(next);
    else {exit();hint(paused.length?"试装复查完成":"本轮干涉已处理");}
  },[base,sheet,anchor,index,position.active,busy,work?.next,work?.flow.opened,paused]);
  useEffect(()=>{
    const item=work?.next;
    if(!item?.fit||!editor||busy)return;
    const {a,b}=item.fit;
    if(paused.some(id=>id===a||id===b))pause(list=>list.filter(id=>id!==a&&id!==b));
    const id=exists(a)?a:b&&exists(b)?b:a;
    const chosen=mounts.find(m=>m.id===id);
    const primary=b&&exists(b)&&(chosen?.direction||chosen?.inner&&b.startsWith("control/")||
      d?.positionPins?.includes(chosen?anchorKey(chosen):id))?b:id;
    stop();hint("");pick(primary);mode("through");work?.ready();refocus(v=>v+1);
    requestAnimationFrame(()=>issueBar.current?.closest(".asm-content")?.scrollTo(0,0));
  },[work?.next,busy]);
  useEffect(()=>{
    if(!q||!position.active||!position.draft||!flow||position.working||position.error)return;
    const timer=setTimeout(()=>{
      const next=flow.inspect(position.draft!,sheet);
      const current=next.filter(isFit).filter(n=>!ignored(n)&&!sleeping(n));
      const still=current.some(n=>relation(n)===relation(q));
      const added=next.filter(n=>!ignored(n)&&!n.fit&&(blocks(n)||n.finding)&&
        !flow.issues.some(a=>a.title===n.title&&!ignored(a)));
      const fresh=current.filter(n=>!pending.some(old=>relation(old)===relation(n)));
      const clear=!still&&!fresh.length&&!added.length;
      preview({sheet,clear,text:still?"原干涉仍存在":fresh.length||added.length?"新增 "+(fresh.length+added.length)+" 项待核":"当前干涉已消除"});
    },70);
    return ()=>clearTimeout(timer);
  },[sheet,position.active,position.working,position.error,f?.key]);
  useEffect(()=>{
    if(!position.active){saveOrigin(undefined);preview(undefined);}
  },[position.active]);
  // Autosave can replace equivalent objects while an avoidance preview is open.
  // Invalidate only if its actual inputs or the selected issue change.
  const inputs=useMemo(()=>q&&d?JSON.stringify([q.fit.key,d.model,d.dimensions,d.doorHinge,d.parts,
    d.sheetStock,d.assemblyOptions,d.lockRules,d.hingeSettings,d.fixingSettings,d.holes,d.holeReview,d.fitReview,d.positionPins,
    sheet.rows.map(r=>[r.id,r.modelVersion,r.perUnit]),sheet.lockPlan,sheet.hingePlan,sheet.structurePlan,sheet.fixingPlan]):"",
    [q?.fit.key,sheet,d]);
  useEffect(()=>{stop();return ()=>request.current?.abort();},[inputs,editor?.project]);
  useEffect(()=>{setAccess(String(sheet.structurePlan?.fastening?.config.access??accessDefault));},
    [editor?.project,sheet.structurePlan?.fastening?.config.access]);
  useEffect(()=>{pause([]);},[editor?.project,spec.model,spec.hinge]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>hint(""),4500);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(!q||position.active||work?.flow.opened)return;
    function keys(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')||
        (e.target as Element)?.closest?.("input,textarea,select,canvas,[contenteditable]"))return;
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();step(e.key==="ArrowDown"?1:-1);}
    }
    window.addEventListener("keydown",keys);
    return ()=>window.removeEventListener("keydown",keys);
  });
  const toggle=(id:string)=>{
    if(!exists(id))return;
    pause(list=>list.includes(id)?list.filter(i=>i!==id):[...list,id]);
    if(!q&&active===id)pick("");
  };
  async function avoid(all:boolean,keepCabinet=false){
    if(!d||!flow||!editor||busy)return;
    if(hasBoxes&&(!access.trim()||!Number.isFinite(+access)||+access<0||+access>300)){
      hint("取放预留可设为 0～300 mm");return;
    }
    const ac=new AbortController();
    stop();request.current=ac;run(true);hint("");
    try{
      const next=await arrange(editor.project,d,sheet,records,flow.inspect,all?undefined:active,ac.signal,
        hasBoxes?+access:undefined,all?q:undefined,keepCabinet);
      if(ac.signal.aborted)return;
      if(!next.length)hint(specLocked||pinned?"保留锁定条件后没有可用位置，可解锁后重试":
        hasBoxes?"当前门板空间不足，可调整取放预留或另选柜体":"未找到可用位置，可调整另一件或复核锁定条件");
      else {scrub(0);setWide(true);chooseMove(0);offer(next);}
    }catch(e){if(!ac.signal.aborted)hint(e instanceof Error?e.message:"暂时无法复查位置");}
    finally{if(!ac.signal.aborted)run(false);}
  }
  useEffect(()=>{
    if(!q||!requestAdvice.current||rest||work?.next||position.active)return;
    requestAdvice.current=false;void avoid(true);
  },[q?.fit.key,rest,work?.next,position.active]);
  const added=proposal?.plan.mounts.filter(m=>!mounts.some(o=>o.material.id===m.material.id))??[];
  const extra=useAssemblyMeshes(added);
  const unreadable=added.some(m=>extra.errors[m.material.id]);
  const fetching=added.some(m=>!extra.assets[m.material.id]);
  const previewPlan=proposal&&!compare?proposal.plan:undefined;
  const resolved=!!previewPlan&&!!q&&!!proposal&&!proposal.remaining.includes(relation(q));
  const swap=previewPlan&&proposal?.advice?.swap;
  const mapKey=(id:string)=>swap&&id.startsWith(swap.from+"/")?swap.to+id.slice(swap.from.length):id;
  const single=previewPlan&&proposal?.advice?.omit&&previewPlan.mounts.find(m=>m.fastening);
  const primary=single?single.id:swap&&rail?rail.id:active||f?.a||"";
  const old=mounts.find(m=>m.id===primary);
  const previewKey=mapKey(primary);
  const sequence=previewPlan?.spec.structure?.controls?.sequence;
  const test=resolved&&sequence?.minimum!=null&&proposal?.innerPivot&&proposal.left===0;
  const outer=sequence?Math.min(sequence.outer,Math.max(0,travel-10)):0;
  const innerAngle=sequence?Math.max(0,travel-10-sequence.outer):0;
  const spotlight:Spotlight|undefined=q&&f?{
    key:previewKey,other:primary===f.b?f.a:f.b,review:f.key+"/"+focus+"/"+(previewPlan?choice:"base")+(test&&wide?"/wide":""),
    wide:!!test&&wide,clear:resolved||!!valid?.clear,
    previewPose:test?{left:spec.hinge==="left"?outer:0,right:spec.hinge==="right"?outer:0,release:Math.min(1,travel/10)}:undefined,
    contact:resolved?undefined:replay?.here??q.contact,showMark:!position.active&&(!replay||replay.landed),
    ghost:previewPlan&&old&&(old.fastening||old.interior)&&!proposal?.advice?.size?old:
      position.active&&origin&&(origin.x!==selected?.x||origin.y!==selected?.y)?origin:undefined
  }:undefined;
  const switchMode=()=>{
    if(position.active)return;
    if(q)exit();else if(pending[0])go(pending[0]);else work?.show();
  };
  const top=(pending.length||accepted.length||paused.length||notice)?<div className="fr-bar">
    {pending.length>0&&<button type="button" className="fr-count" onClick={switchMode} disabled={rest}>
      {q?"结束复核":"干涉 "+pending.length}</button>}
    {paused.length>0&&<button type="button" disabled={position.active||rest} onClick={()=>{hint("");pause([]);}} title="仅试装已停用，整柜检查与加工仍含这些配件">恢复试装 {paused.length}</button>}
    {accepted.length>0&&<button type="button" disabled={position.active||rest} onClick={()=>work?.showIgnored()}>已忽略 {accepted.length}</button>}
    {pending.length>0&&!q&&d&&!paused.length&&<button className="fr-smart" type="button" disabled={rest}
      onClick={()=>{requestAdvice.current=true;go(pending[0]);}}>智能推荐 <ArrowRight size={14}/></button>}
    {pending.length>1&&!q&&d&&!paused.length&&<button type="button" disabled={rest} onClick={()=>go(pending[0])}>逐项处理</button>}
    {notice&&!q&&<small role="status">{notice}</small>}
  </div>:null;
  const choose=(id:string,role:string)=>(
    <button type="button" className="fr-choice" key={id} aria-pressed={id===active}
      disabled={rest||!exists(id)} onClick={()=>select(id)} title={role+" · "+partLabel(id,mounts)}>
      <i/>{partLabel(id,mounts)}
    </button>);
  const policy=flow?.policy.mode;
  const canAdjust=selected?.direction?false:!["seam","keeper","foam"].includes(active);
  const fields=q&&f&&flow?<div className="fr-details" ref={issueBar} data-fit-key={f.key} data-fit-active={active}>
    {!position.active?<><div className="fr-nav">
      <strong>{ignored(q)?q.fit.decision==="contact"?"合理接触":"已忽略":f.kind==="process"?"加工前复核":f.kind==="clearance"?"净距提醒":"干涉复核"}</strong>
      <span/>
      <button type="button" aria-label="上一项干涉" disabled={rest||pending.length<=1} onClick={()=>step(-1)}><ChevronLeft size={16}/></button>
      <span aria-live="polite">{index>=0?index+1:"–"} / {pending.length}</span>
      <button type="button" aria-label="下一项干涉" disabled={rest||pending.length<=1} onClick={()=>step(1)}><ChevronRight size={16}/></button>
    </div>
    {other&&exists(other)&&<div className="fr-pair">{choose(f.a,"调整对象")}{f.b&&choose(f.b,"关联对象")}</div>}
    <p>{q.title.replaceAll("（图纸版）","")}{q.contact&&<small>{q.contact.peak?
      " · 最大包络重叠约 "+q.contact.peak.mm+" mm":" · 包络估算"}</small>}</p>
    {(!proposal||compare)&&replay?.ui}
    {running?<div className="fr-nav"><span role="status">正在试算位置…</span><button type="button" onClick={stop}>取消</button></div>:
      proposal?<div className="fr-proposal" aria-live="polite">
        {proposal.advice&&<section className="fr-alternatives" aria-label="推荐方案">
          {proposals?.map((item,i)=><button key={i} type="button" aria-pressed={i===choice}
            onClick={()=>{original(false);scrub(0);chooseMove(i);}}>{item.advice?.title}</button>)}
        </section>}
        {!proposal.advice&&proposals&&proposals.length>1&&<div className="fr-nav" aria-label="可用位置">
          <strong>可用位置</strong><span/>
          <button type="button" aria-label="上个位置" disabled={choice===0}
            onClick={()=>{original(false);chooseMove(choice-1);}}><ChevronLeft size={16}/></button>
          <span aria-live="polite">{choice+1} / {proposals.length}</span>
          <button type="button" aria-label="下个位置" disabled={choice===proposals.length-1}
            onClick={()=>{original(false);chooseMove(choice+1);}}><ChevronRight size={16}/></button>
        </div>}
        <div className="fr-result"><strong>{unreadable?"模型读取失败":fetching?"加载模型中…":compare?"原始装配":
          proposal.left?"解决 "+proposal.solved+" 项 · 余 "+proposal.left+" 项":proposal.advice?.size?"更改柜体后可装":"试装无干涉"}</strong>
          <button type="button" aria-pressed={compare} onClick={()=>original(!compare)}>{compare?"看推荐":"看原位"}</button>
        </div>
        {proposal.steps.map((v,i)=><p key={i}>{v.label}</p>)}
        {test&&sequence&&<section className="fr-sweep" aria-label="开合试验">
          <button type="button" onClick={()=>setWide(v=>!v)}>{wide?"看局部":"看整柜"}</button>
          <output>{travel<10?(travel?"解锁中":"已锁闭"):"外门 "+outer+"° · 内门 "+innerAngle+"°"}</output>
          <input type="range" aria-label="试装开合进度" min={0} max={10+sequence.outer+90} step={0.5}
            value={travel} onChange={e=>scrub(+e.currentTarget.value)}/>
        </section>}
        {!!proposal.effects?.length&&<section className="fr-effects">
          {proposal.effects.map((line,i)=><small key={i}>{line}</small>)}</section>}
        {unreadable&&<button type="button" onClick={extra.reload}>重新加载</button>}
        {proposal.advice?.size&&<button type="button" onClick={()=>void avoid(true,true)}>保留原柜，查看单盒</button>}
        {proposal.advice?.omit&&<button type="button" onClick={()=>void avoid(true)}>返回双盒方案</button>}
      </div>:
      d&&<>
      {hasBoxes&&<label className="fr-access">取放预留
        <input aria-label="资料盒取放预留" min="0" max="300" step="1" type="number" value={access}
          onChange={e=>setAccess(e.currentTarget.value)}/> mm</label>}
      <div className="fr-tools">
        {pending.length>0&&!paused.length&&<Button size="sm" disabled={rest} onClick={()=>void avoid(true)}>智能推荐</Button>}
        {canAdjust&&<Button size="sm" disabled={rest} onClick={()=>{saveOrigin(selected);edit(active);}}><Move size={14}/>调整位置</Button>}
      </div>
      <div className="fr-options">
        <button type="button" disabled={rest} aria-pressed={!!pinned}
          onClick={()=>togglePin(pin)}>
          {pinned?<LockKeyhole size={14}/>:<LockKeyholeOpen size={14}/>}{pinned?"已锁定":"锁定位置"}</button>
        {exists(active)&&<button type="button" disabled={rest} onClick={()=>toggle(active)}><EyeOff size={14}/>试装停用</button>}
        {keepSpec&&<button type="button" disabled={rest} aria-pressed={!!specLocked} onClick={()=>togglePin(keepSpec)}>{specLocked?"规格已锁定":"锁定规格"}</button>}
        {canAdjust&&<button type="button" disabled={!!pinned||rest||!!paused.length} onClick={()=>void avoid(false)}>仅避让此件</button>}
        {!ignored(q)&&f.kind==="review"&&<button type="button" disabled={rest} onClick={()=>flow.accept([q],true,true)}><ShieldCheck size={14}/>合理接触</button>}
      </div></>}
      {notice&&<small role="status">{notice}</small>}
    </>:<div className="fr-nav"><strong data-clear={valid?.clear}>{activeName}</strong>
      <span role="status" data-clear={valid?.clear}>{position.error||valid?.text||"预览核对中…"}</span></div>}
  </div>:null;
  const actions=q&&proposal&&!running?<div className="asm-actions fr-actions fr-confirm">
    <Button size="sm" variant="ghost" onClick={stop}>取消</Button>
    <Button size="sm" disabled={rest||fetching||compare} onClick={()=>{editor?.apply(proposal.patch);stop();}}>
      {proposal.advice?.omit?"确认移除一盒":proposal.advice?.size?"确认更改柜体":proposal.advice?.swap?"确认换轨":proposal.advice?.trial?"应用试装":"应用方案"}</Button>
  </div>:q&&f&&flow&&!position.active?<div className="asm-actions fr-actions">
    {flow.canEdit&&f.kind!=="process"&&<button type="button" disabled={rest} onClick={()=>flow.accept([q],!ignored(q))}>
      {ignored(q)?<><RotateCcw size={14}/>恢复检查</>:"忽略此问题"}</button>}
    {f.kind==="process"&&<button type="button" title="继续设计，保留加工前复核" onClick={exit}>稍后处理</button>}
    <button type="button" disabled={rest} onClick={()=>pending.length>1||index<0&&pending.length?step(1):exit()}>
      {pending.length>1||index<0&&pending.length?"下一项":"返回装配"}<ArrowRight size={14}/></button>
  </div>:null;
  return {top,fields,actions,previewPlan,previewKey,extra:extra.assets,edit,comparing:!!proposal,settle,spotlight,paused,exit,toggle,active:!!q,activeName,select,
    related:(id:string)=>!!q&&related(q,id),show:(row:Row)=>go(row),pending,choices,
    inner:test?{mode:"cabinet" as const,pivot:proposal.innerPivot!,angle:innerAngle}:
      spotlight?.contact?.inner!=null&&inside?{mode:"cabinet" as const,pivot:inside.pivot,angle:spotlight.contact.inner}:undefined,
    locate:()=>{if(q){if(test)setWide(false);refocus(n=>n+1);replay?.reset();}else locate();},
    mode:policy,changeMode:flow?.mode};
}
export type FitReview=ReturnType<typeof useFitReview>;
