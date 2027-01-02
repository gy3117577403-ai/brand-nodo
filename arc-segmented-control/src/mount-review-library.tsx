import {EntryLibrary} from "./mount-entry-rule";
import {LibraryAudit} from "./mount-audit";
import {SurfaceContext,SurfaceEditor,type Selection} from "./surface-editor";
import {ProfileEditor,type ProfileStart} from "./mount-profile-editor";
import {BaseRuleEditor} from "./mount-base-rule";
import {outfitCodes} from "./outfit-layout";
import {RoofKitEditor} from "./mount-roof-kit";
import {InnerPostLibrary} from "./inner-post-library";
import {OuterDoorLibrary,StudLibrary} from "./mount-stud-rule";
import {assemblyOption,childItem,isMember,isFollower,driveOf,type Child} from "./welded-assemblies";
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowRight,Check,Flag,Maximize2,Minimize2,SearchX,ShieldCheck,X} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import Progress from "./arc/progress/progress";
import type {SortState} from "./arc/sortable-data-table/sortable-data-table";
import DirectoryTable from "./directory-table";
import {kitRows} from "./assembly-kits";
import {hingeBand,StructureIndex} from "./assembly-structure-index";
import { recent, refreshSnapshot, remember as rememberSnapshot } from "./workspace-snapshot";
import {errorText} from "./standard-config";
import {loadLibrary,subjects,states,viewRevision,isMain,labels,type ReviewCase,type RecordEntry,type Subject,type Data,type Dims} from "./mount-review";
import {materialsChanged,notifyMaterialsChanged} from "./material-events";
import {ScopeTrial} from "./scope-trial";
import type {TrialRequest,ProjectTrial} from "./mount-review";
import {ScopeEditor,type ScopeTarget,type OpenScope} from "./mount-scope";
import {MatchPreview,type MatchRequest} from "./mount-match-preview";
import {MatchDialog} from "./mount-match-dialog";
import {RuleDetail} from "./mount-review-detail";
import {partTitle} from "./part-review-data";
import type {PriceRecord} from "./price-library-api";
import {adapted,canPreviewRule,clearFilter,cleanFilter,criteria,makeDirectory,queueFor,useEvidence,canReview,
  type Filter,type Facet,type Directory,type Row} from "./mount-directory-data";
import {StateBar,Sidebar,Toolbar,type Manage} from "./mount-directory-filters";
import {DirectoryEditor,type EditTarget} from "./mount-directory-editor";
import {columns,Preview} from "./mount-directory-parts";
import "./mount-review.css";
import "./roof-review.css";
import "./part-review.css";
import "./mount-directory.css";

type Preferences={filter:Filter;folded:boolean;last:string;top:number;side:number;sort?:SortState};
const resume="nodo.mountReview.list.v4.";
function read(d:Directory):Preferences{
  const hasMatches=Object.values(d.adaptations??{}).some(r=>r.scopes.length);
  const blank={filter:{...clearFilter,status:hasMatches?"done":"todo"},folded:false,last:"",top:0,side:0};
  try{
    const v=JSON.parse(localStorage.getItem(resume+d.preferenceKey)??"null");
    if(!v||!Array.isArray(v.filter?.scopes)||!Array.isArray(v.filter?.places)||typeof v.filter.query!=="string")return blank;
    const filter=cleanFilter({...clearFilter,...v.filter},d);
    if(!hasMatches&&filter.group!=="structure")filter.status="todo";
    return {...blank,...v,filter};
  }catch{return blank;}
}

