import {ValueLine} from "./rule-workspace";
import {SurfaceSelector,SurfaceSummary} from "./surface-editor";
import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,Check,ChevronDown,ChevronLeft,ChevronRight,ClipboardList,FileStack,Flag,History,Pencil,RefreshCw,TriangleAlert,Undo2} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Segments from "./arc/segmented-control/segmented-control";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {example,identity,states,type Dims,type RecordEntry,type Subject} from "./mount-review";
import type {OpenScope} from "./mount-scope";
import {errorText} from "./standard-config";
import {useBoardInspection} from "./mount-face-controls";
import {Sizes,TrialStage,useTrialData} from "./mount-trial";
import {Bill} from "./part-review";
import {useOriginals} from "./roof-review";
import {RoofDrawings} from "./roof-viewers";
import {equal,release,sample,sizeText,pose,directions,type BaseInput,type Metric,type Mode,type View} from "./base-rule-data";
import {details,step,useRuleFeedback,type Reason} from "./rule-feedback";
import {drawingDifferences,useSampleCheck} from "./base-rule-feedback";
import {PositionFields,DimensionFields,CheckFields} from "./base-rule-fields";
import {RulePanel,RuleActions} from "./rule-workspace";
import {memberNames,type Member} from "./welded-assemblies";
import {MemberFields} from "./base-member-fields";
import {BaseStage} from "./roof-kit-stage";

import {WindowFields,WindowSelector,toForm,resolveForm,type Form} from "./window-fields";
import {WindowStage,type Readings} from "./window-stage";
import {fixedCover,seatName,sameCover,type Face} from "./window-attachment";
type PairLog={coverUpdate:{id:string;log:RecordEntry};baseUpdate?:RecordEntry};
import {ProfileLink,type ProfileStart} from "./mount-profile-editor";
type Props={openProfile?:(v:ProfileStart)=>void;resume?:import("./surface-editor").Selection;cover?:Subject;savedPair:(v:PairLog)=>void;member?:Member;chooseMember:(role?:Member)=>void;switchDoor:(key:string)=>void;s:Subject;items:PriceRecord[];projectSize?:Dims;auditDims?:Dims;siblings:Subject[];editScope:OpenScope;
  before?:string;after?:string;visit:(key?:string)=>void;busy:boolean;wait:(v:boolean)=>void;
  onDirty:(v:boolean)=>void;saved:(log:RecordEntry)=>void};
const titles={drawing:"原始图纸",list:"配套清单",history:"规则记录",issue:"标记问题"};
type Popup=keyof typeof titles;
const angles=[{value:"mount",label:"底座"},{value:"full",label:"整柜"},{value:"holes",label:"孔位"}];

