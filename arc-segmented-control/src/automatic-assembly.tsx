import {bomKitRows} from "./assembly-kits";
import {aeMountedPartName} from "./ae-kits";
import {useFitReview} from "./fit-review";
import {stayIds} from "./purchase-selection";
import {usePlacement,PositionTools,boxRule} from "./ae-position";
import {positionRule} from "./fitting-layout";
import {useWork} from "./ae-workflow";
import {inspectCabinet} from "./cabinet-review";
import {Millimetres} from "./assembly-inspector";
import { useEffect, useMemo, useRef, useState } from "react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {Button} from "./arc/button/button";
import {structureGroup,structureItems,isStructure} from "./assembly-structure";
import {AssemblyList,type Editor} from "./engineering-assembly-list";
import {createPortal} from "react-dom";
import {CabinetMaterialSummary} from "./cabinet-material-list";
import {materialPickTargets,materialRows} from "./cabinet-materials";
import {AssemblyExplosion} from "./assembly-explosion";
import type {AssemblySource} from "./explosion-scene";
import type {CheckInput} from "./explosion-check";
import { AlertCircle, ArrowDownUp, SlidersHorizontal, PanelRightClose, PanelRightOpen, Box, Check, ChevronLeft, ChevronDown, ChevronUp, Move, Plus, RotateCcw, Trash2 } from "lucide-react";
import {defaultFixing as emptyFixing} from "./fixing-layout";
import {ReviewStudio} from "./cabinet-review-studio";
import {StructureStudio,type ApplyStructure} from "./structure-studio";
import {CrossbarStudio,type ApplyCross} from "./crossbar-studio";
import {crossAvailable} from "./crossbar-layout";
import {FasteningStudio,type ApplyPoints} from "./fastening-studio";
import {isBox} from "./fastening-layout";
import {InnerDoorStudio,type ApplyInner} from "./inner-door-studio";
import {innerAvailable,innerJointConflicts} from "./inner-door-layout";
import {innerTravel} from "./inner-door-geometry";
import type {InnerDrive} from "./lock-playback";
import {InteriorStudio,type ApplyInside} from "./interior-studio";
import {availableInside} from "./interior-layout";
import {OutfitDetails,moveCover} from "./outfit-controls";
import {WallDirectionSwitch} from "./wall-direction";
import {FixControls,dragMount} from "./fixing-controls";
import type {Fixing} from "./fixing-layout";
import type {FixView} from "./fixing-geometry";
import { HingeControls } from "./hinge-controls";
import { hardwareRule } from "./ae-assembly-policy";
import { doorLimit, isJoint, motionIssues, moveMiddle, moveStation, type HingeSettings, type HingeView, type Angles } from "./hinge-layout";
import { LinkControls, type LinkPage, type Tuner } from "./linkage-controls";
import { panelSize, trialId, type Rule } from "./fitting-layout";
import { LockSettings, Value } from "./fitting-controls";
import { kindOf, recommended, type LockRules } from "./lock-pattern";
import type { CabinetHole } from "./engineering-api";
import { foamPath, mm, rodNote } from "./ae-linkage";
import { assemblySide, planAssembly } from "./assembly-layout";
import { useAssemblyMeshes, useFittingData } from "./fitting-data";
import { FittingStage } from "./fitting-stage";
import type { ModelContext, PriceRecord } from "./price-library-api";
import type { Panel, Sheet } from "./bom-data";
import type { MeshData, Mount, TrialItem } from "./fitting-layout";
import "./fitting-studio.css";
import "./automatic-assembly.css";
import "./linkage.css";

type Props = {
  materialHost?:HTMLDivElement|null;
  originalActive?:boolean;
  engineering?:Editor;
  reviewOpen?:boolean; onReviewClose?:(adjust?:boolean)=>void;
  sheet:Sheet; refreshing?:boolean; items?:TrialItem[]; cabinet?:MeshData; gauge?:number; change?:(panel:Panel)=>void;
  onPoints?:ApplyPoints;onPanels?:import("./panel-studio").ApplyPanels;onStructure?:ApplyStructure;onCross?:ApplyCross;onInterior?:ApplyInside;onInner?:ApplyInner;
  onOutfit?:(next:Fixing)=>void;fixingSettings?:Fixing;onFixing?:(next:Fixing,reselect?:boolean,position?:boolean)=>void;
  hingeSettings?:HingeSettings;onHinge?:(next:HingeSettings)=>void;
  lockRules?:LockRules; manualHoles?:CabinetHole[]; savedHoles?:CabinetHole[]; onLock?:(rules:LockRules)=>void;
  avoid?:()=>void;focusItem?:{id:string;index?:number}; tune?:Tuner; locateRequest?:number;selectedId?:string; onPick?:(id:string)=>void; onAdjust?:(id:string)=>void;
};

export function AutomaticAssembly({context,...props}:Props & {context?:ModelContext}) {
  const {records,status}=useFittingData({...context,model:props.sheet.spec.model},true,"picker",props.sheet.rows);
  return <AssemblyScene {...props} records={records} status={status}/>;
}