export type ReviewLaunch={locate?:boolean;pdf?:boolean;id?:string;scope?:string;dims?:Dims;project?:ProjectTrial};
type Props={open:boolean;close:()=>void;start?:ReviewLaunch};
export function MountReviewLibrary({open,close,start}:Props){
  // Project-specific trials and drawing references still need the technical editors.
  if(start?.pdf||start?.dims||start?.project)return <TechnicalReview open={open} close={close} start={start}/>;
  return <MatchDialog open={open} close={close} start={start}/>;
}
function TechnicalReview({open,close,start}:Props){
  const [data,set]=useState<Data>();
  const [error,fail]=useState("");
  const [reload,revive]=useState(0);
  const [filter,filterBy]=useState<Filter>(clearFilter);
  const [sort,sortBy]=useState<SortState>();
  const [edit,manage]=useState<EditTarget>(),[item,preview]=useState<PriceRecord>();
  const [matchRequest,inspect]=useState<MatchRequest>();
  const [reviewRoof,preferRoof]=useState("");
  const [batch,continuous]=useState(false);
  const [wide,max]=useState(false),[small,fold]=useState(false);
  const [audit,reviewAll]=useState(false);
  const [auditTarget,showSample]=useState<{key:string;dims?:Dims}>();
  const [profile,openProfile]=useState<ProfileStart>();
  const [surface,setSurface]=useState<Selection>(),[resume,rememberSeat]=useState<Selection>();
  const [inside,showInside]=useState<Child>();
  const [tree,expandTree]=useState<{query:string;value:Record<string,boolean>}>();
  const [active,focus]=useState(""),[queue,order]=useState<string[]>([]);
  const [notice,say]=useState("");
  const [busy,wait]=useState(false),[dirty,change]=useState(false);
  const [discard,ask]=useState<{run:()=>void}>();
  const [trial,tryOn]=useState<TrialRequest|undefined>(()=>start?.project?{scope:start.project.scope,project:start.project}:undefined);
  const resumeTrial=useRef("");
  const [scopeTarget,setScopeTarget]=useState<ScopeTarget>();
  const [pendingSync,sync]=useState<{message:string}>();
  const [syncError,reportSync]=useState("");
  const applied=useRef(""),epoch=useRef(0);
  const initial=useRef(start);
  const table=useRef<HTMLDivElement>(null);
  const memory=useRef({top:0,side:0,last:""});
  const again=useCallback(()=>{revive(n=>n+1);},[]);
  const editing=useRef(false);
  const paused=!!(edit||item||busy||dirty||scopeTarget||discard||trial&&!resumeTrial.current);
  const syncing=!!pendingSync&&!paused;
  editing.current=!!active||!!matchRequest||paused;
  const editScope:OpenScope=(item,trigger,review)=>{
    if(trial&&!trial.project&&!busy&&!discard&&!scopeTarget){
      setScopeTarget({item,trigger,review,trialScope:trial.scope,dirty});return;
    }
    if(!paused&&!pendingSync)setScopeTarget({item,trigger});
  };
  useLayoutEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const started=epoch.current;
    const warm=!initial.current?.project&&!initial.current?.id&&!reload?recent<Data>("mount-directory"):undefined;
    reviewAll(false);inspect(undefined);fail("");say("");ask(undefined);change(false);focus("");showInside(undefined);continuous(false);
    const initialise=(value:Data)=>{
      const prefs=read(value.directory);
      memory.current={last:prefs.last,top:prefs.top,side:prefs.side};
      filterBy(prefs.filter);fold(prefs.folded);sortBy(prefs.sort);
      set(value);
      const target=initial.current;
      if(target?.id){
        const list=subjects(value,true);
        // Price filters identify a family or a model. Project links identify an exact door.
        const match=list.find(q=>{
          if(q.item.id!==target.id)return false;
          if(target.pdf&&value.directory.roofSample?.id===target.id)return q.ready;
          const model=q.scope.split(":")[0];
          return !target.scope||q.scope===target.scope||model===target.scope||
            value.info.cabinetIndex[model]?.parent===target.scope;
        });
        if(!target.pdf&&!target.project&&!target.dims&&value.items.some(p=>p.id===target.id)){
          const best=list.find(q=>q.item.id===target.id&&canPreviewRule(value.directory,q.item,q.scope)&&
            (!target.scope||target.scope==="AE"||q.scope===target.scope||q.scope.split(":")[0]===target.scope));
          inspect({id:target.id,scope:best?.scope??match?.scope});
          initial.current=undefined;
          return;
        }
        if(match){
          const relevant=queueFor(list.filter(q=>isMain(q)===isMain(match)));
          order(relevant.map(q=>q.key));focus(match.key);
        }else say("请在价格库选择适用的 AE 柜型。");
        memory.current={last:match?.key??"",top:0,side:0};
        filterBy({...clearFilter,group:target.pdf&&value.directory.roofSample?.id===target.id?"structure":"",
          status:match&&adapted(value.directory,match.item,match.scope)?"done":"todo"});
        initial.current=undefined;
      }
    };
    if(warm)initialise(warm);else set(undefined);
    refreshSnapshot("mount-directory",loadLibrary,controller.signal).then(value=>{
      if(controller.signal.aborted||warm===value||(warm&&started!==epoch.current))return;
      if(!warm)initialise(value);
      else if(!editing.current){
        filterBy(old=>cleanFilter(old,value.directory));
        set(value);
      }
    }).catch(e=>{
      if(controller.signal.aborted||(warm&&started!==epoch.current))return;
      if(warm&&editing.current){say(errorText(e));return;}
      set(undefined);fail(errorText(e));
    });
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>{
    if(!notice)return;
    const t=setTimeout(()=>say(""),3400);return ()=>clearTimeout(t);
  },[notice]);
  const list=useMemo(()=>data?subjects(data,true):[],[data]);
  const matchItem=matchRequest&&data?.items.find(p=>p.id===matchRequest.id);
  const leaveMatch=()=>{if(busy||syncing)return;if(start?.id)close();else inspect(undefined);};
  const entry=list.find(q=>q.key===active);
  const auditDims=audit&&!inside&&entry&&auditTarget?.key===entry.key?auditTarget.dims:undefined;
  const evidence=useEvidence(list,open?filter.advanced:clearFilter.advanced,reload);
  const view=useMemo(()=>data?makeDirectory(list,data.directory,data.info,filter,evidence,sort,data.items):undefined,
    [data,list,filter,evidence,sort]);
  const see=(s:Subject,role?:Child)=>{
    say("");
    // A catalog child has its own match. Never toggle the parent in its place.
    const kit=role&&view?.rows.find(r=>r.id===s.item.id)?.kit;
    const member=kit?.find(c=>c.role===role);
    const id=member&&kit&&childItem(member,s,kit)?.id;
    const part=id&&(list.find(v=>v.item.id===id&&v.scope===s.scope)??list.find(v=>v.item.id===id));
    const target=part||s;
    memory.current.last=target.key;
    inspect({id:target.item.id,scope:target.scope,role:part?undefined:role});
  };
  const expanded=useCallback((id:string)=>(tree?.query===filter.query?tree.value[id]:undefined)??!!view?.matchesChild.has(id),[tree,filter.query,view]);
  const branch=(id:string,open:boolean)=>expandTree(old=>({query:filter.query,value:{...(old?.query===filter.query?old.value:{}),[id]:open}}));
  const [choice,pickMember]=useState<Record<string,number>>({});
  const treeRows=useMemo<Row[]>(()=>{
    const rows:Row[]=view?.rows.flatMap(row=>row.kit&&expanded(row.id)?
      [row,...row.members.map(c=>({...row,id:row.id+"/"+c.role,child:c.role,childCases:c.cases}))]:[row])??[];
    const item=(r:Row)=>r.child?r.childCases?.[0]?.item:r.p;
    // One row per kit even if a legacy confirmation covers only one seat.
    // Both positions remain accessible while repairing that confirmation.
    return kitRows(rows,item,r=>r.child?r.p.id:"catalogue",
      (a,b)=>item(a)?.kind===item(b)?.kind).map(({row,pair})=>{
      if(!pair)return row;
      const second=item(pair.parts[1])!;
      const value=choice[pair.key]??Number(second.code===filter.query.trim()||
        (pair.parts[1].childCases??pair.parts[1].cases).some(c=>c.key===memory.current.last));
      return {...pair.parts[value],displayKit:{kit:pair.kit,value,
        change:n=>pickMember(old=>({...old,[pair.key]:n}))}};
    });
  },[view,expanded,choice,filter.query]);
  const selected=queue.indexOf(active);
  const following=selected<0?undefined:queue.slice(selected+1).find(key=>{
    const candidate=list.find(q=>q.key===key);
    return candidate?.ready&&(canReview(candidate)||(["missing","issue"].includes(filter.status)&&candidate.state===filter.status));
  });
  const seat=entry&&surface&&list.find(q=>q.key===surface.key);
  const leaveSeat=()=>{rememberSeat(surface);setSurface(undefined);change(false);ask(undefined);};
  const siblings=entry?list.filter(q=>q.item.id===entry.item.id&&(!batch||queue.includes(q.key))):[];
  const go=(key="")=>{
    showSample(undefined);
    openProfile(undefined);rememberSeat(undefined);setSurface(undefined);change(false);focus(key);showInside(undefined);ask(undefined);
    if(key)memory.current.last=key;
  };
  // Material edits update the existing cases by identity, not by display order.
  // Revalidate only after editing finishes, and never switch the current door silently.
  useEffect(()=>{
    if(!open)return;
    const changed=()=>{
      epoch.current++;
      sync({message:applied.current||"物料资料已更新"});
      reportSync("");
    };
    window.addEventListener(materialsChanged,changed);
    return ()=>window.removeEventListener(materialsChanged,changed);
  },[open]);
  useEffect(()=>{
    if(!open||!pendingSync||paused||syncError)return;
    const controller=new AbortController(),ticket=epoch.current;
    refreshSnapshot("mount-directory",loadLibrary,controller.signal).then(latest=>{
      if(controller.signal.aborted||ticket!==epoch.current)return;
      const rows=subjects(latest,true),keys=new Set(rows.map(r=>r.key));
      const removed=!!active&&!keys.has(active);
      set(latest);filterBy(f=>cleanFilter(f,latest.directory));
      const returning=!!resumeTrial.current&&keys.has(resumeTrial.current);
      if(resumeTrial.current){
        const key=resumeTrial.current;
        resumeTrial.current="";
        tryOn(undefined);
        continuous(false);
        order(queueFor(rows.filter(isMain)).map(q=>q.key));go(keys.has(key)?key:"");
      }else if(removed){go();continuous(false);order([]);}
      else order(q=>q.filter(k=>keys.has(k)));
      if(!keys.has(memory.current.last))memory.current.last="";
      say(returning||matchRequest?"":pendingSync.message+(removed?"，当前规则已移出清单，历史记录已保留":""));
      sync(undefined);
    }).catch(e=>{
      if(!controller.signal.aborted&&ticket===epoch.current)reportSync(errorText(e));
    });
    return ()=>controller.abort();
  },[open,pendingSync,paused,syncError,active,trial]);
  function scopeSaved(batch:number){
    if(trial)leaveTrial();
    applied.current="适用柜型已同步 · 变更 #"+batch;
    notifyMaterialsChanged();
    applied.current="";
  }
  const guard=(action=close)=>{
    if(busy)return;
    if(dirty)ask({run:action});else action();
  };
  const visit=(key?:string)=>guard(()=>{
    if(key&&!queue.includes(key)){
      // Explicit parent/model jump gets its own local context, never a silent all-parts queue.
      continuous(false);
      order(list.filter(q=>q.item.id===list.find(x=>x.key===key)?.item.id).map(q=>q.key));
    }
    const role=isFollower(inside)&&entry&&siblings.some(q=>q.key===key&&driveOf(q))?inside:undefined;
    go(key);
    if(role)showInside(role);
  });
  const begin=(s:Subject,run=false)=>{
    if(!view)return;
    preferRoof("");
    const cases=run?view.pending:view.ordered.includes(s)?view.ordered:list.filter(r=>r.item.id===s.item.id);
    continuous(run);order(cases.map(q=>q.key));go(s.key);say("");
  };
  const openKit=(s:Subject,role:Child)=>guard(()=>{
    begin(s);showInside(role);branch(s.item.id,true);
  });
  const remember=useCallback(()=>{
    if(!data?.directory.preferenceKey)return;
    try{localStorage.setItem(resume+data.directory.preferenceKey,JSON.stringify({...memory.current,filter,folded:small,sort}));}catch{/* storage unavailable */}
  },[data?.directory.preferenceKey,filter,small,sort]);
  useEffect(()=>{
    // Keep only the last material / door key in the existing directory preference.
    if(trial?.id)memory.current.last=trial.id+"@"+trial.scope;
    remember();
  },[active,trial,remember]);
  const waiting=evidence.loading;
  useLayoutEffect(()=>{
    if(!open||matchRequest||active||!data||waiting||!table.current)return;
    const scroll=table.current.querySelector<HTMLElement>("div:has(> table)");
    const nav=table.current.closest(".md-main")?.querySelector<HTMLElement>("nav");
    if(nav)nav.scrollTop=memory.current.side;
    if(scroll)scroll.scrollTop=memory.current.top;
    const last=table.current.querySelector<HTMLButtonElement>(".md-item[data-selected] .md-name");
    if(last&&scroll){
      last.focus({preventScroll:true});
      const box=scroll.getBoundingClientRect(),item=last.getBoundingClientRect();
      if(item.top<box.top+36||item.bottom>box.bottom)scroll.scrollTop+=item.top-box.top-box.height/2;
    }
  },[open,active,matchRequest,!!data,waiting,audit]);
  function update(patch:Partial<Filter>){
    filterBy(old=>({...old,...patch}));
    const node=table.current?.querySelector<HTMLElement>("div:has(> table)");
    if(node)node.scrollTop=0;
    memory.current.top=0;memory.current.last="";
  }
  function changed(directory:Directory){
    if(!data)return;
    set({...data,directory:{...directory,preferenceKey:data.directory.preferenceKey}});
    filterBy(f=>cleanFilter(f,directory));
  }
  function savedPair(update:{coverUpdate:{id:string;log:RecordEntry};baseUpdate?:RecordEntry}){
    if(!data||!entry)return;
    const index={...data.index},scope=entry.scope;
    function append(id:string,log:RecordEntry){
      const prev=index[id][scope];
      index[id]={...index[id],[scope]:{...prev,revision:log.revision,active:log.edition,history:[log,...prev.history]}};
    }
    append(update.coverUpdate.id,update.coverUpdate.log);
    if(update.baseUpdate)append(entry.item.id,update.baseUpdate);
    const updated={...data,index};
    set(updated);rememberSnapshot("mount-directory",updated);change(false);
    notifyMaterialsChanged();
  }
  function saved(log:RecordEntry,next:boolean){
    if(!data||!entry)return;
    const {item,entry:old,scope}=entry;
    const revised={...old,blocked:log.kitChange&&!log.edition?old.blocked:log.state==="draft"?old.blocked:!log.edition&&["issue","missing","pending"].includes(log.state),revision:log.revision,active:log.edition??old.active,history:[log,...old.history].filter((e,i)=>i<30||e.matches&&(e.edition||e.confirmedRelease||e.kitCheck||e.memberCheck||e===entry.current))};
    if(log.selected){
      const draft=log.remainingDraft?{...log.remainingDraft,actor:log.actor,created:log.created,
        revision:log.revision,matches:true}:undefined;
      revised.parameterDraft=draft;
      if(draft)revised.parameterHistory=[draft,...(old.parameterHistory??[])].slice(0,10);
    }
    const updated={...data,index:{...data.index,[item.id]:{...data.index[item.id],[scope]:revised}}};
    set(updated);
    if(log.confirmedRelease||log.edition||log.kitChange||log.baseChange||entry.item.code===outfitCodes.base)rememberSnapshot("mount-directory",updated);
    change(false);
    notifyMaterialsChanged();
    if(next)go(following);
    if(log.kitChange||entry.item.code===outfitCodes.base)return;
    say(partTitle(entry.item)+" · "+(log.edition?"V"+log.edition.number+" 已生效":states[log.state])+(next&&!following?"，本轮已结束":""));
  }
  function trialDrafted(key:string,scope:string,record:ReviewCase){
    // Reflect a saved correction in the directory only for previously assigned cases.
    set(old=>!old?.index[key]?.[scope]?old:{...old,index:{...old.index,[key]:{...old.index[key], [scope]:record}}});
  }
  function switchTrial(scope:string){
    if(!trial||trial.project||scope===trial.scope)return;
    guard(()=>{change(false);say("");tryOn({...trial,scope});});
  }
  function leaveTrial(){
    if(trial?.project){close();return;}
    tryOn(undefined);change(false);ask(undefined);
  }
  function publishTrial(key:string,log:RecordEntry){
    resumeTrial.current=key;
    applied.current=(labels[trial?.scope??""]??"柜型")+"规则已保存"+(log.scopeBatch?" · 适用柜型已同步":"");
    notifyMaterialsChanged();
    applied.current="";
  }
  const settings:Manage=(kind,mode)=>manage({kind,mode});
  const props=data&&view?{data,list,view,f:filter,update,manage:settings,folded:small,fold:()=>fold(!small),refresh:again}:undefined;
  const fields=Object.keys(filter.advanced) as Facet[];
  const structureOnly=!!(view?.mountPlateRule||view?.foamRule||view?.doorStripRule||view?.doorBraceRule||view?.outerDoorRule||view?.flatEntryRule||view?.entryRule||view?.studRule||view?.earthRule||view?.innerPostRule)&&!view.rows.length;
  return <Dialog open={open} onOpenChange={v=>{if(!v){if(discard)ask(undefined);else guard();}}}>
    <DialogContent className="arc-workbench-theme fit-dialog mr-dialog" title={matchItem?partTitle(matchItem):trial?"焊接式防雨顶 · 试装":seat?partTitle(seat.item):entry?partTitle(entry.item)+(driveOf(entry)?"总成 · "+(entry.item.specification??"").replace(/配置$/,""):""):"三维装配规则"}
      data-wide={wide||undefined} closeLabel="关闭三维装配规则" onPointerDownOutside={e=>e.preventDefault()}
      onEscapeKeyDown={e=>{
        if(!discard&&e.target instanceof Element&&e.target.closest(".par-callout input,.par-studio [role=spinbutton]")){
          e.preventDefault();return;
        }
        if(matchItem&&!discard){e.preventDefault();leaveMatch();return;}
        if(audit&&!entry&&!discard&&!trial){e.preventDefault();reviewAll(false);return;}
        if(discard||busy||trial||entry){e.preventDefault();if(discard)ask(undefined);else if(trial)guard(leaveTrial);else if(seat)guard(leaveSeat);else if(profile)guard(()=>{openProfile(undefined);change(false);});else if(entry)visit();}}}>
      <button className="mr-max" type="button" aria-label={wide?"还原窗口":"最大化"} onClick={()=>max(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      {pendingSync&&syncError&&<div className="msr-sync" role="alert">
        {pendingSync.message}，读取失败。{syncError}
        <Button size="sm" variant="secondary" onClick={()=>reportSync("")}>重新读取</Button>
      </div>}
      <SurfaceContext.Provider value={data?{data,open:value=>guard(()=>{change(false);setSurface(value);})}:undefined}>
      <div className="mr-body" inert={!!discard||syncing} aria-busy={syncing}>
        {audit&&data&&<LibraryAudit hidden={!!entry} subjects={list} back={()=>reviewAll(false)} visit={(key,dims)=>{visit(key);showSample({key,dims});}}/>}
        {!data||!view||!props?<div className="mr-message" role="status">{error?<>{error}<Button onClick={again}>重新读取</Button></>:<><span className="mr-spin"/>正在读取装配规则…</>}</div>:
        matchItem&&matchRequest?<MatchPreview key={matchItem.id} item={matchItem} request={matchRequest} data={data}
          entries={list.filter(s=>s.item.id===matchItem.id)} back={leaveMatch} fromPrice={!!start?.id}
          busy={busy||syncing} wait={wait} syncMatch={notifyMaterialsChanged}
          editScope={editScope} edit={s=>{
            inspect(undefined);begin(s);
            if(data.directory.roofSample?.id===s.item.id)preferRoof(s.key);
          }}/>:
        trial?<ScopeTrial key={trial.id??"project"} editScope={editScope} selectScope={switchTrial} drafted={trialDrafted} data={data} list={list} request={trial} leave={leaveTrial} guard={guard} busy={busy}
          wait={wait} change={change} refresh={again} done={publishTrial}/>:
        entry&&profile?<ProfileEditor key={entry.key+entry.entry.revision} s={entry} start={profile} data={data}
          busy={busy} wait={wait} onDirty={change} exit={()=>guard(()=>{openProfile(undefined);change(false);})}
          saved={log=>{saved(log,false);openProfile(undefined);}}/>:
        seat&&surface?<SurfaceEditor key={seat.key+":"+seat.entry.revision} s={seat} data={data} selection={surface} back={()=>guard(leaveSeat)} undo={leaveSeat}
          save={log=>{
            if(seat.key===entry?.key)saved(log,false);else savedPair({coverUpdate:{id:seat.item.id,log}});
            if(surface.target.role&&!surface.target.role.startsWith("window/"))showInside(surface.target.role as Child);
            if(log.edition?.sites?.[surface.target.role||String(surface.target.index)])
              setSurface({...surface,face:undefined,parent:undefined,dims:log.dims});
            else leaveSeat();
          }} onDirty={change} busy={busy} wait={wait}/>:
        entry&&inside&&!isMember(inside)&&!isFollower(inside)?<RoofKitEditor key={entry.key+entry.entry.stamp} s={entry} initial={inside}
          siblings={siblings.filter(q=>q.ready&&q.scope.split(":")[0]===entry.scope.split(":")[0])}
          back={()=>visit()} parent={()=>visit(entry.key)} switchTo={(q,role)=>openKit(q,role)}
          busy={busy} wait={wait} onDirty={change} saved={log=>saved(log,false)}/>:
        entry?.ready&&entry.item.code===outfitCodes.base&&!entry.tryScope&&!entry.project&&
          entry.scope.startsWith("AE-101:")&&!entry.entry.active?.placement?
          <BaseRuleEditor auditDims={auditDims} openProfile={openProfile} key={entry.key+":"+entry.entry.stamp} s={entry} items={data.items}
            cover={assemblyOption(list,entry,"window")} resume={resume}
            savedPair={savedPair}
            member={isMember(inside)?inside:undefined} chooseMember={v=>{showInside(v);if(v)branch(entry.item.id,true);}}
            switchDoor={key=>guard(()=>{const role=inside;go(key);showInside(role);})}
            siblings={list.filter(o=>o.ready&&o.item.id===entry.item.id&&o.scope.startsWith("AE-101:"))}
            before={queue[selected-1]} after={queue[selected+1]} visit={visit} editScope={editScope}
            projectSize={entry.scope===start?.scope?start?.dims:undefined}
            busy={busy} wait={wait} onDirty={change} saved={log=>saved(log,false)}/>:
        entry?<RuleDetail pdfScope={start?.pdf&&start.id===entry.item.id?start.scope:undefined} preferPdf={filter.group==="structure"||reviewRoof===entry.key} auditDims={auditDims} openProfile={openProfile} follower={isFollower(inside)?inside:undefined} chooseFollower={role=>{showInside(role);if(role)branch(entry.item.id,true);}} resume={resume?.key===entry.key?resume:undefined} openKit={()=>openKit(entry,"lid")} key={entry.key+":"+entry.entry.stamp+":"+viewRevision(entry)} editScope={editScope} subject={entry} data={data} siblings={siblings}
          projectSize={entry.scope===start?.scope?start?.dims:undefined}
          progress={batch?(selected+1)+" / "+queue.length:undefined}
          before={queue[selected-1]} after={queue[selected+1]} advance={!!following} visit={visit} save={saved} guard={guard}
          busy={busy} wait={wait} onDirty={change} refresh={again}/>:audit?null:<section className="md-library">
          <Toolbar {...props}/>
          <div className="md-main" data-fold={small||undefined} onScrollCapture={e=>{
            if(!open)return;
            const el=e.target as HTMLElement;
            if(el.tagName==="NAV")memory.current.side=el.scrollTop;
            else if(el.querySelector(":scope > table"))memory.current.top=el.scrollTop;
            else return;
            remember();
          }}>
            <Sidebar {...props}/>
            <div className="md-results">
              {filter.group==="structure"?<StructureIndex data={data} list={list} filter={filter} begin={begin} update={update}/>:<>
              <StateBar {...props}/>
              {(!!fields.length||small&&filter.group)&&<div className="md-applied">
                {small&&filter.group&&<Button variant="secondary" size="sm" onClick={()=>update({group:""})}>
                  {data.directory.groups.find(g=>g.id===filter.group)?.name??(view.related?"关联参考":"参考模型")}<X/></Button>}
                {fields.map(k=><Button key={k} size="sm" variant="secondary" onClick={()=>{
                  const advanced={...filter.advanced};delete advanced[k];update({advanced});
                }}>{criteria[k]} · {filter.advanced[k]?"是":"否"}<X/></Button>)}
              </div>}
              {evidence.problem&&<div className="md-failure" role="alert">{evidence.problem}<Button variant="ghost" size="sm" onClick={again}>重新读取</Button></div>}
              {!!evidence.failures&&<small className="md-failure">{evidence.failures} 个试装场景需复核，暂未计入孔位或配套筛选</small>}
              {view.outerDoorRule&&<OuterDoorLibrary rule={view.outerDoorRule} scopes={filter.scopes} alone={structureOnly&&!view.doorStripRule&&!view.doorBraceRule&&!view.foamRule}/>}
              {view.doorStripRule&&<OuterDoorLibrary rule={view.doorStripRule} lockRule={data.directory.lockBraceRule}
                braceRule={data.directory.doorBraceRule} scopes={filter.scopes} alone={structureOnly&&!view.doorBraceRule&&!view.outerDoorRule&&!view.foamRule}/>}
              {view.doorBraceRule&&<OuterDoorLibrary rule={view.doorBraceRule} lockRule={data.directory.lockBraceRule} scopes={filter.scopes} alone={structureOnly&&!view.doorStripRule&&!view.outerDoorRule&&!view.foamRule}/>}
              {data.directory.hingeJointRule&&(filter.group||filter.query)&&view.ordered.some(s=>[data.directory.hingeJointRule!.fixedCode,data.directory.hingeJointRule!.tubeCode].includes(s.item.code))&&
                <details className="stud-readout">
                  <summary>动静铰链与插销 · 每扇 {data.directory.hingeJointRule.tiers.map(t=>t.single).join(" / ")} 套 · 试装待核</summary>
                  <dl>
                    {data.directory.hingeJointRule.tiers.map(t=><div key={t.single}>
                      <dt>柜高 {hingeBand(t)}</dt>
                      <dd>每扇 {t.single} 套 · 双门共 {t.double} 套</dd>
                    </div>)}
                    <div><dt>每处各 1 件</dt><dd>静铰链、动铰链管、插销</dd></div>
                    <div><dt>标配 / 可选</dt><dd>{data.directory.hingeJointRule.defaultLength} / {data.directory.hingeJointRule.alternateLength} mm</dd></div>
                    <div><dt>待核</dt><dd>{data.directory.hingeJointRule.pending.join("、")}</dd></div>
                  </dl>
                </details>}
              {view.foamRule&&<OuterDoorLibrary rule={view.foamRule} scopes={filter.scopes} alone={structureOnly&&!view.doorStripRule&&!view.outerDoorRule&&!view.doorBraceRule}/>}
              {view.innerPostRule&&<InnerPostLibrary records={data.items} rule={view.innerPostRule} scopes={filter.scopes}
                alone={structureOnly&&!view.doorStripRule&&!view.studRule&&!view.earthRule}/>}
              {view.earthRule&&<StudLibrary rule={view.earthRule} scopes={filter.scopes} alone={structureOnly&&!view.doorStripRule&&!view.studRule&&!view.innerPostRule}/>}
              {view.flatEntryRule&&<EntryLibrary key="flat" rule={view.flatEntryRule} alone={structureOnly&&!view.doorStripRule&&!view.entryRule}/>}
              {view.entryRule&&<EntryLibrary key="formed" rule={view.entryRule} alone={structureOnly&&!view.doorStripRule&&!view.flatEntryRule}/>}
              {view.mountPlateRule&&<StudLibrary rule={view.mountPlateRule} scopes={filter.scopes} alone={structureOnly&&!view.studRule&&!view.earthRule&&!view.innerPostRule}/>}
              {view.studRule&&<StudLibrary rule={view.studRule} scopes={filter.scopes} alone={structureOnly&&!view.mountPlateRule&&!view.doorStripRule&&!view.earthRule&&!view.innerPostRule}/>}
              {!structureOnly&&<div className="md-table" ref={table} onClick={e=>{
                const hit=e.target as HTMLElement;
                if(!hit.closest("button")){
                  const id=hit.closest("tr")?.querySelector<HTMLElement>("[data-item]")?.dataset.item;
                  const row=treeRows.find(x=>x.id===id);
                  if(row?.child)see(row.first,row.child);
                  else hit.closest("tr")?.querySelector<HTMLButtonElement>("button.md-name")?.click();
                }
              }}>
                {waiting?<div className="mr-message" role="status">{!evidence.problem&&<><span className="mr-spin"/>正在核对装配资料…</>}</div>:
                !view.rows.length&&!Object.values(data.directory.adaptations??{}).some(r=>r.admitted?.length)?
                  <div className="mr-message"><SearchX/>请在价格库的「适用柜型」中选择 AE 箱、单开门或双开门</div>:
                !view.rows.length&&filter.status==="done"&&!view.totals.done&&!!view.totals.todo?
                  <div className="mr-message"><SearchX/>暂无已匹配物料<Button variant="secondary" size="sm" onClick={()=>update({status:"todo"})}>查看未匹配</Button></div>:
                !view.rows.length?<div className="mr-message"><SearchX/>此筛选下暂无物料<Button variant="secondary" size="sm" onClick={()=>update({...clearFilter,status:filter.status})}>清空筛选</Button></div>:
                <DirectoryTable rows={treeRows} caption="装配规则清单" defaultSort={sort} onSortChange={sortBy}
                  top={memory.current.top} minWidth={871} locate={row=>row.cases.some(c=>c.key===memory.current.last)}
                  columns={columns(view,filter,memory.current.last,see,preview,update,r=>see(r.first),editScope,
                    {expanded,toggle:id=>branch(id,!expanded(id)),select:see})}/>}
              </div>}
              </>}
            </div>
          </div>
          <footer className="md-footer">
            {filter.group==="structure"?<><small>结构与联动按规则计数，试装记录独立于物料人工确认。</small><span className="mr-spacer"/><Button variant="secondary" onClick={()=>update(clearFilter)}>返回物料清单</Button></>:structureOnly?<><small>{view.outerDoorRule||view.doorStripRule||view.doorBraceRule||view.foamRule?"门板附件 · 基础结构":view.flatEntryRule||view.entryRule?"底部进线":"箱体焊接 · 基础结构"}</small><span className="mr-spacer"/>
              <Button variant="secondary" disabled={waiting||busy||!list.length} onClick={()=>reviewAll(true)}><ShieldCheck/>全库复核</Button>
            </>:view.related?<small>关联参考仅供比对，不计入核对进度</small>:<>
              {!!view.progress.length&&<><div className="md-progress"><ShieldCheck/><span id="mr-progress-description">人工确认组合</span>
                <b>{view.done} / {view.progress.length}</b>
                <Progress value={view.done} max={Math.max(1,view.progress.length)} aria-labelledby="mr-progress-description"/></div>
              <small>试装通过 {view.trialCount} 组　·　可核对 {view.independent} 件</small></>}
              <span className="mr-spacer"/>
              <Button variant="secondary" disabled={waiting||busy||!list.length} onClick={()=>reviewAll(true)}><ShieldCheck/>全库复核</Button>
              {(!!view.pending.length||waiting)&&<Button disabled={!view.pending.length||waiting} onClick={()=>begin(view.pending[0],true)}
                title={"按当前筛选和排序核对 "+view.pending.length+" 个场景"}>
                {waiting?"读取中":!view.pending.length?"当前无待核对项":view.done?"继续核对":"开始连续核对"}{!!view.pending.length&&<ArrowRight/>}</Button>}</>}
          </footer>
          <Preview item={item} close={()=>preview(undefined)}/>
          {edit&&<DirectoryEditor selected={edit} data={data} list={list} visible={view.ordered} change={changed} close={()=>manage(undefined)}/>}
        </section>}
      </div>
      </SurfaceContext.Provider>
      {scopeTarget&&data&&<ScopeEditor data={data} tryOn={scope=>{
        if(!trial){say("");tryOn({id:scopeTarget.item.id,scope});}
        else if(scope===trial.scope)scopeTarget.review?.();
        else switchTrial(scope);
      }} exitTrial={()=>guard(leaveTrial)} target={scopeTarget} list={list} close={()=>setScopeTarget(undefined)}
        refresh={()=>guard(()=>{if(trial)leaveTrial();reportSync("");sync({message:"已重新读取适用柜型"});})} saved={scopeSaved}/>}
      {discard&&<div className="mr-discard" role="alertdialog" aria-label="尚未保存"><div>
        <Flag/><strong>{trial&&!trial.project?"放弃"+labels[trial.scope]+"本次未保存的调整？":"放弃尚未保存的校正或备注？"}</strong>
        <Button autoFocus variant="secondary" onClick={()=>ask(undefined)}>继续编辑</Button>
        <Button variant="danger" onClick={()=>{ask(undefined);change(false);discard.run();}}>放弃修改</Button>
      </div></div>}
      <div role="status" className="mr-toast" hidden={!!matchRequest}>
        {matchRequest?null:pendingSync&&!syncError&&!resumeTrial.current?<span>{paused?"物料有更新，结束当前操作后刷新":"正在同步物料…"}</span>:
          notice&&<span><Check/>{notice}</span>}
      </div>
    </DialogContent>
  </Dialog>;
}