export function BaseRuleEditor({auditDims,openProfile,s,items,cover,resume,savedPair,member,chooseMember,switchDoor,projectSize,siblings,editScope,before,after,visit,busy,wait,onDirty,saved}:Props){
  const sites=s.entry.active?.sites;
  const anchorSite=sites?.[member??"0"]?.placement;
  const active=release(s.entry.active),version=s.entry.active?.number??1;
  const scroller=useRef<HTMLDivElement>(null);
  const [draft,set]=useState<BaseInput>(),[tab,select]=useState<Mode>(auditDims?"check":"place");
  const [dims,resize]=useState<Dims>(()=>resume?.dims??auditDims??projectSize??s.current?.dims??example(s));
  const [sizing,showSizes]=useState(false);
  const [popup,open]=useState<Popup>(),[wide,enlarge]=useState(false);
  const [fault,fail]=useState(""),[note,write]=useState(""),[status,tell]=useState("");
  const [view,see]=useState<View>(auditDims?"holes":"mount"),[pin,focus]=useState(-1);
  const saving=useRef(false),previous=useRef<Dims>(projectSize??example(s)),anchor=useRef<HTMLElement|null>(null);
  const [windows,showWindows]=useState(!!resume?.windows),[seats,install]=useState<Face[]>(resume?.windows?.seats??[]);
  const [current,point]=useState<Face|undefined>(resume?.windows?.side);
  const [form,writeForm]=useState<Form>(),[read,report]=useState<Readings>({});
  const [noView,lost]=useState(false);
  const original=cover?.entry.active?.windowRule??fixedCover;
  const values=form??toForm(original),rule=resolveForm(values);
  const changedCover=!rule||!sameCover(rule,original);
  const input=draft??active,changedBase=!equal(input,active),dirty=changedBase||changedCover;
  const request=(windows||seats.length||changedCover)&&cover?{...input,coverTrial:{seats,revision:cover.entry.revision,
    ...(changedCover&&rule?{rule}:{})}}:input;
  const {query,files,retry}=useOriginals(windows&&cover&&popup==="drawing"?cover:s);
  const boardView=useBoardInspection(s.key+"/"+tab,tab==="place");
  const data=useTrialData(s,items,dims,undefined,false,undefined,undefined,undefined,request);
  const {trial,prior}=data,check=trial?.sheet.baseCheck,preview=trial??prior;
  const part=preview?.pieces[0]?.outfit;
  const panels=useMemo(()=>preview?.sheet.fixingPlan?.outfit?.parts.filter(p=>p.kind==="cover")??[],[preview]);
  const chosen=current&&seats.includes(current)?current:seats[0];
  function remove(side:Face){
    const next=seats.filter(s=>s!==side);install(next);
    if(current===side)point(next[0]);
    fail("");tell("");
  }
  function choose(side:Face){
    if(!seats.includes(side))install([...seats,side]);
    point(side);fail("");tell("");
  }
  function openWindows(){
    boardView?.close();showWindows(true);select("place");fail("");tell("");
  }
  function viewMember(k:Member){
    showWindows(false);chooseMember(k);select("size");tell("");
  }
  const coverSite=cover?.entry.active?.sites?.["window/"+chosen]?.placement;
  const windowTrial=windows&&chosen&&coverSite&&preview?.plan.mounts.find(m=>m.material.id===cover?.item.id&&m.outfit?.side===chosen);
  const windowTools={turn:pose(input)[5],active:chosen,choose,remove,seats};
  useLayoutEffect(()=>{scroller.current?.scrollTo(0,0);},[windows]);
  useLayoutEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
  const needsSample=input.baseRule.sample&&!active.baseRule.sample&&!sample(dims);
  const memberChecked=sample(dims)&&!!member&&!!check?.checked.includes(member);
  const warn=!rule?"请填写左右和上下搭边":noView?"盖板视图不可用":check?.issues[0]||trial?.problem||
    (windows&&seats.some(k=>read[k]&&!read[k]?.ok)?"盖板与焊件孔位不一致":"");
  const different=!!check?.differences&&Object.keys(check.differences).length>0;
  const verified=s.state==="confirmed"&&!!s.current?.drawingMatch;
  const confirmed=verified&&sample(dims);
  const missing=!!check&&(!check.drawing||!check.original||!!member&&!check.memberSources[member]);
  const ready=data.ready&&!busy&&!!check,canRelease=ready&&dirty&&(check?.changed||check?.covers?.changed)&&!warn&&!needsSample&&
    (!changedCover||!!check?.covers?.changed&&seats.length>0);
  const openSheet=(k:Popup)=>{
    anchor.current=document.activeElement as HTMLElement;enlarge(false);write("");fail("");open(k);
  };
  function aim(v:View,index=-1){boardView?.close();see(v);focus(index);}
  function pick(i:number){aim("holes",i);}
  function edit(next?:BaseInput){fail("");tell("");boardView?.close();set(next);}
  function page(v:Mode){
    if(v===tab)return;
    select(v);aim(v==="check"?"holes":"mount");
  }
  function assembly(next:Mode){
    showWindows(false);chooseMember(undefined);select(next);aim(next==="check"?"holes":"mount");
  }
  useLayoutEffect(()=>{scroller.current?.scrollTo(0,0);tell("");},[member]);
  function size(d:Dims){
    if(!sample(dims))previous.current=dims;
    boardView?.close();resize(d);focus(-1);fail("");tell("");
  }
  function toggleSize(){
    const back=sample(previous.current)?example(s):previous.current;
    size(sample(dims)?back:{...dims,width:500,depth:250});
    showSizes(false);
  }
  const fields={input,edit,dimensions:()=>page("size"),trial:preview,dims,aim,pin,pick,toggleSize,inspect:()=>{
    if(boardView?.value)boardView.close();
    else boardView?.pick({board:"bottom",inside:false});
  }};
  async function submit(action:"release"|"issue"|"confirm"){
    if(!ready||!check||saving.current||(action==="release"?!canRelease:dirty))return;
    if(action==="confirm"&&((member?memberChecked:confirmed)||warn||different||!sample(dims)||missing||sites||windows))return;
    saving.current=true;wait(true);fail("");tell("");
    try{
      const log=await materialRequest<RecordEntry|PairLog>("mount-reviews",{...identity(s),dims,operation:"baseRule",action:member&&action==="confirm"?"member":action,member,
        ...request,token:check.token,note:note.trim()});
      if("coverUpdate" in log){
        savedPair(log);tell((log.baseUpdate?"底座和盖板":"盖板 V"+log.coverUpdate.log.edition!.number)+" 已生效");
      }else{
        saved(log);tell(log.edition?"V"+log.edition.number+" 已生效":action==="issue"?"问题已记录":"已人工确认");
      }
      writeForm(undefined);set(undefined);onDirty(false);open(undefined);
    }catch(e){
      fail(errorText(e));
      if(action!=="issue")help.show(action==="confirm"?"confirm":"save",errorText(e));
    }
    finally{saving.current=false;wait(false);}
  }
  const source=boardView?.value;
  const currentPoint=part?.points[pin];
  const previousCheck=s.current?.state==="confirmed"&&!confirmed;
  const showPins=!source&&view==="holes";
  const roll=pose(input);
  const originalPosition=roll.every(v=>!v)&&input.baseRule.x==="center"&&input.baseRule.y==="back";
  const side=s.scope.endsWith(":left")?"左开门":"右开门";
  const [inspecting,inspect]=useState(false);
  const atSample=sample(dims),originalDims={...dims,width:500,depth:250};
  const peek=useSampleCheck(inspecting&&!atSample&&!windows&&!sites&&check?.drawing?
    JSON.stringify({...identity(s),operation:"baseRule",dims:originalDims,...request}):undefined);
  function locate(field:Metric){
    if(!atSample)toggleSize();
    if(member)assembly("size");else page("size");
    requestAnimationFrame(()=>{
      const row=scroller.current?.querySelector<HTMLElement>('[data-metric="'+field+'"]');
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"center",behavior:"instant"});
    });
  }
  const drawings=()=>openSheet("drawing");
  const positions=step("查看安装位置",()=>page("place"));
  const review=step("查看装配核对",()=>page("check"));
  const adjust=step("查看尺寸规则",()=>page("size"));
  const retryTrial=step("重新试装",data.retry);
  const common:Reason[]=[];
  if(data.error)common.push(details(data.error,"未取得当前试装结果，请重新读取。",retryTrial));
  else if(!data.busy&&!check)common.push(details("缺少底座核对结果","请重新试装当前规格。",retryTrial));
  for(const issue of [...check?.issues??[],trial?.problem,warn]){
    if(issue)common.push(details(issue,"请核对安装基准、孔位及配套件。",positions,adjust));
  }
  const reasons:Reason[]=[];
  if(dirty)reasons.push(details("当前修改尚未保存","请先保存规则或撤销修改，再核对生效版本。"));
  if(windows)reasons.push(details("盖板随底座试装","此处只保存盖板规则。请回到底座核对总成。",step("返回底座",()=>assembly("check"))));
  else if(sites)reasons.push(details("安装面已调整","原孔位已不适用，请核实当前安装面和实际配合。",positions));
  else {
    if(!atSample)reasons.push(details("当前试装规格与原图不一致",
      <dl className="rf-values"><div><dt>当前试装柜</dt><dd>{sizeText(dims)}</dd></div>
        <div><dt>原规格试装柜</dt><dd>{sizeText(originalDims)}</dd></div></dl>,
      step("切换到原规格",toggleSize,true)));
    if(check&&!check.drawing)reasons.push(details("缺少匹配版本的底座总装图","请核实图纸版本，补齐后再核对。",step("查看图纸",drawings)));
    if(check&&!check.original)reasons.push(details("底座原模型缺失或版本不匹配","请核实物料模型和图纸的对应版本。",step("查看配套清单",()=>openSheet("list"))));
    if(check&&member&&!check.memberSources[member])reasons.push(details(memberNames[member]+"缺少匹配的原始资料","请核对焊件原图和模型版本。",step("查看图纸",drawings)));
    const evidence=atSample?check:peek?.check;
    if(evidence)reasons.push(...drawingDifferences(evidence,locate,drawings));
    if(!atSample&&inspecting&&check?.drawing){
      if(!peek)reasons.push({title:"正在核对原规格的外形与孔距…"});
      else if(peek.error||!evidence?.differences)reasons.push(details("原规格预核未完成",peek.error||"请切换到原规格查看完整结果。"));
      for(const issue of evidence?.issues??[])reasons.push(details("原规格试装 · "+issue,"请切换到原规格核对。"));
    }
  }
  reasons.push(...common);
  const saveReasons=[...common];
  if(needsSample)saveReasons.push(details("原图孔距只能在原规格保存","切换到柜宽 500、柜深 250 mm 后核对四个孔位。",step("切换到原规格",toggleSize)));
  if(changedCover&&!seats.length)saveReasons.push(details("尚未选择盖板","请在盖板试装中选择安装位置。",step("盖板试装",openWindows)));
  if(!saveReasons.length&&!canRelease&&dirty)saveReasons.push(details("未检测到可保存的规则变化","请核对修改的尺寸或重新试装。",review,retryTrial));
  const help=useRuleFeedback({subject:[windows?"底座盖板":member?memberNames[member]:"底座","单开门",side].join(" · "),
    reasons,saveReasons,inspect,pending:data.busy,history:()=>openSheet("history"),
    resolved:ready&&atSample?(member?memberChecked:confirmed)?"原规格已确认，可返回查看确认记录。":"当前规格已通过检查。请返回后点击「确认无误」，本次未提交确认。":undefined,
    report:!windows&&!member&&!dirty&&ready?()=>openSheet("issue"):undefined});
  const message=fault||data.error||warn||(missing&&!dirty&&tab==="check"?"原图或模型版本不匹配":"")||(needsSample?"请在原规格保存图纸孔距":status||
    (dirty?"修改未保存":different?"原图与试装尺寸有差异":member?"":s.current?.note||""));
  return <section className="mr-detail br-editor" data-windows={!!cover||undefined} aria-label={windows?"底座盖板试装":member?"底座总成结构":"底座安装规则"}>
    <div className="mr-detailbar">
      <Button size="sm" variant="ghost" onClick={()=>visit()} disabled={busy}><ArrowLeft/>返回清单</Button>
      <Button size="sm" variant="secondary" disabled={busy||dirty} aria-label="编辑适用柜型 · 单开门"
        onClick={e=>editScope(s.item,e.currentTarget)}>单开门<Pencil/></Button>
      {siblings.length>1?<Segments label="开门方向" value={s.key}
        options={siblings.map(o=>({value:o.key,label:o.scope.endsWith(":left")?"左开门":"右开门",disabled:busy}))}
        onValueChange={k=>{if(k!==s.key)switchDoor(k);}}/>:<b>{side}</b>}
      <Button size="sm" disabled={busy} variant="secondary" onClick={()=>showSizes(!sizing)}
        aria-expanded={sizing} title="调整试装柜体尺寸">{sizeText(dims)}<ChevronDown/></Button>
      <span className="mr-spacer"/>
      {cover&&!windows&&<Button size="sm" variant="secondary" disabled={busy} onClick={openWindows}>
        盖板试装{seats.length?" · "+seats.length:""}</Button>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={()=>member||windows?assembly(tab):chooseMember("one")}>
        {member||windows?"返回底座":"总成结构"}</Button>
      <div className="br-nav">
        <Button size="sm" variant="ghost" disabled={busy||!before} onClick={()=>visit(before)} aria-label="上一件"><ChevronLeft/>上一件</Button>
        <Button size="sm" variant="ghost" disabled={busy||!after} onClick={()=>visit(after)} aria-label="下一件">下一件<ChevronRight/></Button>
      </div>
    </div>
    {sizing&&<div inert={busy}><Sizes s={s} dims={dims} projectSize={projectSize} change={size}/></div>}
    <div className="mr-split" inert={busy}>
      {(!windows&&sites&&tab!=="size"||windows&&coverSite&&tab!=="size")?
        <TrialStage s={s} instance={0} pick={()=>{}} trialData={windowTrial&&trial?{...data,trial:{...trial,pieces:[windowTrial]}}:data}
          boardView={boardView} moves={{}} original={false} adjust={false} all={false} apply={()=>{}}/>:
      windows||member&&seats.length?(part&&!part.invalid&&!noView?
        <WindowStage base={part} turn={roll[5]} panels={panels} active={windows?chosen:undefined} member={windows?undefined:member}
          pick={k=>{if(!windows)openWindows();if(windows&&k===chosen)remove(k);else choose(k);}}
          report={report} onError={()=>lost(true)}/>:
        <div className="mr-message" role="status">{data.error||warn||"正在读取窗口…"}</div>):
        member?(part&&!part.invalid?<BaseStage part={part} role={member} select={chooseMember} turn={roll[5]}/>:
        <div className="mr-message" role="status">{data.error||warn||"正在读取焊件…"}</div>):<div className="br-model">
        <TrialStage s={s} instance={0} pick={()=>{}} trialData={data} boardView={boardView}
          baseFocus={()=>aim("mount")} moves={input.moves} original={false} baseView={view} adjust={!source&&tab==="place"&&view!=="holes"&&view!=="full"}
          all={false} apply={moves=>edit({...input,moves})} pins={showPins?{index:pin,pick}:undefined}/>
        {!source&&<div className="br-cameras">
          <Segments label="底座视角" options={angles} value={view==="width"||view==="depth"?"mount":view}
            onValueChange={v=>aim(v as View)}/>
        </div>}
        {showPins&&currentPoint&&!data.error&&<button className="br-focus" type="button" onClick={()=>pick(-1)}>
          <strong>{pin+1} 号孔</strong>距柜左 {currentPoint.x} · 距柜前 {currentPoint.y} mm <span>返回四孔</span></button>}
        {!source&&part&&!data.error&&<div className="br-size">
          <strong>{showPins?"孔距":"底座"}</strong>
          {showPins?[part.pitchX,part.pitchY].join(" × "):[part.width,part.depth,part.height].join(" × ")} mm
        </div>}
      </div>}
      <RulePanel tab={tab} select={page} scroll={scroller} style={windows?"wc-panel":""}
        tools={windows?<WindowSelector {...windowTools}/>:member&&<div className="rk-tabs bm-tabs">
        <Segments label="底座焊件" fullWidth value={member} options={([ "one","two"] as Member[]).map(k=>({value:k,label:memberNames[k],
          accessory:check?.checked.includes(k)?<Check size={13}/>:undefined}))} onValueChange={v=>chooseMember(v as Member)}/>
      </div>} meta={windows?<><span>盖板 V{cover?.entry.active?.number??1} · {changedCover?"试装":"当前规则"}</span>
        {seats.length>0&&<Button size="sm" variant="ghost" onClick={()=>{install([]);point(undefined);tell("");}}>全部移除</Button>}</>:member?<span data-confirmed={memberChecked&&!dirty||undefined}>
        {memberNames[member]} · {dirty?"试装":memberChecked?"已确认":anchorSite?"已生效":"待核对"}</span>:<>
          <span data-confirmed={confirmed&&!dirty&&!previousCheck||undefined}>V{version} · {dirty?"试装":s.entry.blocked?"已暂停带入":previousCheck?verified?"原规格已确认 · 当前试装":"历史确认 · 未对图":confirmed?"已确认":s.entry.active&&s.state==="pending"?"已生效":states[s.state]}</span>
          {tab==="place"&&!sites&&<Button variant="ghost" size="sm" disabled={originalPosition}
            onClick={()=>{edit({baseRule:{...input.baseRule,x:"center",y:"back"},moves:{}});aim("mount");}}><RefreshCw/>恢复原位</Button>}
          {tab==="check"&&!dirty&&<Button size="sm" variant="ghost" disabled={!ready} onClick={()=>openSheet("issue")}><Flag/>标记问题</Button>}
        </>}>
            {!windows&&!member&&<ProfileLink tab={tab} s={s} dims={dims} disabled={dirty||busy} open={openProfile}/>}
            {tab==="place"&&(windows?cover&&chosen?<SurfaceSelector s={cover} dims={dims} windows={{seats,side:chosen}} role={"window/"+chosen} trial={preview} location={seatName(chosen,roll[5])}/>:null:
              <SurfaceSelector s={s} dims={dims} trial={preview} role={member} name={member?memberNames[member]:"底座总成"}
                board={{board:"bottom",inside:false}} location={member?"底座总成":"底板外侧"}/>)}
            {windows&&coverSite&&tab!=="size"?<SurfaceSummary p={coverSite} check={tab==="check"}/>:
             !windows&&anchorSite&&tab!=="size"?<SurfaceSummary p={anchorSite} check={tab==="check"}/>:
             !windows&&sites&&tab==="check"?<div className="br-section"><ValueLine title="实物配合">安装面已调整 · 待确认</ValueLine></div>:
             windows?<WindowFields {...windowTools} tab={tab} base={part} panels={panels} rule={values} saved={original}
              update={v=>{writeForm(v);tell("");fail("");}} check={rule?check:undefined} read={rule?read:{}} open={viewMember} locate={()=>assembly("place")}/>:
             member?<MemberFields member={member} tab={tab} input={input} part={part} edit={edit} check={check} sample={toggleSize} assembly={assembly}/>:
            tab==="place"?<PositionFields {...fields}/>:tab==="size"?<DimensionFields {...fields}/>:
              <div inert={!!prior} aria-busy={!!prior}><CheckFields {...fields}/></div>}
      </RulePanel>
    </div>
    <footer className="mr-foot">
      <div className="br-tools">
        <Button size="sm" variant="ghost" disabled={busy} onClick={()=>openSheet("drawing")}><FileStack/>图纸</Button>
        <Button size="sm" variant="ghost" disabled={!ready} onClick={()=>openSheet("list")}><ClipboardList/>清单</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={()=>openSheet("history")}><History/>记录</Button>
      </div>
      <div className="br-status" role="status" data-warn={!!(fault||data.error||warn||needsSample||!dirty&&different)||undefined}>
        {!message&&tab==="check"&&!dirty&&!sample(dims)&&!windows&&!sites&&<Button size="sm" variant="ghost" onClick={toggleSize}>按原规格核对 · 500 × 250</Button>}
        {message&&<>{!!(fault||data.error||warn||needsSample||!dirty&&different)&&<TriangleAlert/>}{message}</>}
      </div>
      <span className="mr-spacer"/>
      <RuleActions help={help} tab={tab} select={page} changed={dirty} busy={busy} undo={()=>{edit();writeForm(undefined);}} blocked={!canRelease}
        saveLabel={changedCover?changedBase?"保存底座和盖板":"保存盖板规则":"保存生效"}
        save={()=>submit("release")} done={!windows&&!sites&&(member?memberChecked:confirmed)} unavailable={!ready||!!warn||different||!atSample||missing||!!sites} confirm={windows||sites?undefined:()=>submit("confirm")}/>
    </footer>
    {help.dialog}
    <Dialog open={!!popup} onOpenChange={v=>{if(!v&&!busy){open(undefined);fail("");}}}>
      <DialogContent className="arc-workbench-theme fit-dialog mr-dialog roof-popup br-dialog" data-page={popup} data-wide={wide||undefined}
        title={(windows&&popup!=="list"?"底座盖板":"底座")+" · "+(popup?titles[popup]:"")} closeLabel="关闭"
        onCloseAutoFocus={e=>{e.preventDefault();anchor.current?.focus({preventScroll:true});}}>
        <div className="mr-body roof-content">
          {popup==="history"?<div className="br-logs">
            {!(windows&&cover?cover:s).entry.history.length&&<p>暂无记录</p>}
            {(windows&&cover?cover:s).entry.history.map(log=>{
              const v=pose({...release(log.edition),moves:log.moves});
              return <section key={log.revision}><div><strong>{log.memberCheck?memberNames[log.memberCheck.role]+" · 已确认":
                log.edition?"V"+log.edition.number+" · 已生效":states[log.state]}</strong>
                <span>{sizeText(log.dims)}</span></div>
                <div><span>{log.created.replace("T"," ").slice(0,16)}</span>
                  <span>左右 {v[0]} · 前后 {v[1]} mm · {directions[v[5]]}</span></div>
                {windows&&log.edition?.windowRule&&<p>{log.edition.windowRule.mode==="window"?"随窗口 · 搭边 "+log.edition.windowRule.x+" / "+log.edition.windowRule.y:
                  "固定 · "+log.edition.windowRule.width+" × "+log.edition.windowRule.height} mm · 板厚 {log.edition.windowRule.thickness} mm</p>}
                {log.memberChanges&&<p>{log.memberChanges.map(k=>memberNames[k]).join("、")} · 内部规则</p>}
                {log.note&&<p>{log.note}</p>}
                {!windows&&log.matches&&!dirty&&(!log.edition?log.state==="draft":log.edition.number!==version)&&
                  <Button size="sm" variant="secondary" onClick={()=>{size(log.dims);edit(log.edition?release(log.edition):{...active,moves:log.moves});open(undefined);}}>载入试装</Button>}
              </section>;
            })}
            {!windows&&s.entry.active&&!dirty&&<Button size="sm" variant="secondary" onClick={()=>{edit(release());open(undefined);}}>载入初始规则 V1</Button>}
          </div>:popup==="issue"?<div className="br-report">
            <textarea aria-label="问题描述" placeholder="记录装配问题" autoFocus maxLength={600} value={note} onChange={e=>write(e.target.value)}/>
            {fault&&<p role="alert">{fault}</p>}<Button size="sm" loading={busy} disabled={!note.trim()||!ready} onClick={()=>submit("issue")}>记录问题</Button>
          </div>:!files||files.failed?<div className="mr-message">{files?.failed?<Button variant="secondary" size="sm" onClick={retry}>重新读取资料</Button>:"正在读取资料"}</div>:
            popup==="drawing"&&!files.sheets.length?<div className="mr-message">暂无匹配图纸</div>:
            popup==="drawing"?<RoofDrawings name={windows?"底座盖板":"底座"} sheets={member&&!windows?[...files.sheets].sort((a,b)=>{
              const label=member==="one"?"焊件 1":"焊件 2";
              return Number(b.title.startsWith(label))-Number(a.title.startsWith(label));
            }):files.sheets} query={query} wide={wide} enlarge={enlarge}/>:
              popup==="list"&&trial?<Bill trial={trial} included={files.included}/>:null}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
