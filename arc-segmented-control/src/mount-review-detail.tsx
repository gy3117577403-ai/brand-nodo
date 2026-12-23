import {ProfileLink,type ProfileStart} from "./mount-profile-editor";
import {driveOf} from "./welded-assemblies";
import {type DriveSettings,type FollowerRole} from "./ae-linkage";
import {DriveFields,FollowerTabs,followerIssue} from "./mount-followers";
import {useCanopyRules,type CanopyRules} from "./mount-parameter-studio";
import {RuleActions,RulePanel,type RuleSection} from "./rule-workspace";
import {details,RuleButton,step,useRuleFeedback,type Reason} from "./rule-feedback";
import {TrialReview} from "./scope-trial-review";
import {kitNames} from "./roof-kit-data";
import {fieldNames} from "./mount-parameter-data";
import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Box,Check,ChevronDown,ChevronLeft,ChevronRight,Flag,History,Pencil,RotateCcw,Undo2} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {Textarea} from "./arc/textarea/textarea";
import {materialRequest,PriceRequestError} from "./price-library-api";
import {errorText} from "./standard-config";
import {type Changes} from "./review-pose";
import {type Subject,type Data,type Dims,type RecordEntry,type Result,example,facts,identity,labels,states,parentAssembly} from "./mount-review";
import {usePlacement,PositionEditor,placementText,locationName} from "./mount-placement";
import {useBoardInspection} from "./mount-face-controls";
import {boardEntries,displayBoards} from "./mount-directory-data";
import {PartPanel} from "./part-review";
import {alignPair} from "./part-review-data";
import {changeText,Sizes,TrialStage,useTrialData} from "./mount-trial";
import {roofSample} from "./roof-review";
import {RoofStandard} from "./mount-roof-standard";
import {trialFaults} from "./scope-trial-review";
import {rangeText} from "./mount-scope-data";
import type {OpenScope} from "./mount-scope";
import {cabinetShortName} from "./material-zone";

export function Status({row}:{row:Subject}){
  return <span className="mr-state" data-state={row.state}>{states[row.state]}</span>;
}
type Props={pdfScope?:string;preferPdf?:boolean;openProfile?:(v:ProfileStart)=>void;resume?:import("./surface-editor").Selection;subject:Subject;data:Data;siblings:Subject[];before?:string;after?:string;advance:boolean;projectSize?:Dims;auditDims?:Dims;
  follower?:FollowerRole;chooseFollower?:(role?:FollowerRole)=>void;
  progress?:string;openKit?:()=>void;editScope:OpenScope;
  trialSwitch?:{options:{value:string;label:string}[];select:(next:string)=>void};
  visit:(key?:string)=>void;guard:(fn?:()=>void)=>void;save:(record:RecordEntry,next:boolean)=>void;
  busy:boolean;wait:(v:boolean)=>void;refresh:()=>void;onDirty:(dirty:boolean)=>void};