export function AssemblyScene({materialHost,originalActive,engineering,avoid,sheet,reviewOpen,onReviewClose,refreshing,records,projectCatalog=records,status,items,cabinet,gauge,change,tune,focusItem,locateRequest,selectedId,onPick,onAdjust,lockRules,manualHoles,savedHoles,onLock,hingeSettings,onHinge,fixingSettings,onFixing,onOutfit,onInterior,onInner,onCross,onStructure,onPanels,onPoints}:
  Props & {records:PriceRecord[];projectCatalog?:PriceRecord[];status?:string}) {
  const [audit,showAudit]=useState(false);
  const [id,choose]=useState("");
  const [group,asGroup]=useState(false);
  const [hover,preview]=useState<string>();
  const [mode,setMode]=useState<"normal"|"through"|"solo">("normal");
  const [focus,zoom]=useState(0);
  const locate=()=>zoom(n=>n+1);
  const [minimized,minimize]=useState(false);
  const [reverse,swap]=useState(false);
  const [panels,showPanels]=useState(false);
  const [controls,showControls]=useState<string>();
  const [floor,showFloor]=useState<number>();
  const [points,showPoints]=useState(false);
  const position=usePlacement(engineering,sheet);
  if(position.active){
    sheet=position.sheet;
    fixingSettings=position.draft?.fixingSettings;
    lockRules=position.draft?.lockRules;
    hingeSettings=position.draft?.hingeSettings;
    onFixing=fixingSettings=>position.write({fixingSettings});
    onLock=lockRules=>position.write({lockRules});
    onHinge=hingeSettings=>position.write({hingeSettings});
  }
  const fixingPoints=sheet.structurePlan?.fastening;
  const entry=sheet.structurePlan?.entry;
  const devices=sheet.structurePlan?.controls;
  const work=sheet.structurePlan?.panels;
  const [core,showCore]=useState(false);
  const [cross,showCross]=useState(false);
  const [inner,showInner]=useState(false);
  const [interior,showInterior]=useState(false);
  const [door,setDoor]=useState<boolean>();
  const [listClosed,collapse]=useState(!!engineering);
  const [detailsOpen,setDetailsOpen]=useState(false);
  // Selection reveals the material on the left. Only an explicit request opens the inspector.
  const collapsed=materialHost ? !detailsOpen : listClosed;
  useEffect(()=>{setDetailsOpen(false);},[materialHost]);
  // Keep the tree local to this cabinet, including while its inspector is hidden.
  const [openBranches,setOpenBranches]=useState<ReadonlySet<string>>(()=>new Set(["section/standard","section/optional"]));
  const [pickRequest,bumpPick]=useState(0);
  const lastReveal=useRef("");
  const [browse,setBrowse]=useState(false);
  const [fixView,setFixView]=useState<FixView>("whole");
  const [fixTune,focusFix]=useState(false);
  const editingFix=!!tune?.value&&fixTune;
  const options=tune?.value??sheet.linkage?.settings;
  const fixing=fixingSettings??(editingFix?tune?.value?.fixing:undefined)??sheet.fixingPlan?.settings??options?.fixing;
  const config=options&&{...options,fixing};
  const patchFix=onFixing??(tune&&config&&!tune.global&&(!tune.value||editingFix)
    ?(f:Fixing)=>{focusFix(true);tune.edit({...config,fixing:f});}:undefined);
  useEffect(()=>{if(!tune?.value)focusFix(false);},[!!tune?.value]);
  const hp=sheet.hingePlan;
  const [inspect,view]=useState<HingeView>("joint");
  const [angles,turn]=useState<Angles>({left:doorLimit,right:doorLimit});
  const offsets=hp && (tune?.value?{hingeTop:tune.value.hingeTop??hp.top,hingeBottom:tune.value.hingeBottom??hp.bottom}:
    hingeSettings??{hingeTop:hp.top,hingeBottom:hp.bottom,sides:hp.sides,middle:hp.middle});
  const thickness=gauge??sheet.structurePlan?.gauge.door??(hp?.axis ? 2 : cabinet?.hinge ? mm(cabinet.hinge[0]-9.1+2) : undefined);
  const plan=planAssembly(sheet,projectCatalog,items,reverse,thickness,config,lockRules,manualHoles,!!cabinet&&!onLock,offsets);
  const {spec,mounts,checks,hasRods}=plan;
  spec.braceGauge=engineering?.stock?.brace?.thickness;
  const innerLeaf=mounts.find(m=>m.inner?.kind==="leaf")?.inner;
  const innerDrive=useMemo<InnerDrive|undefined>(()=>{
    const installed=sheet.fixingPlan?.innerDoor;
    if(!engineering||spec.model!=="AE-101"||!installed||!innerLeaf)return;
    const hand=spec.hinge;
    const invalid=innerLeaf.hand!==hand?"内外门开启方向不一致，请核对内门装配":
      !installed.complete||!installed.fits?installed.issues[0]||"内门组件未装齐，请核对立柱和门板":
      innerJointConflicts(installed)[0];
    const {limit,warning}=invalid?{limit:0,warning:invalid}:innerTravel(spec,installed,
      sheet.fixingPlan?.interior,sheet.structurePlan?.fastening?.ground??undefined,sheet);
    const lock=innerLeaf.equipment?.find(k=>k.kind==="lock");
    const key=JSON.stringify([engineering.project,hand,installed.pivot,innerLeaf.item,innerLeaf.size,lock?.code,limit]);
    return {hand,pivot:installed.pivot,limit,warning,key,locked:!!lock};
  },[engineering?.project,sheet,spec.hinge,spec.model,innerLeaf?.item,innerLeaf?.hand]);
  const locks=mounts.filter(m=>m.profile==="lock"&&m.material.modelCode.startsWith("JN-MS821-"));
  const lock=locks.length===1?locks[0]:undefined;
  const [activePage,setPage]=useState<LinkPage|undefined>(tune?.start);
  const page=activePage ?? (lock||hasRods?"rods":spec.model==="AE-202"?"seal":"foam");
  const editing=!!tune?.value&&!editingFix;
  const dockName=materialHost?"装配详情":editing?"联动尺寸":"装配清单";
  const panel=panelSize(spec);
  const foam=config?.foam ? foamPath(panel.width,panel.height,config,spec.model==="AE-202") : undefined;
  const key=engineering?selectedId??id:id;
  const structure=engineering?structureItems(sheet,mounts):[];
  const structural=structure.find(r=>r.id===structureGroup(key));
  const art=work?.config.lock.kind;
  const diagram=!!art&&["MS705","MS713-C","MS830"].includes(art);
  const onDiagram=diagram&&key==="diagram";
  const ventIndex=engineering&&/^panel\/v\d+$/.test(key)?Number(key.slice(7)):-1;
  const onVent=!!work?.config.vents[ventIndex];
  const onFoam=key==="foam"||!!foam?.pair&&["foam-left","foam-right","foam-lap"].includes(key);
  const showFoam=editing?page==="foam":!!foam&&onFoam;
  const foamLabel=foam&&(foam.issue||(foam.pair?key==="foam-lap"?"纵条 "+mm(foam.pair.strip)+" mm":
    key==="foam-left"?(foam.pair.leftOpen?"左三边 ":"左圈 ")+mm(foam.length)+" mm":key==="foam-right"?(foam.pair.rightOpen?"右三边 ":"右圈 ")+mm(foam.pair.right)+" mm":
    (foam.pair.leftOpen?"左右三边 + 纵条 ":foam.pair.rightOpen?"左圈 + 右三边 + 纵条 ":"两圈 + 纵条 ")+mm(foam.pair.total)+" mm":mm(foam.length)+" mm / 扇"));
  useEffect(()=>{if(selectedId){choose(selectedId);setBrowse(false);collapse(false);}},[selectedId,locateRequest]);
  useEffect(()=>{
    if(focusItem){
      choose(trialId(focusItem.id,focusItem.index??0));
      setBrowse(false);collapse(false);setFixView("whole");
    }
  },[focusItem]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  // Engineering starts with the whole cabinet. Only an explicit pick opens its inspector.
  const selected=showFoam||onDiagram?undefined:engineering?mounts.find(m=>m.id===key):
    mounts.find(m=>m.id===(selectedId||id)) ??
    (editing ? page==="hinges"?mounts.find(m=>m.hardware==="hinge"):page==="seal"?mounts.find(m=>m.hardware==="seal"):lock : undefined) ??
    mounts.find(m=>m.profile==="box" && !m.issue) ?? mounts.find(m=>m.profile==="lock") ?? mounts[0];
  const showHinge=!!hp&&(editing?page==="hinges":isJoint(selected)&&(!group||!!engineering));
  const stays=stayIds(devices?.config.leaves);
  const isStay=(face:string)=>stays.includes(face)||!!devices?.innerGuide&&face.startsWith("stay-guide")&&stays.includes(face.replace("stay-guide","control/stop/0"));
  const stay=isStay(key);
  const linkedPart=key.startsWith("guide/")||key.startsWith("lift-kit/")||key.startsWith("control/")||key==="entry";
  const ids=structural||onVent||stay||linkedPart?[key]:onDiagram?["diagram"]:showFoam?[onFoam?key:"foam"]:!selected?[]:group?mounts.filter(m=>m.material.id===selected.material.id).map(m=>m.id):[selected.id];
  const inspection=engineering?{ids,focus,locate,hover,minimized,through:mode==="through",isolate:mode==="solo"}:undefined;
  const currentHinge=showHinge ? mounts.find(m=>m.hardware==="hinge"&&m.index===selected?.index)
    ?? mounts.find(m=>m.hardware==="hinge") : undefined;
  const motion=showHinge?motionIssues(spec,mounts,angles):new Map<string,string>();
  const hingeProblem=motion.values().next().value;
  const renderMounts=motion.size?mounts.map(m=>motion.has(m.id)?{...m,collision:true}:m):mounts;
  const lifter=key.startsWith("control/lift/")&&devices?.config.leaves[+key.split("/")[2]]?.liftR1;
  useEffect(()=>setDoor(undefined),[selected?.id,selected?.rule.side,spec.model,showFoam,lifter||stay?key:""]);
  const inside=!!lifter || key.startsWith("lift-kit/") || stay || showFoam || !!selected?.crossbar || !!selected?.inner || selected?.rule.side==="inside" && !selected.outfit && !selected.fix && selected.hardware!=="ring";
  const outfit=sheet.fixingPlan?.outfit;
  const external=!!selected?.outfit&&!!outfit&&!editing;
  const pinnedFix=!!selected?.fix?.wallSeat||!!sheet.fixingPlan?.liftingRule&&selected?.fix?.kind==="ring";
  const fixed=(external||!!selected?.fix)&&!!fixing&&!editing;
  const windowHost=external&&fixed&&!fixing?.outfit?.windows&&selected?.hardware==="cover"&&!browse&&!refreshing&&(onFixing||onOutfit)?
    mounts.find(m=>m.hardware==="base"):undefined;
  const fixProblem=mounts.find(m=>m.fix&&m.issue)?.issue;
  const pick=(key:string,multiple=false)=>{
    const m=mounts.find(m=>m.id===key);
    if(position.active&&!key){position.cancel();return;}
    if(position.active&&key!==selected?.id&&!(showHinge&&isJoint(m)))return;
    if(editingFix&&!m?.fix)return;
    if(engineering){
      minimize(false);asGroup(multiple);
      if(!key||structural&&!isStructure(key)){setMode("normal");preview(undefined);}
      if(isStructure(key))locate();
      if(key){collapse(false);bumpPick(n=>n+1);}
      if(m?.hardware==="hinge")view("cabinet");
    }
    setBrowse(false);
    choose(key); onPick?.(key);
    if(m?.outfit&&m.outfit.face!==selected?.outfit?.face)setFixView("whole");
    if(m?.hardware==="plate"&&m.fix)setFixView("split");
    else if(m?.fix&&m.fix.kind!==selected?.fix?.kind)setFixView("whole");
    if (editing && hp && isJoint(m)) setPage("hinges");
    if (editing && (m?.hardware==="seal"||m?.direction||m===lock)) setPage(m?.hardware==="seal"?"seal":"rods");
    if(key===selected?.id && (!editing||m!==lock)) setDoor(undefined);
  };
  useEffect(()=>{
    if(!engineering)return;
    const cancel=(e:KeyboardEvent)=>{
      if(originalActive||e.key!=="Escape"||e.defaultPrevented||document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]')||
        (e.target instanceof Element&&e.target.closest("input,textarea,select,[contenteditable]")))return;
      if(exploded)exitExplosion();
      else if(position.active)position.cancel();else if(fit.active)fit.exit();else pick("");
    };
    window.addEventListener("keydown",cancel);
    return ()=>window.removeEventListener("keydown",cancel);
  });
  useEffect(()=>{
    if(!engineering||refreshing||status)return;
    if(key&&!stay&&!lifter&&!structural&&!materialTargets?.has(structureGroup(key))&&!(key==="entry"&&entry?.standard)&&!workflow?.fixing?.fit&&!onDiagram&&!onVent&&!onFoam&&!key.startsWith("row/")&&!mounts.some(m=>m.id===key)){
      pick("");
    }else if(onFoam&&!foam||key.startsWith("row/")&&!sheet.rows.some(r=>"row/"+r.id===key))pick("");
    preview(undefined);
  },[sheet,refreshing,status]);
  // Picking a structural part from either side should reveal its true position
  // even when an opaque door covers it. The saved door angle is untouched.
  useEffect(()=>{
    if(!engineering||!structural||position.active)return;
    setMode(structural.through?"through":"normal");
    setDoor(undefined);minimize(false);collapse(false);
  },[structural?.id]);
  function go(next:LinkPage) {
    setBrowse(false);setPage(next);setDoor(undefined);
    choose(next==="hinges"?mounts.find(m=>m.hardware==="hinge")?.id??"":next==="rods"?lock?.id??"":next==="foam"?"foam":mounts.find(m=>m.hardware==="seal")?.id??"");
    if(!editing && config)tune?.edit({...config});
  }
  const onLift=editing && tune && config && lock && !(lock.rotation%2) && page==="rods" ? (y:number)=>{
    const clamped=Math.max(lock.h/2,Math.min(y,panel.height-lock.h/2));
    tune.edit({...config,lift:mm(Math.max(-5000,Math.min(5000,clamped-lock.y+config.lift)))});
  } : undefined;
  const updateHinge=tune?.value && config?(values:HingeSettings)=>tune.edit({...config,
    hingeTop:values.hingeTop,hingeBottom:values.hingeBottom}):onHinge;
  const shift=updateHinge && hp && offsets && showHinge ? (m:Mount,z:number)=>{
    const n=hp.count/(spec.model==="AE-202"?2:1);
    if(m.end)updateHinge(moveStation(spec,offsets,n,m.end,z));
    else if(engineering&&m.rank!=null)updateHinge(moveMiddle(spec,offsets,n,m.rank,z));
  }:undefined;
  const roots=sheet.rows.filter(r=>!r.depth);
  function appliedRule(m?:Mount) {
    if(!engineering||!m||m.issue||errors[m.material.id])return false;
    const row=roots.find(r=>r.id===m.material.id);
    return !!row&&!!hardwareRule(sheet,row);
  }
  const hingeUI=hp&&offsets?<HingeControls plan={plan} selected={currentHinge} pick={pick} gaps={offsets}
    applied={appliedRule(currentHinge)}
    layout={hp} edit={updateHinge} inspect={inspect} view={view} angles={angles} turn={turn}
    inspector={!!engineering} warning={hingeProblem} review={!!onHinge} busy={refreshing}/>:undefined;
  const trouble=(m:Mount)=>errors[m.material.id]||m.issue||m.outfit?.warning||motion.get(m.id)||rodNote(m.rod);
  const formedCount=entry?.standard&&!entry.issues.length?entry.plates.length:0;
  const stayCount=stays.length*(devices?.innerGuide?2:1);
  const lifterCount=devices?.config.leaves.filter(l=>l.lift&&l.liftR1).length??0;
  const placed=mounts.filter(m=>!m.issue&&assets[m.material.id]).length+formedCount+stayCount+lifterCount;
  const reviewCount=mounts.filter(trouble).length+checks.length+Number(!!foam?.issue);
  const loading=mounts.some(m=>!errors[m.material.id]&&!assets[m.material.id]);
  const lockSelected=!showHinge&&kindOf(selected)?selected:undefined;
  const savedLock=sheet.lockPlan?.find(g=>g.id===lockSelected?.id);
  const pair=lockSelected&&kindOf(lockSelected)==="MS813"?mounts.filter(m=>m.material.id===lockSelected.material.id):[];
  const topLock=pair.length===2&&lockSelected?.index===0;
  const lockLabelY=group&&pair.length===2?"距门顶 / 底":topLock?"距门顶":"距门底";
  const adjust=lockSelected && onLock ? (rule:Rule,confirmed?:string)=>{
    const next:LockRules={...lockRules,[lockSelected.id]:{rule,confirmed}};
    // A group edit mirrors only the dimension being changed. Never share drill confirmations.
    const other=pair.find(m=>m!==lockSelected);
    if(group&&pair.length===2&&other&&confirmed===undefined&&!position.active){
      const before=lockSelected.rule,mirror={...other.rule};
      if(rule.across!==before.across||rule.x!==before.x)Object.assign(mirror,{across:rule.across,x:rule.x});
      if(rule.vertical!==before.vertical||rule.y!==before.y){
        mirror.vertical=rule.vertical==="top"?"bottom":rule.vertical==="bottom"?"top":rule.vertical;
        mirror.y=rule.vertical==="ratio"?100-rule.y:rule.vertical==="center"?-rule.y:rule.y;
      }
      if(rule.cut!==before.cut)mirror.cut=rule.cut;
      if(rule.allowance!==before.allowance)mirror.allowance=rule.allowance;
      if(JSON.stringify(mirror)!==JSON.stringify(other.rule))next[other.id]={rule:mirror};
    }
    onLock(next);
  } : undefined;
  const lockY=lockSelected?mm(topLock?panel.height-lockSelected.y:lockSelected.y):0;
  const editLockY=adjust&&lockSelected?(value:number)=>{
    const y=topLock?panel.height-value:value;
    adjust(position.active?positionRule(spec,lockSelected,lockSelected.x,y):
      {...lockSelected.rule,vertical:topLock?"top":"bottom",y:mm(value-(lockSelected.lift??0))});
  }:undefined;
  const canMove=selected && !(sheet.structurePlan&&isBox(selected.material.code)) && !kindOf(selected) && !selected.hardware && items?.some(p=>p.id===selected.material.id) && onAdjust;
  const workflow=useWork();
  const fit=useFitReview({editor:engineering,sheet,plan,records,active:key,position,busy:!!refreshing||!!status||!!reviewOpen,pick,mode:setMode,locate,
    edit:id=>{
      if(id.startsWith("control/"))showControls(id);
      else if(id.startsWith("panel/")||id==="diagram")showPanels(true);
      else if(id==="foam"||id.startsWith("foam-"))showCore(true);
      else if(selected?.inner)showInner(true);
      else if(adjustItem)adjustItem();
      else if(selected?.hardware==="seal")showCore(true);
      else showPoints(true);
    }});
  const display=fit.previewPlan;
  const trialMounts=display?.mounts??renderMounts;
  const trialSelection=display?.mounts.find(m=>m.id===fit.previewKey)??currentHinge??selected;
  function pickReview(id:string,multiple=false){
    if(!fit.active||position.active){pick(id,multiple);return;}
    if(!id){fit.exit();return;}
    if(fit.related(id)){fit.select(id);return;}
    workflow?.track();pick(id,multiple);setMode("normal");
  }
  const sceneRef=useRef<HTMLElement>(null);
  const source=useRef<AssemblySource["current"]>(null);
  const [exploded,showExplosion]=useState<CheckInput>();
  const [sceneError,reportScene]=useState(false);
  const showing=exploded?.sheet===sheet&&!!exploded&&!!engineering&&!!source.current;
  function exitExplosion(){
    showExplosion(undefined);
    requestAnimationFrame(()=>sceneRef.current?.querySelector<HTMLButtonElement>(".ex-launch")?.focus({preventScroll:true}));
  }
  function explode(){
    const reading=source.current?.read();
    reportScene(!reading);
    if(!reading||!engineering)return;
    showExplosion({sheet,plan:{...plan,mounts:renderMounts},reading,assets,errors,paused:fit.paused,
      items,holes:manualHoles??savedHoles,locks:lockRules,foam,revision:engineering.revision,
      frozen:engineering.frozen,settings:engineering.draft,issues:workflow?.issues});
  }
  useEffect(()=>{showExplosion(undefined);},[sheet,engineering?.project]);
  const [approval,review]=useState<{sheet:Sheet;title:string;text:string;adjust:()=>void;apply:()=>void}>();
  useEffect(()=>{review(undefined);},[sheet]);
  useEffect(()=>{if(position.active&&workflow){workflow.moving(true);return ()=>workflow.moving(false);}},[position.active,workflow?.moving]);
  useEffect(()=>{
    if(!workflow||!engineering||refreshing||status||position.active)return;
    const timer=window.setTimeout(()=>{
      const notes=inspectCabinet(sheet,plan,manualHoles??savedHoles,cabinet).notes;
      workflow.report(notes,projectCatalog);fit.settle(sheet);
    },180);
    return ()=>window.clearTimeout(timer);
  },[sheet,refreshing,status,reviewOpen,projectCatalog,position.active,cabinet]);
  useEffect(()=>{
    const q=workflow?.next;
    if(!q||q.fit||refreshing||status||q.go==="board"||q.go==="audit")return;
    const plinth=outfit?.parts.find(p=>p.kind==="base"&&p.invalid&&p.issue===q.title);
    if(engineering&&plinth&&sheet.fixingPlan?.settings.outfit){
      pick("row/"+plinth.item);
      workflow?.ready();
      return;
    }
    const match=mounts.find(m=>m.id===q.target)??mounts.find(m=>q.go==="hinge"?isJoint(m):
      /吊环|壁挂|外装件|底座|防雨/.test(q.title)?!!(m.fix||m.outfit):
      /锁/.test(q.title)?m.profile==="lock":m.issue&&q.title.includes(m.issue));
    if(match){pick(match.id);zoom(n=>n+1);}
    const trigger=q.level==="待核"&&sceneRef.current?.querySelector<HTMLButtonElement>('[data-approval="'+q.go+'"]');
    if(trigger&&!trigger.disabled)trigger.click();
    else if(q.go==="panels")showPanels(true);
    else if(q.go==="core")showCore(true);
    else if(q.go==="points")showPoints(true);
    else if(q.go==="entry")showFloor(0);
    else if(q.go==="controls")showControls("whole");
    else if(q.go==="inner")showInner(true);
    else if(q.go==="interior")showInterior(true);
    else if(q.go==="cross")showCross(true);
    else if(!match)showAudit(true);
    workflow?.ready();
  },[workflow?.next,refreshing,status]);
  if ([spec.width,spec.height,spec.depth].some(v=>!Number.isFinite(v)||v<1||v>10000)) {
    return <p role="status">三维试装支持 1–10000 mm 范围内的柜体尺寸。</p>;
  }
  const canCore=sheet.structurePlan&&sheet.linkage&&!editing&&!editingFix;
  const canCross=sheet.linkage&&!editing&&!editingFix&&!!(onCross||sheet.fixingPlan?.crossbars)&&records.some(m=>crossAvailable(m,spec));
  const applyCross:ApplyCross|undefined=onCross??(onFixing?async(_entries,f,id)=>{
    onFixing(f);if(id)pick(id);
  }:undefined);
  const canInspect=sheet.linkage&&!editing&&!editingFix&&!!(onInterior||sheet.fixingPlan?.interior)&&records.some(m=>availableInside(m,spec));
  const canInner=spec.model==="AE-101"&&sheet.linkage&&!editing&&!editingFix&&
    !!(onInner||sheet.fixingPlan?.innerDoor)&&records.some(innerAvailable);
  const applyInner:ApplyInner|undefined=onInner??(onFixing&&fixing?async cfg=>onFixing({...fixing,innerDoor:cfg}):undefined);
  const applyInside:ApplyInside|undefined=onInterior??(onFixing?async(_entries,f,id)=>{
    onFixing(f);if(id)pick(id);
  }:undefined);
  const quick=!!(engineering?.draft&&selected&&(lockSelected||showHinge||selected.fix||selected.fastening&&fixingPoints));
  const moveBox=position.active&&selected?.fastening&&position.draft&&onFixing?
    (rule:Rule)=>onFixing!(boxRule(sheet,position.draft!,selected,rule)):undefined;
  const adjustItem=quick?()=>{position.write({});minimize(false);document.querySelector(".asm-content")?.scrollTo(0,0);}:selected&&engineering&&!lockSelected&&!isJoint(selected)&&!fixed&&(
    selected.inner||isBox(selected.material.code)?()=>showPoints(true):selected.interior?()=>showInterior(true):
      selected.crossbar?()=>showCross(true):canMove?()=>onAdjust!(selected.id):undefined);
  const reverseRods=!config&&hasRods&&<button type="button" className="auto-swap" title="仅切换本次试装方向" onClick={()=>{
    swap(!reverse); const rod=mounts.find(m=>m.direction); if (rod)pick(rod.id);
  }}><ArrowDownUp/>{reverse?"上长下短":"上短下长"} · 互换</button>;
  const links=((!onReviewClose&&(sheet.structurePlan||savedHoles))||canCore||canInner||canCross||engineering&&canInspect)&&<div className="inner-links">
      {!onReviewClose&&(sheet.structurePlan||savedHoles)&&<button className="inside-launch audit-launch" type="button" disabled={refreshing||editingFix} onClick={()=>showAudit(true)}>整柜检查</button>}
      {canCore&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showPanels(true)}>门板与通风</button>}
      {canCore&&<button className="inside-launch controls-launch" type="button" disabled={refreshing} onClick={()=>showControls("whole")}>门控与照明</button>}
      {canCore&&(onPoints||fixingPoints)&&<button className="inside-launch mount-launch" type="button" disabled={refreshing} onClick={()=>showPoints(true)}>内门与资料盒</button>}
      {canCore&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showFloor(0)}>底部进线</button>}
      {canCore&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showCore(true)}>基础结构</button>}
      {canCross&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showCross(true)}>1U 面板与支架</button>}
      {canInner&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showInner(true)}>内门组件</button>}
      {canInspect&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showInterior(true)}>柜内安装</button>}
    </div>;
  const separateWarning=(issue:string|undefined)=>!!issue&&!fit.choices.some(q=>q.title===issue||
    q.title.endsWith(" · "+issue)||issue.includes("与其他资料盒重叠")&&q.fit.kind==="process"&&q.title.includes("资料盒")&&q.title.endsWith("重叠"));
  const notices=<>
    {engineering&&reverseRods}
    {canCore&&fixingPoints&&separateWarning(fixingPoints.issues[0])&&<div className="fit-warning">{fixingPoints.issues[0]}</div>}
    {canCore&&fixingPoints?.pending&&onFixing&&<button type="button" className="panels-check" data-approval="points" disabled={refreshing||!!fixingPoints.issues.length}
      onClick={()=>{
        const group=fixingPoints.ground;
        const rows=fixingPoints.boxes.flatMap(b=>b.option.mode==="locate"?[]:[
          b.code+" · "+(b.points[0].face==="door_right"?"右门":spec.model==="AE-202"?"左门":"外门")+" · "+b.points.length+
          (b.option.mode==="screw"?" 孔 Ø"+b.option.bore:" 个焊点")+" · "+b.option.dx+" × "+b.option.dy+" mm"]);
        if(group&&fixingPoints.config.mark)rows.unshift("围板 6 点 · 内门接地 "+group.x+" / "+group.y+" mm，柱长 "+group.length+" mm");
        review({sheet,title:"核对固定点",text:rows.join("\n")+"\n已核对安装位置、点距和固定方式，按此出图？",
          adjust:()=>showPoints(true),apply:()=>onFixing({...fixing??emptyFixing,structure:{...sheet.structurePlan!.config,fastening:{...fixingPoints.config,approved:fixingPoints.check}}})});
      }}>核对固定点 · {fixingPoints.holes.length} 孔 / {fixingPoints.marks.length+(fixingPoints.config.mark&&fixingPoints.ground?7:0)} 焊点</button>}
    {canCore&&entry&&separateWarning(entry.issues[0])&&<div className="fit-warning">{entry.issues[0]}</div>}
    {canCore&&entry?.pending&&onFixing&&<button type="button" className="panels-check" data-approval="entry" disabled={refreshing||!!entry.issues.length}
      onClick={()=>{
        const lines=entry.plates.map((v,i)=>{
          const p=entry.config.plates[i],label=entry.plates.length===1?"底盖":i?"右板":"左板";
          return label+"净口 "+v.clearWidth+" × "+v.clearDepth+"  中心 "+v.x+" / "+v.y+
            "\n"+(p.stud?"种焊标记":"通孔 Ø"+p.bore)+" × "+v.points.length+"  孔边距 "+p.edge+"  搭边 "+p.lap+
            "\n"+v.points.map(k=>k.x+"/"+k.y).join("  ");
        });
        review({sheet,title:"核对底部进线",text:"底板 · 距左 / 距前（mm）\n"+lines.join("\n")+"\n已按实物图确认开口、固定和密封，允许本版加工？",
          adjust:()=>showFloor(0),apply:()=>onFixing({...fixing??emptyFixing,structure:{...sheet.structurePlan!.config,entry:{...entry.config,approved:entry.check}}})});
      }}>核对底板开孔 · {entry.plates.length} 块</button>}
    {canCore&&devices&&separateWarning(devices.issues[0])&&<div className="fit-warning">{devices.issues[0]}</div>}
    {canCore&&devices?.pending&&onFixing&&<button type="button" className="panels-check" data-approval="controls" disabled={refreshing||!!devices.issues.length}
      onClick={()=>{
        const text=devices.marks.map(m=>m.owner+"  "+m.x+" × "+m.y).join("\n");
        review({sheet,title:"核对顶板种焊",text:"顶板 M6×16 种焊 · 距左 × 距前（mm）\n"+text+"\n已按图确认支架规格与位置，允许本版出中心标记？顶板不开孔。",
          adjust:()=>showControls("whole"),apply:()=>onFixing({...fixing??emptyFixing,structure:{...sheet.structurePlan!.config,controls:{...devices.config,approved:devices.check}}})});
      }}>核对顶板种焊 · {devices.marks.length}</button>}
    {canCore&&work&&separateWarning(work.issues[0])&&<div className="fit-warning">{work.issues[0]}</div>}
    {canCore&&work&&work.pending.length>0&&onFixing&&<button type="button" className="panels-check" data-approval="panels" disabled={refreshing}
      onClick={()=>{
        const text=work.pending.join("、")+"\n请先对照图纸核对孔型、孔径和定位。确认本版孔组用于出图？";
        review({sheet,title:"核对图纸孔组",text:text,
          adjust:()=>showPanels(true),apply:()=>onFixing({...fixing??emptyFixing,structure:{...sheet.structurePlan!.config,panels:{...work.config,approved:work.check}}})});
      }}>核对图纸孔组 · {work.pending.length}</button>}
  </>;
  const settings=<>{position.active&&selected&&<PositionTools session={position} m={selected} spec={spec} sheet={sheet}
    ruleChange={adjust??moveBox} issue={selected.issue||savedLock?.issue||(showHinge?hp?.issue:fixProblem)}/>}
    {moveBox&&selected&&<div className="asm-distances">
      <Millimetres label="距门左边" value={mm(selected.x)} max={panel.width}
        change={x=>moveBox(positionRule(spec,selected,x,selected.y))}/>
      <Millimetres label="距门底" value={mm(selected.y)} max={panel.height}
        change={y=>moveBox(positionRule(spec,selected,selected.x,y))}/>
    </div>}
    {fixed&&!browse&&selected&&external&&outfit&&<OutfitDetails selected={selected} settings={sheet.fixingPlan!.settings} cabinetDepth={spec.depth}
      plan={outfit} edit={onFixing??onOutfit} review={!!onFixing} busy={refreshing}
      problems={sheet.fixingPlan!.issues} mounts={mounts} pick={pick}/>}
    {fixed&&!external&&!browse&&selected?.fix?.wallSeat&&sheet.fixingPlan?.wallRule&&
      <WallDirectionSwitch value={fixing?.wallDirection??sheet.fixingPlan.wallRule.direction??"vertical"}
        change={sheet.fixingPlan.wallRule.revision>=2&&engineering?.draft&&onFixing&&!position.active&&!fit.comparing&&!showing
          ?wallDirection=>onFixing!({...fixing!,wallDirection}):undefined}/>}
    {fixed&&!external&&!browse&&selected&&<FixControls selected={selected} mounts={mounts} settings={pinnedFix?sheet.fixingPlan!.settings:fixing!} trial={pinnedFix}
      edit={pinnedFix?undefined:patchFix} pick={pick} problem={fixProblem}/>}
    {showHinge&&hingeUI}
    {lockSelected && (adjust||!cabinet||savedLock) && <div className={engineering?"asm-lock-fields":"auto-lock"}>
      {engineering?<div className="asm-distances">
        <Millimetres label="距锁边" max={panel.width}
          value={mm(lockSelected.hand==="right"?lockSelected.x:panel.width-lockSelected.x)}
          change={adjust?x=>adjust(position.active?positionRule(spec,lockSelected,lockSelected.hand==="right"?x:panel.width-x,lockSelected.y):{...lockSelected.rule,across:"latch",x}):undefined}/>
        {group&&pair.length===2&&spec.model==="AE-202"&&!position.active?pair.map(m=>
          <Millimetres key={m.id} label={m.index?"距门底":"距门顶"} max={panel.height}
            value={mm(m.index?m.y:panel.height-m.y)} change={onLock?(value:number)=>onLock({...lockRules,
              [m.id]:{rule:{...m.rule,vertical:m.index?"bottom":"top",y:mm(value)}}}):undefined}/>):
          <Millimetres label={lockLabelY} max={panel.height} value={lockY} change={editLockY}/>}
      </div>:adjust&&<div className="lock-offsets">
        <div><strong>{kindOf(lockSelected)} · 定位</strong><button type="button" onClick={()=>adjust(recommended(lockSelected,spec))}>对齐锁边</button></div>
        <label>距锁边<Value label="锁中心距锁边" min={0} max={panel.width}
          value={mm(lockSelected.hand==="right"?lockSelected.x:panel.width-lockSelected.x)}
          change={x=>adjust({...lockSelected.rule,across:"latch",x})}/>mm</label>
        <label>{lockLabelY}<Value label={"锁中心"+lockLabelY} min={0} max={panel.height}
          value={lockY} change={editLockY!}/>mm</label>
      </div>}
      <LockSettings spec={spec} m={lockSelected} change={adjust} plan={savedLock} busy={refreshing} foam={config} inspector={!!engineering}
        applied={appliedRule(lockSelected)}
        confirm={adjust?token=>adjust(lockSelected.rule,token):undefined}/>
    </div>}
  </>;
  const retry=!!Object.keys(errors).length&&<button type="button" className="auto-swap" onClick={reload}><RotateCcw/>重新加载模型</button>;
  const selection={
    spec,structure,sheet,mounts,foam,fit,
    branches:{openBranches,setOpenBranches,lastReveal,pickRequest,locateRequest},
    active:showFoam&&onFoam?key:selected?.id??key,
    select:pickReview, disabled:!!refreshing||showing,
    issue:(id:string)=>checks.find(c=>c.row.id===id)?.reason||mounts.filter(m=>m.material.id===id)
      .map(m=>{const l=sheet.lockPlan?.find(g=>g.id===m.id);return trouble(m)||l?.issue||(l?.check&&!l.confirmed?"锁舌搭接待核对":undefined);}).find(Boolean)
  };
  const materials=materialHost&&!status?materialRows(selection):[];
  const materialTargets=materialHost&&!fit.active&&!position.active&&!originalActive
    ?materialPickTargets(materials,status?[]:structure):undefined;
  return <section ref={sceneRef} className="auto-shell" data-engineering={!!engineering||undefined} data-exploding={showing||undefined} aria-label="整柜自动装配" aria-busy={!!refreshing&&!adjust&&!(fixed&&onFixing)}>
    {materialHost&&status&&createPortal(<CabinetMaterialSummary sheet={sheet} message={status}/>,materialHost)}
    {showing&&<AssemblyExplosion input={exploded} connect={source.current!.explode} initialKey={key} initialGroup={group?ids:[]}
      close={exitExplosion} back={target=>{showExplosion(undefined);pick(target);setMode("normal");locate();}}/>}
    {approval&&approval.sheet===sheet&&<Dialog open onOpenChange={v=>{if(!v)review(undefined);}}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog ae-process-dialog"
        title={approval.title} closeLabel="关闭工艺核对" description="仅确认当前柜体和本版安装位置">
        <div className="ae-process-summary">{approval.text}</div>
        <div className="eng-config-dialog-actions">
          <Button size="sm" variant="ghost" type="button" onClick={()=>review(undefined)}>取消</Button>
          <Button size="sm" variant="secondary" type="button" onClick={()=>{review(undefined);approval.adjust();}}>调整位置</Button>
          <Button size="sm" variant="primary" type="button" disabled={!!refreshing||!!status}
            onClick={()=>{review(undefined);approval.apply();}}>确认本版</Button>
        </div>
      </DialogContent>
    </Dialog>}
    <div className="auto-split" data-placing={position.active||undefined} inert={!!refreshing&&!adjust&&!shift&&!(fixed&&onFixing)} data-folded={collapsed||undefined} data-tuning={editing||fixed||undefined}>
      <div className="fit-live auto-canvas">
        <FittingStage assemblySource={engineering?source:undefined} inspection={inspection} spotlight={fit.spotlight??(key==="entry"&&entry?.standard?{key,review:"entry",showMark:false}:undefined)} hiddenTrial={fit.paused} innerView={fit.inner}
          materialTargets={materialTargets}
          innerDrive={fit.active||(fixed&&fixView!=="whole")||showHinge||position.active?undefined:innerDrive}
          hideDoorButton={fit.active} spec={display?.spec??spec} cabinet={display||onFixing&&(sheet.structurePlan?.config.panels||entry)?undefined:cabinet} assets={display?{...assets,...fit.extra}:assets} mounts={fit.paused.length?trialMounts.filter(m=>!fit.paused.includes(m.id)):trialMounts} selected={trialSelection}
          windowPick={windowHost&&selected&&fixView==="whole"&&!fit.active?{
            parent:windowHost.id,turn:windowHost.editionPose?.[5]??0,apertureOnly:true,pick:side=>{
              const settings=sheet.fixingPlan!.settings,next=moveCover(settings,mounts,selected,side);
              if(next!==settings)(onFixing??onOutfit)?.(next);
            }
          }:undefined}
          fixView={fixed?fixView:undefined} viewFix={setFixView}
          onFix={!pinnedFix&&!fit.comparing&&fixed&&!external&&patchFix?dragMount(spec,fixing!,patchFix):undefined}
          onFace={face=>{
            if(fit.active)return;
            if(materialTargets){
              const target=face.startsWith("entry/")?"entry":face;
              if(materialTargets.has(target)){pick(target);return;}
              if(/^(entry|control|panel)\//.test(face))return;
            }
            if(face.startsWith("entry/")&&canCore&&!refreshing){showFloor(+face.split("/")[1]);return;}
            if(engineering&&(isStay(face)||face.startsWith("control/lift/")&&devices?.config.leaves[+face.split("/")[2]]?.liftR1)){pick(face);return;}
            if(face.startsWith("control/")&&canCore&&!refreshing){showControls(face);return;}
            if(face.startsWith("panel/")&&canCore&&!refreshing){showPanels(true);return;}
            const m=mounts.find(m=>m.fix?.face===face);if(m&&!editing)pick(m.id);
          }}
          linked={!!hp} angles={showHinge?angles:undefined} onShiftHinge={fit.comparing?undefined:shift}
          hingeView={showHinge?inspect:undefined} viewHinge={showHinge?view:undefined}
          change={fit.comparing?undefined:moveBox??adjust} manualHoles={manualHoles} lockOnly allowBox={!!moveBox&&!fit.comparing}
          linkage={config} highlightFoam={showFoam} onLift={fit.comparing?undefined:onLift} select={pickReview} open={door??inside} setOpen={setDoor} compact automatic/>
        {!fit.active&&!fixed&&!lockSelected&&!showHinge&&(refreshing||!engineering)&&
          <div className="auto-meta">{refreshing?"正在更新…":spec.model+" · "+(cabinet&&!onLock?"CAD 试装":"单台试装")}</div>}
        {showFoam&&config&&foam&&<div className="auto-caption">发泡条 R{config.radius} · {foamLabel}</div>}
        {showHinge&&<div className={"auto-caption"+(hingeProblem&&inspect==="cabinet"?" hinge-warning":"")}><span>{inspect==="holes"?(offsets?.sides==="none"?"仅定位，不开孔":offsets?.sides==="installed"?"按安装侧 · 2 × Ø5":"围板双侧预留 · 2 × Ø5"):inspect==="axis"?"轴线示意 · 销轴随视图显示":hingeProblem||"静铰链固定 · 铰链管随门"}</span></div>}
        {!fit.active&&selected&&!showHinge&&<div className="auto-caption">
          <span>{aeMountedPartName(selected.material,selected.direction)}{
            selected.crossbar?(selected.crossbar.position.support?" · 侧支承回边 "+selected.crossbar.position.support+" mm · 试装":" · 仅定位"):selected.hardware==="seal"?" · "+assemblySide(selected)+"示意":""}{selected.rod?.length?" "+selected.rod.length+" mm":""}</span>
          {selected.crossbar&&canCross&&<button type="button" className="inside-launch" onClick={()=>showCross(true)}><Move/>{applyCross?"调整位置":"查看位置"}</button>}
          {canCore&&(isBox(selected.material.code)||selected.inner)&&<button type="button" className="inside-launch" onClick={()=>showPoints(true)}><Move/>固定点</button>}
          {selected.inner&&canInner&&<button type="button" className="inside-launch" onClick={()=>showInner(true)}><Move/>试开内门</button>}
          {selected.interior&&canInspect&&<button type="button" className="inside-launch" onClick={()=>showInterior(true)}><Move/>{applyInside?"调整位置":"查看位置"}</button>}
          {canMove&&<button type="button" onClick={()=>onAdjust(selected.id)}><Move/>调整位置</button>}
        </div>}
        <button type="button" className="auto-fold" aria-label={(collapsed?"展开":"收起")+dockName}
          aria-expanded={!collapsed} title={(collapsed?"展开":"收起")+dockName}
          onClick={()=>materialHost?setDetailsOpen(v=>!v):collapse(v=>!v)}>{engineering?(collapsed?<PanelRightOpen/>:<PanelRightClose/>):collapsed?<ChevronUp/>:<ChevronDown/>}{collapsed?(materialHost?"详情":editing?"尺寸":"清单"):""}</button>
      </div>
      {!collapsed&&editing&&<LinkControls plan={plan} hinges={hingeUI} lock={lock} open={door??inside} tune={tune!} pick={pick} go={go} page={page} selected={selected}/>}
      {(!collapsed||!!engineering?.listHost)&&!editing&&engineering&&!status?<div className="auto-list asm-dock" style={collapsed?{display:"none"}:undefined}>
        <AssemblyList {...selection} detailsOnly={!!materialHost} assets={assets} cabinet={cabinet} positioning={position.active} editor={engineering} records={records}
          explosion={<><button type="button" className="ex-launch" onClick={explode}
            disabled={loading||!!refreshing||!!display||position.active||fit.comparing||fit.active}
            title={position.active||fit.active?"请先退出调整或试装对比":"逐级拆解整柜，核对配件原位和装配规则"}><Box/>爆炸视图</button>
            {sceneError&&<span role="alert">三维场景未就绪</span>}</>}
          minimized={minimized} toggle={()=>minimize(!minimized)}
          total={<>{loading?"装配中…":(placed+structure.reduce((n,r)=>n+(r.unit==="组"?0:r.count),0))+" 件"}{foam&&!foam.issue?" · 发泡条 "+(foam.pair?.leftOpen?"3 条":foam.pair?.rightOpen?"1 圈 + 2 条":foam.pair?"2 圈 + 1 条":spec.model==="AE-202"?"2 圈":"1 圈"):""}
            {!workflow&&!!reviewCount&&<span className="asm-alert-count">待核对 {reviewCount}</span>}</>}
          alignLock={adjust&&lockSelected?()=>adjust(recommended(lockSelected,spec)):undefined}
          links={links} notices={notices} settings={settings} retry={retry}
          panels={()=>showPanels(true)} group={group} hover={preview}
          locate={fit.locate} mode={mode} modeTo={setMode} linked={!!sheet.assemblyChanges?.length}
          adjust={position.active?undefined:adjustItem||undefined}/>
      </div>:!collapsed&&!editing&&<div className="auto-list">
        <div className="auto-total" role="status">
          {fixed&&!browse&&!editingFix&&!engineering?<button className="fix-back" type="button" onClick={()=>setBrowse(true)}>
            <ChevronLeft/>装配清单</button>:<strong>{status?"装配清单":loading?"装配中…":"已装配 "+placed+" 件"}</strong>}
          {!workflow&&!status&&!!reviewCount&&<span>待核对 {reviewCount} 项</span>}
          {fixed&&browse&&<button type="button" onClick={()=>setBrowse(false)}><Move/>调整位置</button>}
          {!canCore&&!canCross&&!canInner&&canInspect&&<button className="inside-launch" type="button" disabled={refreshing} onClick={()=>showInterior(true)}>柜内安装</button>}
          {change&&(!fixed||browse)&&!editingFix&&<button type="button" onClick={()=>change({type:"add"})}><Plus/>加件</button>}
        </div>
        {status?<p role="status">{status}</p>:<div className="auto-lines" key={!engineering&&fixed&&!browse?"position":"list"}>
          {links}{notices}{settings}
          {!engineering&&!editingFix&&(!fixed||browse)&&bomKitRows(sheet,roots).map(({row,pair})=>{
            const installed=pair?.parts??[row];
            const parts=mounts.filter(m=>installed.some(r=>m.material.id===r.id));
            const active=parts.find(p=>p.id===selected?.id);
            const issue=checks.find(c=>c.row&&installed.includes(c.row))?.reason || parts.map(trouble).find(Boolean);
            const next=parts[active?(active.index+1)%parts.length:0];
            const hint=active||parts[0];
            const name=pair?.kit.name??aeMountedPartName(row,hint?.direction);
            const text=pair?issue||(active?aeMountedPartName(active.material,active.direction):"整套 · 点击逐件定位"):hint?.rod ? hint.rod.length+" mm"+(issue?" · "+issue:"") :
              issue || (hint?.direction ? (hint.direction===1?"上杆":"下杆") : hint?.hardware==="seal"?(active?assemblySide(active):"中缝 · 上下各一件") :
              row.perUnit>1 ? (active?assemblySide(active)+" · "+(active.index+1)+"/"+parts.length:"点击逐件查看") :
              hint ? assemblySide(hint) : "待核对");
            return <div className="auto-row" data-active={!!active||undefined} data-issue={!!issue||undefined} key={row.id}>
              <button type="button" aria-pressed={!!active} disabled={!next} title={name+" · "+row.specification}
                onClick={()=>next&&pick(next.id)}>
                {issue?<AlertCircle/>:assets[row.id]?<Check/>:<Box/>}
                <span><b>{name}</b><small>{text}</small></span>
                <em>×{row.perUnit}{pair?" 套":""}</em>
              </button>
              {change&&!pair&&<button type="button" className="auto-remove" title="从清单移除" aria-label={"移除 "+name}
                onClick={()=>change({type:"remove",row})}><Trash2/></button>}
            </div>;
          })}
          {!engineering&&!editingFix&&(!fixed||browse)&&foam&&config&&<div className="auto-row" data-active={showFoam||undefined} data-issue={!!foam.issue||undefined}>
            <button type="button" aria-pressed={showFoam} onClick={()=>{choose("foam");setDoor(undefined);}}>
              {foam.issue?<AlertCircle/>:<Check/>}<span><b>发泡条 R{config.radius}</b><small>{foamLabel}</small></span>
              <em>×{spec.model==="AE-202"?2:1}</em></button></div>}
          {!roots.length&&!foam&&<p>当前柜体没有装配件</p>}
          {retry}
        </div>}
        {editingFix&&tune&&<div className="fix-apply">
          <button type="button" onClick={()=>tune.edit(undefined)} disabled={tune.busy}>取消</button>
          <button type="button" disabled={!!fixProblem||tune.busy} onClick={tune.apply}>应用到清单</button>
        </div>}
        {config&&tune&&(!fixed||browse)&&<button type="button" className="auto-swap"
          onClick={()=>go(showHinge?"hinges":showFoam?"foam":selected?.hardware==="seal"?"seal":hasRods||lock?"rods":spec.model==="AE-202"?"seal":"foam")}>
          <SlidersHorizontal/>联动尺寸</button>}
        {reverseRods}
        <small className="auto-info">{engineering&&mode!=="normal"?(mode==="solo"?"已隔离":"透视中")+" · Esc 退出":external?"选中部件 · 看孔或拆开核对":fixed?(patchFix?"拖动安装点 · 方向键微调":"已保存的安装位置"):showHinge?"角度仅用于试装":engineering&&!lockSelected?"双击定位 · Esc 取消选择":onLock?"拖锁定位 · 生成三维后核对":cabinet?"以本版加工面为准":"孔位试装 · 工程确认后出图"}</small>
      </div>}
    </div>
    {(reviewOpen ? !refreshing&&!editingFix&&!status : audit)&&<ReviewStudio initial={spec} records={records} sheet={sheet} plan={plan} cabinet={cabinet} manual={manualHoles} savedHoles={savedHoles}
      avoid={avoid} adjust={canCore&&(onStructure||onFixing)?key=>{
        const m=mounts.find(m=>m.id===key);
        if(["sensor","stop","lift","light"].includes(key))showControls("whole");
        else if(key==="entry")showFloor(0);
        else if(key==="panels"||key==="vent"||key==="keeper")showPanels(true);
        else if(m){
          pick(m.id);
          if(m.inner&&canInner)showInner(true);
          else if(m.profile==="box"&&(onPoints||fixingPoints))showPoints(true);
          else if(m.interior&&canInspect)showInterior(true);
          else if((m.profile==="lock"||m.direction)&&tune)go("rods");
        }
      }:undefined}
      selectPart={key=>{pick(key);setBrowse(false);}} close={onReviewClose??(()=>showAudit(false))}/>}
    {points&&<FasteningStudio initial={spec} records={records} sheet={sheet} manual={manualHoles}
      current={selected} apply={onPoints} technical={onFixing} close={()=>showPoints(false)}/>}
    {floor!=null&&<StructureStudio entry={floor} initial={spec} records={records} sheet={sheet}
      apply={onStructure} technical={onFixing} manual={manualHoles} close={()=>showFloor(undefined)}/>}
    {controls&&<StructureStudio controls device={controls} initial={spec} records={records} sheet={sheet} assembly={mounts}
      apply={onStructure} technical={onFixing} manual={manualHoles} close={()=>showControls(undefined)}/>}
    {panels&&<StructureStudio panels initialVent={onVent?ventIndex:undefined} initial={spec} records={records} sheet={sheet} assembly={mounts}
      onPanels={onPanels} technical={onFixing} manual={manualHoles} close={()=>showPanels(false)}/>}
    {core&&<StructureStudio initial={spec} records={records} sheet={sheet} assembly={mounts}
      apply={onStructure} technical={onFixing} manual={manualHoles} close={()=>showCore(false)}/>}
    {cross&&<CrossbarStudio initial={spec} records={records} sheet={sheet} current={selected} assembly={mounts}
      apply={applyCross} positionOnly={!onCross} close={()=>showCross(false)}/>}
    {inner&&<InnerDoorStudio initial={spec} records={records} sheet={sheet} current={selected} assembly={mounts}
      apply={applyInner} positionOnly={!onInner} close={()=>showInner(false)}/>}
    {interior&&<InteriorStudio initial={spec} records={records} sheet={sheet} current={selected} assembly={mounts}
      apply={applyInside} positionOnly={!onInterior} close={()=>showInterior(false)}/>}
  </section>;
}