const summary=(moves:Changes)=>Object.entries(moves).map(([i,m])=>Number(i)+1+" 号 · "+changeText(m)).join(" / ");
const displaySize=(d:Dims)=>[d.width,d.height,d.depth].join(" × ")+" mm";
const localTime=new Intl.DateTimeFormat("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const stamp=(value:string)=>localTime.format(new Date(value));

export function RuleDetail(props:Props){
  const s=props.subject;
  const eligible=s.ready&&s.entry.template&&!s.project&&!s.tryScope&&roofSample(s.item)&&!s.entry.active?.placement;
  const [standard,showStandard]=useState((props.preferPdf||s.state!=="confirmed")&&!props.auditDims&&!props.progress&&!props.projectSize&&!props.resume);
  if(eligible&&standard)return <RoofStandard {...props} published={()=>props.guard(()=>showStandard(false))}/>;
  if(s.ready&&s.entry.template&&!s.project&&!s.entry.active?.placement)return <CanopySession {...props}
    standard={eligible?()=>props.guard(()=>showStandard(true)):undefined}/>;
  return <RuleSession {...props}/>;
}
function CanopySession(props:Props&{standard?:()=>void}){
  const s=props.subject;
  const canopy=useCanopyRules({s,template:s.entry.template!,initial:props.auditDims??props.projectSize,data:props.data,
    assigned:!!props.data.index[s.item.id]?.[s.scope],busy:props.busy,wait:props.wait,save:r=>props.save(r,false)});
  return <RuleSession {...props} canopy={canopy}/>;
}

function RuleSession({auditDims,openProfile,subject:s,follower,chooseFollower,resume,data,siblings,before,after,advance,projectSize,visit,guard,save,busy,wait,refresh,onDirty,progress,editScope,trialSwitch,openKit,canopy,standard}:Props&{canopy?:CanopyRules;standard?:()=>void}){
  const relocated=roofSample(s.item)&&s.entry.active?.placement?.kind==="panel";
  const confirmedRelease=s.current?.confirmedRelease;
  const release=confirmedRelease?s.entry.history.find(log=>log.revision===confirmedRelease&&log.matches):s.current;
  const fieldRelease=canopy&&!s.tryScope&&s.entry.active&&release?.selected?release:undefined;
  const drive=driveOf(s)&&!!chooseFollower;
  const [driveRules,setDriveRules]=useState<DriveSettings>(s.entry.active?.followers?.settings??{});
  const driveDirty=drive&&JSON.stringify(driveRules)!==JSON.stringify(s.entry.active?.followers?.settings??{});
  const [section,navigate]=useState<RuleSection>(follower?"size":auditDims?"check":"place");
  const [tools,toolsAt]=useState<HTMLDivElement|null>(null);
  const initialDims=resume?.dims??auditDims??projectSize??s.current?.dims??example(s);
  const initialMoves=s.project?s.project.initial??s.entry.active?.moves??{}:s.current?.moves??s.entry.active?.moves??{};
  const [measure,resize]=useState(initialDims);
  const dims=canopy?.dims??measure;
  const size=canopy?.changeSize??resize;
  const [sampleParent,setParent]=useState<import("./mount-parents").ParentSample>();
  const inProject=projectSize&&displaySize(projectSize)===displaySize(dims);
  const [sizing,expand]=useState(false);
  const [mode,tab]=useState("rule");
  const [instance,pick]=useState(resume?.target.index??0);
  const [all,sync]=useState(false);
  const [history,undo]=useState<Changes[]>([]);
  const [moves,setMoves]=useState<Changes>(initialMoves);
  const [original,compare]=useState(false);
  const initialNote=s.project||s.current?.selected?"":s.current?.note??"";
  const [note,write]=useState(initialNote);
  const [report,flag]=useState<"issue"|"missing">();
  const [problem,fail]=useState(""),[stale,outdated]=useState(false);
  const [saving,mark]=useState<Result>();

  const [restore,revert]=useState<number>();
  const live=s.entry.active,version=live?.number??1;
  const preview=!!restore||!!s.tryScope&&section==="check";
  const releasing=!canopy&&JSON.stringify(live?.moves??{})!==JSON.stringify(moves);
  const changedPose=!canopy&&JSON.stringify(initialMoves)!==JSON.stringify(moves);
  const editingRoof=!!canopy?.dirty;
  const modified=Object.keys(moves).length>0;
  const driveEdit=drive&&!original&&!restore&&!s.entry.active?.sites&&!s.entry.active?.placement&&(driveDirty||releasing);
  const linked=!original&&(drive||!!canopy||preview||section==="check"&&modified||(!changedPose&&!!live?.placement));
  const shownMoves=canopy?.rule.moves??moves;
  const assigned=!!data.index[s.item.id]?.[s.scope];
  const assignedTrial=!!s.tryScope&&!s.project&&assigned&&!preview&&!changedPose;
  const liveSubject=editingRoof?{...s,tryScope:true}:assignedTrial?{...s,tryScope:false}:s;
  const trialData=useTrialData(liveSubject,data.items,dims,linked?shownMoves:undefined,
    !!s.tryScope&&preview&&!s.project&&!editingRoof,editingRoof?canopy?.rule.parameters:undefined,restore,sampleParent,undefined,undefined,driveEdit?driveRules:undefined);
  const {trial,ready}=trialData;
  const driveProblem=drive?followerIssue(trial,s.item.id):"";
  const roof=roofSample(s.item)&&s.ready;
  const panel=!report&&mode!=="history";
  const boardView=useBoardInspection(s.key+"/"+instance,!original&&panel&&!follower);
  const parts=trial?.pieces??[],selected=parts[instance]??parts[0];
  const source=facts(s,selected,trial?.sheet);
  const locationTags=displayBoards(boardEntries(data.directory,s),s.scope==="AE-202").filter(e=>e.id!=="unset");
  const category=data.directory.groups.find(g=>g.id===data.directory.links.groups[s.item.id]);
  if(category)source.push(["装配分类",category.name]);
  if(locationTags.length)source.push(["位置标签",locationTags.map(e=>e.name).join("、")]);
  const parent=parentAssembly(s,data);
  const unsaved=driveDirty||changedPose||!!canopy?.dirty||!!canopy?.buffered||!s.project&&note!==initialNote||!!restore;
  const fitting=usePlacement(trial??trialData.held,!liveSubject.tryScope&&!s.project&&!preview&&panel&&!unsaved&&ready&&
    !stale&&!original&&(!releasing||!Object.keys(moves).length),boardView,{s,data,sampleParent,setParent,ready});
  const placement=fitting.draft??(fitting.start?fitting.initial:undefined);
  const switched=!!fitting.draft&&(fitting.changed||!!fitting.pending);
  const first=!!s.entry.newPanel&&!live?.placement&&!fitting.draft;
  const custom=!!placement&&(!canopy||switched);
  const dirty=unsaved||switched;
  const orphan=ready&&Object.keys(moves).some(k=>Number(k)>=parts.length);
  const reviewReady=ready&&!trial?.sheet.repair&&!orphan&&!original&&!stale&&!first;
  const canConfirm=(!relocated||!!restore)&&reviewReady&&!driveProblem;
  const reference=s.tryScope&&s.scope!=="AE-101:left"?siblings.find(r=>r.scope==="AE-101:left"&&r.current?.matches&&
    r.current.version===s.item.version&&["draft","confirmed"].includes(r.current.state)&&!!r.current.moves[0]):undefined;
  const faults=preview&&s.tryScope?trialFaults(trial):[];
  const conflicting=roof&&linked&&!!trial?.sheet.reviewPlate?.conflicts.length;
  const direct=!!fieldRelease&&!preview&&panel;
  const accepted=direct&&s.state==="confirmed"&&confirmedRelease===fieldRelease?.revision;
  const canAccept=direct&&reviewReady&&!accepted&&!dirty&&!releasing&&!conflicting&&!trial?.problem;
  const editor=useRef<HTMLDivElement>(null),savingRef=useRef(false);
  const top=useRef<HTMLButtonElement>(null),rangeButton=useRef<HTMLButtonElement>(null);
  const chooser=useRef<HTMLDivElement>(null);
  useEffect(()=>{top.current?.focus({preventScroll:true});},[]);
  useEffect(()=>onDirty(dirty),[dirty,onDirty]);
  useEffect(()=>{editor.current?.scrollTo(0,0);if(report)editor.current?.querySelector("textarea")?.focus();},[mode,!!report,preview]);
  function edit(next:Changes,first=true){
    if(canopy){canopy.update({moves:next});return;}
    revert(undefined);
    if(first)undo(a=>[...a.slice(-39),moves]);
    setMoves(next);compare(false);fail("");
  }
  function adjust(next:Changes,first=true){
    edit(alignPair(trial?.sheet.reviewView,s.scope==="AE-202",instance,next),first);
  }
  function back(){if(history.length){setMoves(history.at(-1)!);undo(history.slice(0,-1));compare(false);revert(undefined);}}
  function select(t:string){
    if(t==="history"){tab("history");}
    else{
      tab("rule");
      const next=t==="check"||t==="size"?t:"place";
      if(section!==next)canopy?.pick(-1);
      navigate(next);
    }
    flag(undefined);compare(false);fail("");
  }
  function rollback(number:number,next:Changes,measure:Dims){
    if(canopy){
      const log=s.entry.history.find(v=>v.edition?.number===number);
      canopy.load(log);select("size");return;
    }
    size(measure);pick(0);edit(next);revert(number);select("check");
  }
  const canPlace=!!(ready&&trial?.sheet.support&&fitting.offer===trial.sheet.support&&fitting.changed&&!fitting.pending&&fitting.selected&&!fitting.selected.issue&&!fitting.problem&&!busy&&!stale);
  async function savePosition(){
    if(!canPlace||savingRef.current)return;
    savingRef.current=true;wait(true);mark("confirmed");fail("");
    try{
      const entry=await materialRequest<RecordEntry>("mount-reviews",{...identity(liveSubject),operation:"place",directRelease:true,
        dims,sampleParent,repair:!!trial?.sheet.repair,placement:fitting.draft,supportToken:fitting.offer!.token});
      onDirty(false);save(entry,false);
    }catch(e){fail(errorText(e));outdated(e instanceof PriceRequestError&&e.status===409);help.show("save",errorText(e));}
    finally{wait(false);mark(undefined);savingRef.current=false;}
  }
  async function store(state:Result,next:boolean,activate=false){
    const accept=state==="confirmed"&&canAccept&&fieldRelease;
    if(savingRef.current||busy||stale||direct&&state==="confirmed"&&!accept)return;
    if((state==="confirmed"||state==="draft")&&!accept&&!canConfirm)return;
    if(s.tryScope&&state==="confirmed"){
      if(!preview){select("check");expand(false);return;}
      if(faults.length||conflicting)return;
      if(s.project){s.project.apply(s.item,moves);return;}
      if(!trial?.sheet.trialCheck)return;
    }
    if(state==="confirmed"&&conflicting){fail("请先调整标红孔位与折边的距离。");return;}
    if((state==="issue"||state==="missing")&&!note.trim()){fail("请简要记录问题，方便同事跟进。");return;}
    savingRef.current=true;wait(true);mark(state);fail("");
    try{
      const entry=await materialRequest<RecordEntry>("mount-reviews",driveEdit&&activate?
        {...identity(s),operation:"followers",dims,previewMoves:shownMoves,followers:driveRules,token:trial?.sheet.followerCheck?.token}:
        {...identity(s),state,note,dims,moves:shownMoves,operation:activate?"releasePose":undefined,
        confirmRelease:accept?accept.revision:undefined,supportToken:trial?.sheet.support?.token,
        trialCheck:s.tryScope&&preview?trial?.sheet.trialCheck:undefined,restore:state==="confirmed"?restore:undefined});
      save(entry,next);flag(undefined);undo([]);write(entry.note);onDirty(false);revert(undefined);
    }catch(e){
      fail(errorText(e));outdated(e instanceof PriceRequestError&&e.status===409);
      if(state==="confirmed")help.show(activate||s.tryScope||restore?"save":"confirm",errorText(e));
    }
    finally{wait(false);mark(undefined);savingRef.current=false;}
  }
  const sameModel=siblings.filter(a=>a.scope!=="reference");
  const scopeName=(scope:string)=>{
    if(scope==="reference")return "未绑定";
    const [key]=scope.split(":"),model=data.info.cabinetIndex[key];
    return model?cabinetShortName(model):key;
  };
  const range=rangeText(s.item.targets??[],data.info);
  const currentScope=s.scope==="reference"?"仅供参考":[scopeName(s.scope),
    s.scope.endsWith(":left")?"左开门":s.scope.endsWith(":right")?"右开门":"",
    s.state==="undefined"&&!switched?"待配置":""].filter(Boolean).join(" · ");
  const assignment=s.project||preview&&!trialSwitch?range:
    <Button ref={rangeButton} type="button" variant="ghost" size="sm" className="msr-link"
      disabled={busy||!trialSwitch&&(dirty||stale)} aria-label={"编辑适用柜型 · "+range}
      aria-keyshortcuts={trialSwitch?"Alt+A":undefined}
      title={trialSwitch?"编辑适用柜型 · Alt+A":dirty?"请先保存或撤销当前校正":stale?"请先刷新规则":"编辑适用柜型"}
      onClick={e=>editScope(s.item,e.currentTarget,trialSwitch?()=>{
        if(!original&&canConfirm){expand(false);select("check");}
        else {compare(false);select("rule");}
      }:undefined)}>{range}<Pencil/></Button>;
  const adjacent=sameModel.find(other=>other.scope!==s.scope&&other.scope.startsWith("AE-101:")&&
    s.scope.startsWith("AE-101:")&&other.entry.active&&Object.keys(other.entry.active.moves).length&&
    other.entry.active.version===s.item.version&&other.entry.active.count===parts.length);
  const current=s.current;
  const canIssue=!modified||canConfirm;
  const lastConfirmed=s.state==="confirmed"&&(!fieldRelease||accepted);
  const testSize=lastConfirmed&&current&&displaySize(current.dims)!==displaySize(dims);
  const status=first?"待选择安装面":s.entry.blocked&&!dirty?"已暂停带入":dirty?"试装":testSize?"规则已确认 · 当前尺寸试装":
    lastConfirmed?"已确认":s.state==="pending"&&live?"已生效":states[s.state];
  const usingCanopy=!!canopy&&!switched;
  const currentTrial=fitting.live??trial??trialData.prior??trialData.held;
  const placed=!!fitting.draft&&fitting.changed;
  const showingPose=!canopy&&!custom&&!first&&s.ready&&!preview&&!original&&panel&&!s.entry.active?.placement;
  const problemText=problem||fitting.problem||trialData.error||trial?.sheet.repair||driveProblem||
    (usingCanopy&&(canopy?.error||canopy?.blocked))||trial?.problem||faults[0]||"";
  const poseDraft=!s.tryScope&&releasing&&s.state==="draft";
  const changed=dirty;
  const unavailable=!!follower||!!live?.sites||!canConfirm||!!problemText||conflicting||direct&&!canAccept;
  const blocked=switched?!canPlace:usingCanopy?!ready||!!problemText||!!canopy?.stale||!editingRoof:
    !canConfirm||conflicting||!!trial?.problem||!!(driveDirty&&(!driveEdit||!trial?.sheet.followerCheck?.token));
  const canReview=s.ready&&!follower&&!first&&!relocated&&!live?.sites;
  const trialBlocked=!canConfirm||!!faults.length||preview&&(!s.project&&!trial?.sheet.trialCheck||conflicting);
  const position=step("查看安装位置",()=>select("place"));
  const dimensions=step("查看尺寸规则",()=>select("size"));
  const retryTrial=step("重新试装",()=>{fail("");trialData.retry();});
  const reload=step("重新读取",()=>guard(refresh));
  const common:Reason[]=[];
  if(!s.ready)common.push(details(s.reason||"此物料尚未具备试装条件",
    s.scope==="reference"?"请核对关联总成和适用柜型。":"请核实模型版本、柜型及安装规则。",position));
  if(stale||usingCanopy&&canopy?.stale)common.push(details("装配依据已变更","重新读取后再核对当前版本。",reload));
  if(problem)common.push(details(problem,"请核对当前规则后重试。",stale?reload:retryTrial));
  if(trialData.error)common.push(details(trialData.error,"当前规格没有可用的试装结果。",retryTrial,position));
  if(original)common.push(details("正在对比原位","结束对比后才能核对当前安装位置。",step("结束对比",()=>compare(false))));
  if(orphan)common.push(details("校正位置与当前安装数量不一致","有校正记录找不到对应的安装实例，请核实数量和位置。",position));
  if(first)common.push(details("尚未选择安装面","请先选择安装面并保存安装位置。",position));
  if(relocated&&!restore)common.push(details("防雨顶已改装到其他板面","原顶板的四孔基准已不适用，请核对新的安装面。",position));
  if(trial?.sheet.repair)common.push(details(trial.sheet.repair,"请重新核对安装面的选择。",position));
  if(fitting.problem)common.push(details(fitting.problem,"请核对安装面和安装位置。",position));
  if(driveProblem)common.push(details(driveProblem,"请核实锁体、传动轴和锁杆的配合。",dimensions,position));
  if(usingCanopy&&canopy){
    if(canopy.error)common.push(details(canopy.error,"请重新读取防雨顶的核对结果。",canopy.stale?reload:step("重试",canopy.retry)));
    if(canopy.blocked)for(const msg of canopy.problems.length?canopy.problems:[canopy.blocked]){
      common.push(details(msg,"请检查多规格核对中的试装尺寸与参数。",step("查看多规格核对",()=>select("check")),dimensions));
    }
  }
  if(conflicting){
    const pins=trial!.sheet.reviewPlate!.conflicts.map(i=>i+1).join("、");
    common.push(details(pins+" 号孔靠近折边","请核实孔中心到折边的距离。",dimensions,position));
  }
  for(const msg of [trial?.problem,...faults])if(msg)common.push(details(msg,"请核对当前规格的安装基准及配套关系。",position,dimensions));
  if(s.tryScope&&preview&&ready&&!s.project&&!trial?.sheet.trialCheck&&!faults.length)
    common.push(details("缺少当前规格的核对结果","重新试装后才能保存为柜型规则。",retryTrial));
  const reasons=[...common],saveReasons=[...common];
  if(!s.tryScope&&(changed||poseDraft))reasons.unshift(details("有修改尚未保存","请先保存或撤销修改，再确认生效版本。"));
  if(follower)reasons.push(details("随动件由锁体总成统一核对","请返回锁体核对传动和配套关系。",step("返回锁体",()=>chooseFollower?.())));
  if(live?.sites)reasons.push(details("安装面已调整","原安装基准已不适用，请核对各部件的新安装面。",position));
  if(direct&&releasing)reasons.push(details("当前试装位置与生效版不一致","请先查看生效版的安装位置及规则记录。",position,step("查看记录",()=>select("history"))));
  if(switched&&!canPlace&&!fitting.problem)saveReasons.push(details(fitting.selected?.issue||"安装面尚未匹配当前部件","请重新选择可用的安装面和位置。",position));
  if(driveDirty&&(!driveEdit||!trial?.sheet.followerCheck?.token))saveReasons.push(details("缺少本次随动核对结果","请检查总成和传动设置后重新试装。",dimensions,retryTrial));
  if(usingCanopy&&!editingRoof&&dirty)saveReasons.push(details("防雨顶参数尚未生效","请检查输入的数值和适用范围。",dimensions));
  const help=useRuleFeedback({subject:[s.item.name,s.item.specification,currentScope].filter(Boolean).join(" · "),reasons,saveReasons,
    pending:trialData.busy||!!fitting.pending,history:()=>select("history"),
    report:!follower&&!s.tryScope&&!dirty&&canIssue&&!stale?()=>flag("issue"):undefined});
  function reset(){
    if(fitting.draft)fitting.back();
    canopy?.cancel();compare(false);fail("");undo([]);revert(undefined);
    setMoves(initialMoves);setDriveRules(s.entry.active?.followers?.settings??{});write(initialNote);
  }
  function commit(){
    if(busy||blocked)return;
    if(placed){void savePosition();return;}
    if(usingCanopy){void canopy?.submit(message=>help.show("save",message));return;}
    void store("confirmed",false,!restore&&!s.tryScope);
  }
  const driveUI=drive&&panel&&!placement&&!original;
  const driveBody=driveUI?<DriveFields s={s} role={follower} choose={chooseFollower} trial={currentTrial}
    section={section} pending={!ready} disabled={!!restore||stale||!!live?.sites||!currentTrial||busy}
    select={select} visit={visit} update={patch=>{setDriveRules(old=>({...old,...patch}));fail("");}}/>:undefined;
  const pin=canopy?.pin??-1;
  const fields=<>
    {placement?<PositionEditor section={section} editor={fitting}/>:
      usingCanopy&&!s.tryScope&&section==="place"&&<div className="ur-placement">
        <button type="button" className="mp-support mg-support" aria-label="选择安装位置" disabled
          title={editingRoof?"保存或撤销当前修改后可切换安装面":"当前试装暂不可切换安装面"}>
          <Box size={17}/>安装面<strong>{s.place}</strong><ChevronDown size={15}/>
        </button>
      </div>}
    {usingCanopy&&canopy&&(section==="check"?<>
      {!s.project&&<div className="ur-matrix"><div className="br-section"><h4>多规格核对</h4>{canopy.matrix}</div></div>}
    </>:canopy.fields(section,currentTrial?.pieces[0]?.outfit))}
  </>;
  const meta=<><span data-confirmed={lastConfirmed&&!changed&&!testSize||undefined}>
    {s.ready&&!first?"V"+version+" · ":""}{status}</span>
    {section==="check"&&!follower&&!s.tryScope&&!dirty?<Button size="sm" variant="ghost" disabled={busy} onClick={()=>flag("issue")}><Flag/>标记问题</Button>:
      switched?<Button variant="ghost" size="sm" onClick={reset}>恢复原位</Button>:
      usingCanopy&&canopy&&canopy.history.length>0?<Button variant="ghost" size="sm" onClick={canopy.undo}><Undo2/>撤销</Button>:
      showingPose&&!follower&&(modified||history.length>0)?<>
        {history.length>0&&<Button size="sm" variant="ghost" onClick={back}><Undo2/>撤销</Button>}
        <Button size="sm" variant="ghost" disabled={!modified} onClick={()=>edit({})}>恢复原位</Button></>:null}
    {!follower&&!canopy&&!custom&&modified&&!preview&&panel&&<Button size="sm" variant="ghost" onClick={()=>compare(!original)}>{original?"结束对比":"对比原位"}</Button>}
  </>;
  return <section className={"mr-detail br-editor ur-editor"+(usingCanopy?" par-studio":"")} data-trial={s.tryScope||undefined} aria-label="装配规则编辑器" onKeyDown={e=>{
    if(!e.currentTarget.contains(e.target as Node)||e.nativeEvent.isComposing||e.defaultPrevented||busy||e.repeat)return;
    if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&panel){
      e.preventDefault();
      if(help.pending)return;
      if(s.tryScope&&!editingRoof&&!switched){
        if(trialBlocked)help.show(preview?"save":"confirm");else void store("confirmed",false);
      }else if(changed||poseDraft){if(blocked)help.show("save");else commit();}
      else if(section!=="check")select("check");
      else if(lastConfirmed&&canReview)help.show("record");
      else if(!canReview||unavailable)help.show();
      else void store("confirmed",false);
      return;
    }
    if(trialSwitch&&panel&&e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
      if(e.code==="KeyA"){e.preventDefault();rangeButton.current?.click();return;}
      if(e.code==="KeyT"){e.preventDefault();chooser.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();return;}
    }
    if(e.altKey&&e.key==="ArrowRight"&&(after||progress)){e.preventDefault();visit(after);}
    if(e.altKey&&e.key==="ArrowLeft"&&before){e.preventDefault();visit(before);}
  }}>
    <div className="mr-detailbar">
      <Button ref={top} variant="ghost" size="sm" disabled={busy} onClick={()=>visit()}><ArrowLeft/>{s.tryScope?s.project?"返回工程":"退出试装":"返回清单"}</Button>
      {!s.project&&assignment}
      {trialSwitch?<div className="mst-tabs" title="切换试装柜型 · Alt+T" ref={chooser}><Segments label="试装柜型" value={s.scope}
        options={trialSwitch.options.map(o=>({...o,label:labels[o.value]??o.label,disabled:busy}))}
        onValueChange={trialSwitch.select}/></div>:s.tryScope&&<span className="mst-model">{currentScope}</span>}
      {!s.tryScope&&sameModel.length>0&&<Segments label="试装柜型" options={sameModel.map(q=>({value:q.key,
        label:q.scope.endsWith(":left")?"左开门":q.scope.endsWith(":right")?"右开门":scopeName(q.scope),
        accessory:q.state==="confirmed"?<Check size={13}/>:undefined}))}
        value={s.key} onValueChange={v=>{if(v!==s.key&&!busy)visit(v);}}/>}
      {s.project?<span className="mst-dims">本柜 · {displaySize(dims)}</span>:s.ready&&<Button size="sm" variant="secondary" aria-expanded={sizing} disabled={busy||!!restore}
        onClick={()=>expand(!sizing)}>{inProject?"本柜 · ":fitting.draft?"试装尺寸 · ":""}{displaySize(dims)} <ChevronRight className={sizing?"mr-down":""}/></Button>}
      <span className="mr-spacer"/>
      {s.tryScope?<span className="mst-stage">{preview?"核对装配":s.project?"本柜试装":"柜型试装"}</span>:<>
      {standard&&<Button size="sm" variant="secondary" disabled={busy} onClick={standard}>PDF 试装规则</Button>}
      {roof&&s.entry.template&&openKit&&!s.project&&s.ready&&<Button size="sm" variant="secondary" disabled={busy} onClick={openKit}>总成结构</Button>}
      <div className="br-nav">
      {progress&&<small className="md-step">{progress}</small>}
      <Button variant="ghost" size="sm" aria-label="上一件" title="上一件 Alt + ←" disabled={!before||busy} onClick={()=>visit(before)}><ChevronLeft/>上一件</Button>
      <Button variant="ghost" size="sm" aria-label="下一件" title="跳过本件 Alt + →" disabled={(!after&&!progress)||busy} onClick={()=>visit(after)}>
        {progress?(after?"跳过":"跳过并返回"):"下一件"}<ChevronRight/></Button></div></>}
    </div>
    {sizing&&<Sizes s={s} dims={dims} projectSize={projectSize} change={n=>{if(!busy){size(n);pick(0);}}}/>}
    <div className="mr-split" inert={busy}>
      <TrialStage follower={driveUI?follower:undefined} chooseFollower={driveUI?chooseFollower:undefined} boardView={fitting.boardView} placement={fitting} s={s} trialData={trialData}
        moves={driveUI&&!follower?shownMoves:fitting.draft||(trialData.prior?trialData.wasLinked:linked)?{}:shownMoves}
        original={original} instance={instance} pick={pick} parameterView={usingCanopy}
        label3d={usingCanopy&&panel&&section!=="check"&&pin<0?canopy?.labels:undefined}
        pins={usingCanopy&&panel&&canopy&&(pin>=0||section==="check")?{index:pin,pick:canopy.pick}:undefined}
        adjust={!live?.sites&&showingPose&&section==="place"&&!boardView?.value&&(!linked||driveUI&&!follower)} all={all} apply={adjust}/>
      <RulePanel tab={section} select={select} locked={!!report}
        tools={driveUI?<FollowerTabs s={s} role={follower} choose={chooseFollower}/>:undefined} scroll={canopy?.scroll} meta={panel?meta:undefined}>
        {panel&&!follower&&<ProfileLink tab={section} s={s} dims={dims} disabled={dirty||busy||stale||original} open={openProfile}/>}
        {panel?<PartPanel section={section} tools={tools} panelEditor={!!placement||usingCanopy&&!s.tryScope} first={first}
          namedLocation={placement?locationName(placement):undefined}
          canopy={usingCanopy?canopy:undefined} branch={follower?driveBody:undefined}
          fields={placement||usingCanopy?fields:driveBody}
          boardView={boardView} instance={instance} pick={pick} all={all} sync={sync} parent={parent} visit={visit} orphan={orphan}
          s={s} items={data.items} dims={dims} trial={currentTrial} moves={shownMoves} edit={adjust} linked={linked}
          scopeName={currentScope} restore={restore} preview={preview}
          original={original} dirty={dirty}
          editing={showingPose&&section!=="check"} select={select} note={note} source={source}
          adjacent={adjacent&&!modified&&!s.tryScope?<Button variant="secondary" size="sm" title="仅复制位置，当前门向单独确认"
            onClick={()=>edit(adjacent.entry.active!.moves)}>试用{labels[adjacent.scope]}的位置</Button>:null}/>:
        <div className="ur-journal" ref={editor}>
          <div className="ur-head"><strong>{report?"标记问题":"规则记录"}</strong>
            <Button variant="ghost" size="sm" onClick={()=>{write(initialNote);select(section);}}><ArrowLeft/>返回</Button></div>
          {report?<div className="mr-report">
            <h4>记录问题</h4>
            <Segments label="处理方式" options={[{value:"issue",label:"需修改"},{value:"missing",label:"待补资料"}]} fullWidth
              value={report} onValueChange={value=>flag(value==="issue"?"issue":"missing")}/>
            <Textarea label="核对备注" value={note} onChange={e=>write(e.target.value)} rows={5} maxLength={600}
              placeholder="填写需核对的位置、方向或图纸"/>
            <div className="mr-tags">{["方向有误","位置有误","缺少图纸","配套件待核"].map(text=>
              <button type="button" key={text} onClick={()=>write(v=>v.includes(text)?v:[v,text].filter(Boolean).join("，").slice(0,600))}>{text}</button>)}</div>
            {modified&&<p>保留当前校正，暂不确认。</p>}
          </div>:<>
            {live&&!s.tryScope&&<div className="mr-reset"><strong>{s.entry.blocked?"暂停带入":"当前生效"} V{version}</strong>
              {(!!Object.keys(live.moves).length||!canopy&&live.profile||live.followers||live.parameters||live.placement&&!s.entry.newPanel)&&<Button variant="secondary" size="sm" onClick={()=>rollback(1,{},dims)}><RotateCcw/>回退至 V1</Button>}</div>}
            {canopy&&s.entry.parameterHistory?.map(log=><article className="mr-log" key={"draft"+log.revision}>
              <strong>参数草稿 · {log.revision}</strong><span>{displaySize(log.dims)}</span>
              <Button variant="secondary" size="sm" onClick={()=>{canopy.load(log);select("size");}}>载入试装</Button>
            </article>)}
            {!s.entry.history.length&&<div className="mr-message"><History/>还没有核对记录</div>}
            {s.entry.history.map(log=><article className="mr-log" key={log.revision}>
              <strong>{log.edition?"装配 V"+log.edition.number+(log.edition.restore?" · 恢复 V"+log.edition.restore+" 的规则":""):"核对 "+log.revision} · {log.kitCheck?"人工确认 · "+kitNames[log.kitCheck.role]:log.kitChange?"内部规则":log.profileChange?"随动与配套":log.followerChange?"锁杆规则":log.placementChange?"安装位置":log.selected?"安装规则":states[log.state]}</strong>
              <span>{({admin:"管理员",engineering:"技术岗"} as Record<string,string>)[log.actor]??log.actor} · {stamp(log.created)}</span>
              <small>{labels[s.scope]} · {displaySize(log.dims)} · {log.version?"模型 V"+log.version:"无模型"} · {log.rule?"规则 V"+log.rule:s.type}</small>
              <p>{log.profileChange?(log.edition?.profile?log.edition.profile.sizes.length+" 个随动轴 · "+log.edition.profile.links.length+" 种配套 · "+log.edition.profile.holes.length+" 组孔":"已移除随动与配套"):log.edition?.followers?log.edition.followers.slots.map(v=>{
                const c=log.edition!.followers!.settings,t=v.role==="top"?"上":"下";
                return t+"杆 "+v.code.slice(-3)+" · "+(c[`${v.role}Automatic`]===false?
                  "固定 "+c[`${v.role}Length`]+" mm":"边距 "+(c[`${v.role}Gap`]==null?"沿用原值":c[`${v.role}Gap`]+" mm"));
              }).join(" / "):log.kitCheck?"总成 V"+log.kitCheck.number:log.internalParts?log.internalParts.map(k=>kitNames[k]).join("、"):log.edition?.placement?placementText(log.edition.placement):log.selected?fieldNames(s.entry.template,log.selected)+(log.selected.includes("direction")?(log.moves[0]?.[5]===2?" · 门侧高、背侧低":" · 门侧低、背侧高"):""):(log.edition?.parameters?"安装规则 · ":"")+(summary(log.moves)||"沿用原位")}</p>{log.note&&<p>{log.note}</p>}
              {!log.matches?<small>来源已变更，仅供对照</small>:!s.tryScope&&log.edition&&log.edition.number!==version&&(!canopy&&JSON.stringify(log.edition.profile)!==JSON.stringify(live?.profile)||JSON.stringify(log.edition.followers)!==JSON.stringify(live?.followers)||JSON.stringify(log.edition.moves)!==JSON.stringify(live?.moves)||JSON.stringify(log.edition.parameters)!==JSON.stringify(live?.parameters)||JSON.stringify(log.edition.placement)!==JSON.stringify(live?.placement)||JSON.stringify(log.edition.roofKit?.rules)!==JSON.stringify(live?.roofKit?.rules))?
                <Button variant="secondary" size="sm" onClick={()=>rollback(log.edition!.number,log.moves,log.dims)}><RotateCcw/>回退至 V{log.edition.number}</Button>:!log.kitChange&&s.ready&&!live?.placement&&!log.edition?.placement&&log!==current&&
                <Button variant="secondary" size="sm" onClick={()=>{size(log.dims);pick(0);edit(log.moves);select("place");}}>载入试装</Button>}
            </article>)}
            {!s.tryScope&&!!current&&current.state!=="pending"&&!dirty&&<Button variant="secondary" size="sm" disabled={busy} onClick={()=>store("pending",false)}>
              <RotateCcw/>退回待核对</Button>}
          </>}

        </div>}
        {panel&&s.tryScope&&section==="check"&&!editingRoof&&<TrialReview trial={trial} preview={preview} project={!!s.project} subject={s}/>}
        {panel&&s.tryScope&&reference&&!preview&&!dirty&&<Button size="sm" variant="secondary" onClick={()=>edit(reference.current!.moves)}>参考左开位置</Button>}
      </RulePanel>
    </div>
    <footer className="mr-foot">
      <div className="br-tools" ref={toolsAt}/>
      <div className="br-status" role={problemText?"alert":"status"} data-warn={!!problemText||undefined}>
        {problemText||(fitting.pending?"正在切换部件…":original?"原位对照":first?"仅试装 · 未定义安装面":changed?"修改未保存":canopy?.saved?"已保存":"")}
        {(stale||canopy?.stale)&&<Button size="sm" variant="ghost" onClick={()=>guard(refresh)}>重新读取</Button>}
        {canopy?.error&&!canopy.stale&&<Button size="sm" variant="ghost" onClick={canopy.retry}>重试</Button>}
        {trial?.sheet.repair&&!fitting.draft&&fitting.start&&<Button size="sm" variant="secondary" onClick={fitting.start}>重新选面</Button>}
      </div>
      <span className="mr-spacer"/>
      {report?<><Button variant="ghost" size="sm" disabled={busy} onClick={()=>{flag(undefined);fail("");write(initialNote);}}>取消</Button>
        <Button size="sm" loading={saving===report} disabled={!canIssue||busy||stale} onClick={()=>store(report,false)}>保存记录</Button></>:
        !panel?<Button size="sm" variant="secondary" onClick={()=>select(section)}>返回编辑</Button>:
        s.tryScope&&!editingRoof&&!switched?<>{!preview&&!s.project&&<Button size="sm" variant="secondary" disabled={!canConfirm||busy||!changed} onClick={()=>store("draft",false)}>保存试装草稿</Button>}
          {preview&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>select("place")}>返回位置</Button>}
          <RuleButton help={help} busy={busy} blocked={trialBlocked} save={preview} action={()=>store("confirmed",false)}
            label={preview?s.project?"仅用于本柜":"保存为柜型规则":"查看核对"}/></>:
        <>
          {changed&&!driveDirty&&!canopy&&!switched&&!s.tryScope&&!restore&&s.ready&&<Button variant="ghost" size="sm"
            loading={saving==="draft"} disabled={busy||!canConfirm||!dirty} onClick={()=>store("draft",false)}>存草稿</Button>}
          {poseDraft&&!changed?<RuleButton help={help} busy={busy} blocked={blocked} save label="保存生效" action={commit}/>:
          <RuleActions help={help} tab={section} select={select} busy={busy} changed={changed} done={lastConfirmed&&canReview}
            undo={reset} blocked={blocked} save={commit} unavailable={unavailable}
            saveLabel={restore?"确认回退":usingCanopy&&!assigned?"保存并适用"+scopeName(s.scope):"保存生效"}
            confirm={canReview?()=>store("confirmed",false):undefined}/> }
        </>}
    </footer>
    {help.dialog}
  </section>;
}
