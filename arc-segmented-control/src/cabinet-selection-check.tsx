import {syncCrossRemoval,trialFixings,type WallDirection} from "./fixing-layout";
import {useEffect, useMemo, useRef, useState} from "react";
import {Focus, RotateCcw, Eye, AlertTriangle} from "lucide-react";
import {planAssembly, assemblySide, type Plan} from "./assembly-layout";
import {assemblyDelta} from "./assembly-guard";
import {inspectCabinet} from "./cabinet-review";
import {useAssemblyMeshes} from "./fitting-data";
import {FittingStage} from "./fitting-stage";
import type {Sheet} from "./bom-data";
import {previewAssembly, type CabinetDraft} from "./engineering-api";
import {activeHoles} from "./hole-policy";
import {locateOnly} from "./fastening-layout";
import {loadAssemblyPrices, loadPrices, materialRequest, type MaterialCatalog, type PriceRecord, type ModelKind} from "./price-library-api";
import {installedTrialIds} from "./door-lock-policy";
import {isAE} from "./fitting-layout";
import {requireRoofRule,roofScope} from "./cabinet-roof-choice";
import {fittedRoofChange,readRoofRules,type RoofBook,type RoofRules,type RuleField} from "./cabinet-roof-rules";
import {withPreference} from "./cabinet-choice-default";
import {changeRail} from "./cabinet-rail-panel";
import {rails,railRule,snapPosition} from "./interior-layout";
import {innerCodes} from "./inner-door-layout";
import {measurePost,postMeshIssue,validatePosts} from "./inner-post-rule";
import {foamId,foamChoice,foamPatch} from "./cabinet-foam";
import {mm,trialPath} from "./ae-linkage";
import {cross} from "./crossbar-layout";
import {plateChoice,plateId,changePlate} from "./cabinet-plate";
import {changeControl,controlChoices} from "./cabinet-controls";
import {refs} from "./control-layout";
import {stripId,stripChoice,changeStrip} from "./door-strip";
import {braceId,braceChoice,changeBrace,type BraceEdit} from "./cabinet-brace";
import {isBraceStayNote,braceVariant} from "./door-brace";
import {bottomChoices,changeBottom,isBottomId,measureBottom} from "./cabinet-entry-standard";
import {adapted,loadAdaptations,replacementChoices,type Directory} from "./mount-directory-data";
import {lockOptions} from "./assembly-locks";
import {measureRoof} from "./cabinet-measure";
import {stockRecovery,restoreStock} from "./assembly-relations";
import {difference,isLock} from "./assembly-choices";
import {tubeId,pinId} from "./assembly-structure";
import {liftIds,purchasePatch,stayIds,stayPositions,type LiftSide} from "./purchase-selection";
import {useRegister,forItem} from "./assembly-register";
import {chosenProof,proof} from "./assembly-evidence";
import {materialsChanged} from "./material-management";
import {errorText} from "./standard-config";
import {syncPlinth,withBaseSize} from "./base-windows";
import {baseChoice,outfitCodes} from "./outfit-layout";
import {cabinetEntries,proposedParts,type PickProject,type CabinetEntry} from "./cabinet-selection";
import Button from "./arc/button/button";

type Catalog={registry?:Directory;foamRule?:Directory["foamRule"];doorBraceRule?:Directory["doorBraceRule"];wallRule?:Directory["wallRule"];flatEntryRule?:Directory["flatEntryRule"];entryRule?:Directory["entryRule"];records:PriceRecord[];info:MaterialCatalog;model:string;kind:ModelKind;sheet?:Sheet};
function scopedRecords(all:PriceRecord[],scoped:PriceRecord[]){
  const byId=new Map(scoped.map(r=>[r.id,r]));
  return all.map(r=>{
    const current=byId.get(r.id);
    if(current&&(current.version!==r.version||current.managementVersion!==r.managementVersion))
      throw Error("目录正在更新，请重新读取物料。");
    return current?{...r,...current,standard:r.standard}:{...r,applicable:false};
  });
}

function choicesFor(current:Catalog,d:CabinetDraft,kind:ModelKind,roofMount:PickProject["roofMount"],replaceId?:string){
    const bottom=kind==="accessory"?[...bottomChoices(current.flatEntryRule,d,replaceId),...bottomChoices(current.entryRule,d,replaceId)]:[];
    if(isBottomId(replaceId))return bottom;
    const scope=d.model==="AE-101"?d.model+":"+d.doorHinge:d.model;
    const ae=d.model==="AE-101"||d.model==="AE-202";
    const book=current.registry;
    const configuration=current.sheet?.configuration;
    if(ae&&!book?.adaptations)return [];
    // AZT.477 also has a legacy fixed-length floor placement. Keep existing
    // placements intact, but offer the matched door rule only once for new picks.
    const stripRule=book?.doorStripRule;
    const stripMaterial=ae&&stripRule&&current.records.find(r=>r.code===stripRule.code&&r.selectable&&r.version===1&&r.kind==="accessory");
    // Keep the full model inventory for dependent geometry. Only the offered
    // candidates are gated, including replacements in the detail panel.
    const records=configuration?current.records.map(p=>configuration.options[p.id]>0
      ?{...p,standard:undefined,assemblyCount:configuration.options[p.id]}:p):current.records;
    const list=cabinetEntries(records,current.info,d,replaceId,kind,current.sheet,roofMount,current.wallRule)
      .filter(e=>{
        if(e.installed)return true;
        if(stripMaterial&&e.p.id===stripMaterial.id)return false;
        const recovery=!replaceId&&current.sheet&&stockRecovery(current.sheet,d,e.p);
        if(recovery){
          e.recovery=recovery;
          e.state="可试装";
          e.reason="";
          e.hint="恢复本柜标配";
          return true;
        }
        if(configuration&&!configuration.options[e.p.id]&&!e.joint&&!e.roofMount&&
          !(configuration.replaceable&&isLock(e.p.code)))return false;
        return !ae||adapted(book!,e.p,scope)&&!book!.adaptations![e.p.id].linked;
      });
    const seed=(e:CabinetEntry)=>withPreference(e,book,scope,current.records);
    if(ae){controlChoices(list,d,current.sheet,book!,scope,current.records,replaceId);list.forEach(seed);}
    const index=list.findIndex(e=>e.category===bottom[0]?.category);
    list.splice(index<0?list.length:index,0,...bottom);
    const foam=kind==="accessory"&&(!configuration||configuration.processes.some(p=>!p.inner))&&foamChoice(current.foamRule,d,replaceId);
    if(replaceId===tubeId)return list.filter(e=>!!e.joint);
    if(replaceId===foamId)return foam?[foam]:[];
    if(foam)list.splice(Math.max(0,list.findIndex(e=>e.category===foam.category)),0,foam);
    const plate=kind==="accessory"&&plateChoice(d,current.sheet?.structurePlan,replaceId);
    if(plate)seed(plate);
    if(replaceId===plateId)return plate?[plate]:[];
    if(plate){
      const old=list.findIndex(e=>e.p.code==="JN-ATT-002"&&!e.installed);
      if(old>=0)list.splice(old,1);
      list.unshift(plate);
    }
    const hasStrips=d.fixingSettings?.structure?.panels?.strips??current.sheet?.structurePlan?.panels?.config.strips;
    const offerStrip=!ae||!!hasStrips||stripMaterial&&adapted(book!,stripMaterial,scope)&&
      (!configuration||!!configuration.options[stripMaterial.id]);
    const strip=kind==="accessory"&&offerStrip&&stripChoice(stripRule,current.records,d,replaceId,current.sheet);
    if(strip)seed(strip);
    if(replaceId===stripId)return strip?[strip]:[];
    if(strip)list.splice(Math.max(0,list.findIndex(e=>e.category===strip.category)),0,strip);
    const brace=kind==="accessory"&&braceChoice(current.doorBraceRule,d,replaceId,current.sheet);
    if(replaceId===braceId)return brace?[brace]:[];
    if(brace)list.splice(Math.max(0,list.findIndex(e=>e.category===brace.category)),0,brace);
    return list;
}

// The sidebar reads both material sources, but reuses the active draft's BOM.
// Changes to dimensions, door hand and selections need no new catalog request.
export function useStructureChoices(source?:PickProject,sheet?:Sheet){
  const [catalog,setCatalog]=useState<Catalog>();
  const [error,fail]=useState("");
  const [attempt,setAttempt]=useState(0);
  const draft=source?.draft,model=draft?.model,roofMount=source?.roofMount;
  const installed=JSON.stringify(installedTrialIds(draft?.parts));
  const retry=()=>setAttempt(n=>n+1);
  useEffect(()=>{
    if(!model)return;
    const ac=new AbortController(),signal=ac.signal;
    window.addEventListener(materialsChanged,retry);
    fail("");
    const load=async(kind:ModelKind)=>{
      const [all,scoped]=await Promise.all([
        isAE(model)?loadAssemblyPrices(kind,signal,JSON.parse(installed)):loadPrices(kind,undefined,signal),
        loadPrices(kind,{model},signal)]);
      return {info:all.materialCatalog,records:scopedRecords(all.items,scoped.items)};
    };
    Promise.all([load("accessory"),load("auxiliary"),loadAdaptations(signal)])
      .then(([made,bought,registry])=>{
        if(signal.aborted)return;
        if(!made.info)throw Error("柜型目录未加载");
        if((model==="AE-101"||model==="AE-202")&&!registry.adaptations)throw Error("未取得适配记录，请重新读取。");
        setCatalog({model,kind:"accessory",registry,info:made.info,foamRule:registry.foamRule,doorBraceRule:registry.doorBraceRule,
          records:[...made.records,...bought.records]});
      }).catch(e=>{if(!signal.aborted){setCatalog(undefined);fail(errorText(e));}});
    return ()=>{ac.abort();window.removeEventListener(materialsChanged,retry);};
  },[model,attempt,installed]);
  const entries=useMemo(()=>{
    if(!draft||!catalog||catalog.model!==draft.model||!sheet||sheet.spec.model!==draft.model)return [];
    const rules=roofMount?catalog.registry:undefined;
    const current={...catalog,sheet,wallRule:rules?.wallRule,entryRule:rules?.entryRule,flatEntryRule:rules?.flatEntryRule};
    return [...choicesFor(current,draft,"accessory",roofMount),...choicesFor(current,draft,"auxiliary",roofMount)];
  },[catalog,sheet,draft,roofMount]);
  const lockVariants=useMemo(()=>{
    if(!model||!sheet?.structurePlan||sheet.spec.model!==model||catalog?.model!==model||!catalog.registry)return [];
    const scope=model==="AE-101"?model+":"+draft?.doorHinge:model;
    return lockOptions(sheet,replacementChoices(catalog.records,scope,catalog.registry));
  },[catalog,sheet,model,draft?.doorHinge]);
  return {entries,lockVariants,structure:catalog?.info.structure,records:catalog?.model===model?catalog?.records:undefined,error,retry,loading:!!model&&!error&&(catalog?.model!==model||!sheet)};
}

export function useCabinetDirectory({draft:d,project,roofMount}:PickProject,kind:ModelKind,visible:boolean,replaceId?:string) {
  const purchase=kind==="auxiliary"?d:undefined;
  const preview=purchase??(d.model==="AE-101"||d.model==="AE-202"?d:undefined);
  const [catalog,setCatalog]=useState<Catalog>();
  const [error,fail]=useState("");
  const [attempt,setAttempt]=useState(0);
  const retry=()=>setAttempt(v=>v+1);
  useEffect(()=>{
    if(!visible)return;
    window.addEventListener(materialsChanged,retry);
    window.addEventListener("focus",retry);
    return ()=>{window.removeEventListener(materialsChanged,retry);window.removeEventListener("focus",retry);};
  },[visible]);
  useEffect(()=>{
    if(!visible)return;
    const ac=new AbortController(),signal=ac.signal;
    fail("");
    // The picker response deliberately omits read-only assembly children. Keep those
    // in the full catalog, but only offer a real candidate returned for this project.
    const scope={model:d.model};
    const other=kind==="auxiliary"?"accessory":"auxiliary";
    const ae=isAE(d.model),installed=installedTrialIds(d.parts);
    Promise.all([ae?loadAssemblyPrices(kind,signal,installed):loadPrices(kind,undefined,signal),loadPrices(kind,scope,signal),
      ae?loadAssemblyPrices(other,signal,installed,purchase&&d.model==="AE-202"?undefined:scope):loadPrices(other,scope,signal),
      preview?previewAssembly(project,preview,signal):undefined,
      (roofMount||d.model==="AE-101"||d.model==="AE-202")?loadAdaptations(signal):undefined])
      .then(([all,scoped,related,sheet,registry])=>{
        if(signal.aborted)return;
        if(!all.materialCatalog)throw Error("未读取到柜型目录，请重新读取。");
        if((d.model==="AE-101"||d.model==="AE-202")&&!registry?.adaptations)throw Error("未取得适配记录，请重新读取。");
        const material=scopedRecords(all.items,scoped.items);
        const next={registry,foamRule:registry?.foamRule,doorBraceRule:registry?.doorBraceRule,wallRule:roofMount?registry?.wallRule:undefined,flatEntryRule:roofMount?registry?.flatEntryRule:undefined,entryRule:roofMount?registry?.entryRule:undefined,model:d.model,kind,sheet,info:all.materialCatalog,records:[...material,...related.items]};
        setCatalog(old=>old && JSON.stringify(next)===JSON.stringify(old)?old:next);
      }).catch(e=>{if(!signal.aborted){setCatalog(undefined);fail(errorText(e));}});
    return ()=>ac.abort();
  },[d.model,kind,preview,project,attempt,visible,roofMount]);
  const current=catalog?.model===d.model&&catalog.kind===kind?catalog:undefined;
  const entries=useMemo(()=>{
    if(!current)return [];
    return choicesFor(current,d,kind,roofMount,replaceId);
  },[current,d,replaceId,kind,roofMount]);
  const {book,failed,reload}=useRegister(current?.records,current?.info,visible,current?.registry);
  const annotated=useMemo(()=>{
    const scope=d.model==="AE-101"?d.model+":"+d.doorHinge:d.model;
    return entries.map(e=>{
      const sets=book?.rows.get(e.p.id);
      const saved=sets?.get(scope)??sets?.get("reference")??(sets?proof("undefined"):forItem(book,e.p,d.model));
      const value=chosenProof(e,scope,saved,book?.directory.roofSample);
      return {...e,proof:!book&&!failed&&!e.plate&&!e.strip&&!e.brace&&!e.foam&&!e.bottom?proof("unknown","","…"):value};
    });
  },[entries,book,failed,d.model,d.doorHinge]);
  return {entries,annotated,failed,reload,records:current?.records,previous:current?.sheet,sheet:purchase?current?.sheet:undefined,error,retry};
}

export type Change = Partial<CabinetDraft>;
export type TestInput={liftSide?:LiftSide;stayPoints?:string[];plateEdit?:import("./structure-layout").Core;stripRows?:number[][];wallDirection?:WallDirection;jointTube?:25|21.2|"auto";restoreFoam?:boolean;braceEdit?:BraceEdit;spaceOnly?:boolean;postDraft?:CabinetDraft["fixingSettings"];entry:CabinetEntry;qty:number;replaceId?:string;records:PriceRecord[];source:PickProject;previous?:Sheet;baseline?:Sheet};
type Result={swing?:{limit:number;warning:string};change:Change;sheet:Sheet;plan:Plan;problems:string[];advice:string[];conflicts:string[];roof?:RoofRules};
export function inspectSelection(sheet:Sheet & {trialIssues?:string[]},after:CabinetDraft,change:Change,input:TestInput):Result {
  const {entry:{p},qty,records}=input;
  const manual=activeHoles(after);
  const plan=planAssembly(sheet,records,after.parts,false,sheet.structurePlan?.gauge.door,
    sheet.linkage?.settings,after.lockRules,manual,false,after.hingeSettings);
  plan.spec.braceGauge=braceVariant(sheet.structurePlan?.panels?.config.braceVariant)?.thickness??after.sheetStock.brace?.thickness;
  const rail=!!rails[p.code];
  const railParts=rail?sheet.fixingPlan?.interior?.parts.filter(k=>k.item===p.id)??[]:[];
  const expectedCount=qty+railParts.filter(k=>k.linked).length;
  const installed=plan.mounts.filter(m=>input.entry.joint?m.hardware==="hinge":m.material.id===p.id);
  if(input.spaceOnly)return {sheet,plan,change:{},problems:[],conflicts:[],advice:[]};
  const {notes,swing}=inspectCabinet(sheet,plan,manual);
  const previous=input.previous??input.baseline;
  const delta=assemblyDelta(previous,input.source.draft,sheet,after,records,notes);
  const problems=new Set<string>(sheet.trialIssues);
  const hinges=sheet.hingePlan;
  const tubeOver=input.baseline && hinges && hinges.tubeCount>hinges.count;
  if(tubeOver)problems.add("本柜有 "+hinges.tubeCount+" 件铰链管，铰链只剩 "+hinges.count+" 件。请先减少铰链管用量。");
  const conflicts=new Set<string>();
  function pointTo(...ids:(string|undefined)[]){
    for(const id of ids)if(id && plan.mounts.some(m=>m.id===id))conflicts.add(id);
  }
  const advice=new Set<string>();
  if(input.entry.brace||input.entry.stay)for(const note of sheet.structurePlan?.controls?.notes??[])
    if(isBraceStayNote(note))advice.add(note);
  if(input.baseline){
    for(const warning of sheet.warnings??[]){
      if(!tubeOver || warning!==hinges.issue)problems.add(warning);
    }
    if(sheet.hingePlan?.issue&&!tubeOver)problems.add(sheet.hingePlan.issue);
    if(isLock(p.code)){
      if(p.code==="30102000002"&&after.model==="AE-202")
        advice.add("右主动门锁舌搭接逐把待核，未确认不开孔。");
      for(const l of sheet.lockPlan??[]){
        if(l.issue)problems.add(l.issue);
        if(l.check&&!l.confirmed)advice.add("右主动门锁舌搭接逐把待核，未确认不开孔。");
      }
      for(const reason of sheet.structurePlan?.panels?.issues??[])problems.add(reason);
      if(sheet.structurePlan?.panels?.pending.length)advice.add("门板孔组待技术核对。");
      if(Object.keys(input.source.draft.lockRules??{}).length)advice.add("换锁将重算锁位和自动孔，请复核原手动定位。");
    }
    if(!input.entry.joint&&p.code==="30209000002"&&!sheet.hingePlan?.confirmed)advice.add("请核对 25 mm 铰链管与焊接凸点的贴合。");
  }
  if(locateOnly(p.code,p.version??0)){
    advice.add("原图四点定位，固定方式和紧固件待核。暂不生成门板孔、焊点和紧固件。");
  }else if(installed.some(m=>m.fastening?.mode==="locate")){
    advice.add("资料盒当前仅定位，请在整柜中核对固定方式。");
  }
  // A sales handoff also lists the structural kit in the BOM. Only a second loose model duplicates it.
  const selected=sheet.rows.find(r=>r.id===p.id&&!r.depth&&!r.assemblyRole);
  if(input.entry.wall){
    const {rule,part}=input.entry.wall, fix=sheet.fixingPlan;
    const pts=fix?.stations.filter(v=>v.kind==="wall")??[];
    if(fix?.wallRule?.code!==part.code||fix.wallRule.revision!==rule.revision||pts.length!==rule.quantity||
      rule.revision>=2&&fix.wallRule.direction!==(input.wallDirection??rule.defaultDirection)||
      pts.some(at=>at.source!=="native"||at.issue||at.diameter!==rule.bore||at.wallSeat?.gap!==part.gap||
        Math.min(at.x,sheet.spec.width-at.x)!==rule.edge||Math.min(at.z,sheet.spec.height-at.z)!==rule.edge))
      problems.add("请核对背板四角原孔、挂耳型号和离墙距离。");
    if(fix?.wallRule)advice.add(fix.wallRule.pending.join("、")+"待核。");
  }
  if(input.entry.wall||input.entry.roofMount||sheet.fixingPlan?.wallRule)
    for(const message of sheet.fixingPlan?.issues??[])problems.add(message);
  if(input.entry.lift){
    const r=input.entry.lift, fix=sheet.fixingPlan;
    const pts=fix?.stations.filter(v=>v.kind==="ring")??[];
    const pair=plan.mounts.filter(m=>m.hardware==="plate");
    const d=sheet.spec.depth;
    const corners=r.quantity===4;
    if(!fix?.liftingRule||JSON.stringify(fix.liftingRule)!==JSON.stringify(r)||pts.length!==r.quantity||
      pair.length!==r.quantity||pts.some((p,i)=>p.issue||p.diameter!==r.bore||
        Math.abs(p.x-(i%2?sheet.spec.width-r.side:r.side))>.01||
        Math.abs(p.y-(corners?(i<2?r.side:d-r.side):(d+r.frontAllowance)/2))>.01||
        !pair.some(m=>m.fix?.x===p.x&&m.fix?.y===p.y)||!["new","manual"].includes(p.source)))
      problems.add("请核对吊环版次、试装孔和加强板同轴位置。");
    advice.add(r.pending.join("、")+"待核。");
  }
  if(input.entry.control){
    const c=sheet.structurePlan?.controls;
    const count=(code:string)=>c?.kits.find(k=>k.code===code&&k.modelVersion===1)?.perUnit??0;
    const sensors=c?.config.leaves.filter(q=>q.sensor)??[];
    const seats=sensors.filter(q=>!q.fit||q.fit==="jp").length;
    const light=c?.config.light;
    if(!c||selected||installed.length||count(p.code)!==qty||count(refs.bracket)!==seats||
      count(refs.sensor)!==sensors.length||count(refs.holder)!==Number(light?.enabled&&light.mount==="weld"&&!c.support?.reuse))
      problems.add("请核对门控与照明的安装数量和配套支架。");
    for(const reason of [...c?.issues??[],...sheet.fixingPlan?.issues??[]])problems.add(reason);
    if(c?.pending)advice.add("顶板固定点待核。");
  }else if(input.entry.lifter){
    const r=input.entry.lifter,core=sheet.structurePlan,c=core?.controls;
    const ids=liftIds(after,input.liftSide??"both");
    const kits=c?.kits.filter(k=>k.name===r.name);
    if(!c||sheet.liftRule?.revision!==r.revision||selected||installed.length||ids.length!==qty||
       c.config.leaves.filter(v=>v.lift&&v.liftR1).length!==qty||c.config.leaves.some((v,i)=>
         v.lift!==ids.includes("control/lift/"+i)||v.lift&&(!v.liftR1||v.liftX!==r.edge||v.rise!==r.bottom))||
       kits?.length!==1||kits[0].perUnit!==qty)
      problems.add("门提升器版次、孔位或用量与安装门扇不符。");
    for(const text of [...core?.issues??[],...c?.issues??[],...sheet.fixingPlan?.issues??[]])problems.add(text);
    advice.add(r.review.join("、")+"待核。");
  }else if(input.entry.stay){
    const r=input.entry.stay,core=sheet.structurePlan,c=core?.controls;
    const parts=c?.kits.filter(k=>k.name===(c.innerGuide?.link??r.name));
    const ids=stayIds(c?.config.leaves),expected=input.stayPoints??stayPositions(after.model==="AE-202").filter(p=>p.end==="top").map(p=>p.id);
    if(c?.innerGuide&&(!sheet.fixingPlan?.innerDoor?.complete||
       c.kits.filter(k=>k.name===c.innerGuide?.name&&k.perUnit===qty).length!==1||c.kits.some(k=>k.name===r.name)))
      problems.add("请核对内门与低矮导向座的联动用量。");
    if(!c||sheet.stayRule?.revision!==r.revision||selected||installed.length||
       ids.length!==qty||expected.length!==qty||ids.some(id=>!expected.includes(id))||
       c.config.leaves.some((v,i)=>v.stopR1&&(!v.stop||v.angle!==r.angle||c.leaves[i]?.limit!==r.angle))||
       parts?.length!==1||parts[0].perUnit!==qty)
      problems.add("门限位器版次、限位角度或套数与门扇不符。");
    for(const reason of [...core?.issues??[],...c?.issues??[],...sheet.fixingPlan?.issues??[]])problems.add(reason);
    advice.add(r.pending.join("、")+"待核，不自动开孔。");
  }else if(input.entry.joint){
    const joint=hinges?.joint;
    const expected=input.jointTube==="auto"?input.entry.joint.rule.defaultLength:input.jointTube;
    if(!joint||selected||joint.length!==expected||joint.manual!==(input.jointTube!=="auto")||
       hinges.count!==qty||installed.some(m=>m.tubeLength!==expected||!m.joint))
      problems.add("动静铰链、插销与本柜用量不一致。");
  }else if(input.entry.foam){
    const {rule,count}=input.entry.foam,route=sheet.linkage?.foam,cfg=sheet.linkage?.settings;
    const dual=sheet.spec.model==="AE-202";
    const calc=trialPath(dual?(sheet.spec.width-10)/2:sheet.spec.width-5,sheet.spec.height-6,rule,dual);
    const openRuns=Number(!!calc.pair?.leftOpen)+Number(!!calc.pair?.rightOpen);
    if(!cfg?.foam||!cfg.foamRule||cfg.foamRule.revision!==rule.revision||cfg.foamRule.family!==rule.family||
      !route||route.issue||route.loops!==count-openRuns||
      (route.openRuns??0)!==openRuns||qty!==count||!!route.manual===!!input.restoreFoam||
      (calc.pair?cfg.foamRule.meeting?.revision!==rule.meeting?.revision||
        !route.left||!route.right||!route.strip||Math.abs(route.left-calc.length)>.0051||
        Math.abs(route.right-calc.pair.right)>.0051||Math.abs(route.strip-calc.pair.strip)>.0051:
        !route.perDoor||Math.abs(route.perDoor-calc.length)>.0051||route.strip!=null)||
      !route.perUnit||Math.abs(route.perUnit-(calc.pair?.total??count*calc.length))>.0051||
      calc.issue||selected||installed.length)
      problems.add(route?.issue||calc.issue||"密封条的版次、轨迹或用量已变化，请重新试装。");
    for(const reason of sheet.structurePlan?.panels?.issues??[])if(reason.includes("密封"))problems.add(reason);
    if(calc.pair)for(const lock of sheet.lockPlan??[])if(lock.issue?.includes("密封"))problems.add(lock.kind+" · "+lock.issue);
  }else if(input.entry.plate){
    const core=sheet.structurePlan;
    if(!core||core.mountPlateRule?.revision!==input.entry.plate.rule.revision||selected||installed.length||
      core.config.mounting?.edition!==input.plateEdit?.mounting?.edition||!core.studs.length)
      problems.add("安装板与本柜焊点未同步，请重新读取规则。");
    for(const issue of core?.issues??[])problems.add(issue);
  }else if(input.entry.strip){
    const core=sheet.structurePlan,panels=core?.panels,v=panels?.strips,rule=input.entry.strip.rule;
    const rows=input.stripRows??input.entry.strip.rows;
    if(qty&&(!core?.doorStripRule||core.doorStripRule.revision!==rule.revision||
       !v||v.perUnit!==qty||v.revision!==rule.revision||Math.abs(v.span+2*rule.end-v.length)>.001||
       JSON.stringify(panels?.config.strips?.rows)!==JSON.stringify(rows))||!qty&&v||selected||installed.length)
      problems.add("安装条版次、位置或用量与本柜不符，请重新选配。");
    for(const reason of [...panels?.issues??[],...core?.controls?.issues??[],...core?.fastening?.issues??[]])problems.add(reason);
  }else if(input.entry.brace){
    const core=sheet.structurePlan,panels=core?.panels,b=panels?.brace,rule=input.entry.brace.rule;
    const next=after.fixingSettings?.structure?.panels;
    const v=braceVariant(next?.braceVariant);
    const expected=input.braceEdit?.position??input.entry.brace.position;
    if(!core?.doorBraceRule||core.doorBraceRule.revision!==rule.revision||!panels||!b||
       b.perUnit!==qty||b.inset!==expected.inset||b.end!==expected.end||expected.seam!=null&&b.seam!==expected.seam||
       panels.config.braceRevision!==next?.braceRevision||panels.config.braceVariant!==next?.braceVariant||
       v&&(b.length!==v.length||b.count!==v.count||b.first!==v.first||b.endBore!==v.endBore)||selected||installed.length)
      problems.add("弯角件版次、位置或数量与门板不符，请重新试装。");
    for(const reason of [...panels?.issues??[],...core?.fastening?.issues??[],...core?.controls?.issues??[]])problems.add(reason);
    for(const lock of sheet.lockPlan??[])if(lock.issue)problems.add(lock.kind+" · "+lock.issue.replace("门内加强件","弯角件"));
  }else if(input.entry.bottom){
    const bottom=sheet.structurePlan?.entry;
    if(bottom?.standard?.code!==p.code||bottom.rule?.revision!==p.version||
       bottom.plates.length!==qty||bottom.kits[0]?.perUnit!==qty||
       bottom.plates.some(o=>o.points.length!==input.entry.bottom!.template.offsets.length))
      problems.add("底板、盖板或固定孔与所选规格不一致，请重新核对。");
    for(const issue of bottom?.issues??[])problems.add(issue);
    if(bottom?.hold)advice.add(bottom.hold);
  }else if(!selected||selected.modelVersion!==p.version || selected.perUnit!==expectedCount)
    problems.add("物料版本或整柜用量已变化，请重新核对。");
  if(rail){
    if(sheet.railRule?.revision!==railRule.revision||railParts.length!==expectedCount)
      problems.add("扩展轨规则或数量与本柜不符，请核对三维装配规则。");
    for(const msg of [...sheet.fixingPlan?.issues??[],...sheet.structurePlan?.issues??[],...sheet.structurePlan?.controls?.issues??[]])problems.add(msg);
    for(const v of railParts)if(v.issue)problems.add(v.name+" · "+v.issue);
  }
  if(!input.entry.control&&!input.entry.lifter&&!input.entry.stay&&!input.entry.plate&&!input.entry.strip&&!input.entry.bottom&&!input.entry.brace&&!input.entry.foam&&installed.length!==expectedCount){
    const missing=plan.checks.find(c=>c.row.id===p.id);
    if(!tubeOver)problems.add(missing?.reason||"未生成全部安装位置，请核对数量与装配规则。");
  }
  for(const n of notes){
    if(n.fit&&after.fitReview?.[n.fit.key])continue;
    // Missing hardware on another assembly is not a prerequisite for this
    // part. Its own model, quantity, rule and mounts are validated above.
    if(n.level==="缺项"&&!n.target&&!n.text.startsWith(p.name+" · "))continue;
    if(n.level==="干涉"||n.level==="缺项"){
      if(delta.existing.has(n.text))continue;
      if(innerCodes.includes(p.code)&&n.contact?.inner!=null&&n.text.includes("短折边")){
        problems.add("内门开至约 "+n.contact.inner+"° 时与"+n.contact.label.replace(/^内门与/,"")+"干涉");
      }else if(!tubeOver||!/(铰链管|采购管).*超过铰链数量/.test(n.text))problems.add(n.text);
      pointTo(n.fit?.a,n.fit?.b,n.target);
    }
    else if((n.target && installed.some(m=>m.id===n.target)) || n.text.includes(p.name))advice.add(n.text);
  }
  if(!input.baseline)for(const warning of sheet.warnings??[])advice.add(warning);
  for(const gap of sheet.fitFindings??[])if(!after.fitReview?.[gap.key]){
    problems.add(gap.title);
    pointTo(gap.target,gap.other);
  }
  for(const finding of sheet.holeFindings??[])if(finding.level==="risk" && !finding.ignored)
    advice.add(finding.point+" · "+finding.title);
  if(innerCodes.includes(p.code)){
    const issue=validatePosts(sheet);
    if(issue)problems.add(issue);
    if(swing?.warning&&!notes.some(n=>n.contact?.inner!=null))problems.add(swing.warning);
    advice.add("进深待核");
  }
  if(sheet.fixingPlan?.wallRule){
    for(const message of sheet.fixingPlan.issues){
      advice.delete(message);
      for(const text of problems)if(text.endsWith(" · "+message))problems.delete(text);
    }
  }
  if(previous){
    for(const issue of delta.existing)problems.delete(issue);
    for(const issue of delta.added)problems.add(issue.text);
  }
  if(input.entry.brace){
    // The same collision can be reported by the lock, the panel and both
    // hardware instances. Keep the server's actionable edge-distance message.
    for(const issue of sheet.structurePlan?.panels?.issues??[])if(issue.startsWith("Z 型弯角件与 ")&&problems.has(issue)){
      for(const text of problems)if(text.endsWith(" · "+issue))problems.delete(text);
    }
    const lockIssues=(sheet.lockPlan??[]).filter(lock=>lock.issue?.includes("与门内加强件重叠"));
    if(lockIssues.length&&lockIssues.some(l=>!delta.existing.has(l.issue!))){
      for(const text of problems)if(text==="与门内加强件重叠"||lockIssues.some(lock=>
        text===lock.kind+" · 与弯角件重叠"||text.startsWith(lock.kind+" ")&&text.endsWith(" · 与门内加强件重叠")))problems.delete(text);
      for(const lock of lockIssues)problems.add(lock.kind+" 与弯角件重叠，请调整弯角件边距。");
    }
  }
  return {change,sheet,plan,swing,problems:[...problems],advice:[...advice],conflicts:[...conflicts]};
}

export async function verifyRoofEdition(d:CabinetDraft,id:string,signal:AbortSignal){
  const scope=roofScope(d);
  const book=await materialRequest<RoofBook>("mount-trial",
    {operation:"roofStandard",action:"read",scope,id},signal).catch(error=>{
      if(!signal.aborted && error instanceof TypeError)
        throw Error("无法读取防雨顶装配规则，请检查连接后点「重新检查」。");
      throw error;
    });
  requireRoofRule(book,scope);
  return book;
}

async function check(input:TestInput,signal:AbortSignal) {
  const {entry,qty,replaceId,records,source:{draft,project}}=input;
  let change:Change;
  const book=entry.roofMount?await verifyRoofEdition(draft,entry.p.id,signal):undefined;
  if(input.spaceOnly){
    if(draft.model!=="AE-202"||!innerCodes.includes(entry.p.code))throw Error("请重新核对柜型。");
    change={};
  }else if(entry.recovery){
    if(!input.previous||entry.recovery.quantity!==qty)throw Error("请重新核对标配用量。");
    change=restoreStock(input.previous,draft,entry.p);
  }else if(entry.control){
    change=changeControl(draft,entry.control,true);
  }else if(entry.p.kind==="auxiliary"){
    if(!input.baseline)throw Error("尚未取得本柜采购件清单。");
    change=entry.lift&&entry.installed?{}:purchasePatch(draft,input.baseline,entry,qty,replaceId,input.jointTube,input.liftSide,input.stayPoints);
  }else if(entry.foam){
    change=foamPatch(draft,entry.foam,input.restoreFoam);
  }else if(entry.plate){
    if(!input.plateEdit)throw Error("请重新选择安装板。");
    change=changePlate(draft,input.plateEdit);
  }else if(entry.strip){
    change=changeStrip(draft,entry.strip.rule,input.stripRows??entry.strip.rows);
  }else if(entry.brace){
    change=changeBrace(draft,entry.brace,input.braceEdit);
  }else if(entry.bottom){
    change=changeBottom(draft,entry.bottom);
  }else if(entry.roofMode){
    change=fittedRoofChange(draft,entry);
  }else{
    const {parts,releases}=proposedParts(draft,entry.p,qty,records,replaceId,entry.roofMount);
    change=releases?{parts,mountUpdates:{...releases,...draft.mountUpdates}}:{parts};
  }
  const pref=entry.preference;
  if(pref?.kind==="box"&&draft.model==="AE-202"&&!entry.installed){
    const face=pref.value==="left"?"left":"right",base=entry.p.fitting?.rules["AE-202"];
    if(!base)throw Error("资料盒的双门定位规则已变化。");
    change.parts=change.parts?.map(p=>p.id!==entry.p.id||p.fitOverrides?p:{...p,
      fitOverrides:{"AE-202":Array.from({length:p.perUnit},(_,i)=>({...base,face:i%2?(face==="left"?"right":"left"):face}))}});
  }
  if(entry.wall&&entry.wall.rule.revision>=2){
    const direction=input.wallDirection??"vertical";
    const settings={...draft.fixingSettings??trialFixings(),wallDirection:direction};
    // Changing only the direction keeps the installed row, version and any manual dimensions.
    change=entry.installed?{fixingSettings:settings}:{...change,fixingSettings:settings};
  }
  if(input.postDraft&&!input.spaceOnly&&(rails[entry.p.code]||pref?.kind==="face"||innerCodes.includes(entry.p.code)&&!entry.installed))
    change={...change,fixingSettings:input.postDraft};
  if(entry.plinth&&entry.p.code===outfitCodes.base){
    if(input.postDraft)change.fixingSettings=input.postDraft;
    else if(pref?.kind==="plinth"&&!entry.installed)
      change.fixingSettings=withBaseSize(draft.fixingSettings??trialFixings(),baseChoice(pref.value));
  }
  if(entry.plinth||draft.fixingSettings?.outfit?.windows)change=syncPlinth(draft,change,pref?.kind==="cover"?String(pref.value):undefined);
  change=syncCrossRemoval(draft,change);
  const after={...draft,...change};
  const [sheet,prior]=await Promise.all([previewAssembly(project,after,signal),
    entry.roofMode==="compare"?previewAssembly(project,draft,signal):undefined]);
  if(signal.aborted)return;
  const roof=book?readRoofRules(sheet,after,entry.p.id,book,prior):undefined;
  return {...inspectSelection(sheet,after,change,input),roof};
}

export function useCabinetCheck(input?:TestInput,delay=130){
  const [job,setJob]=useState<{input:TestInput;result?:Result;error?:string}>();
  const [attempt,run]=useState(0);
  useEffect(()=>{
    if(!input){setJob(undefined);return;}
    const ac=new AbortController();
    const timer=window.setTimeout(()=>{
      check(input,ac.signal).then(result=>{
        if(!ac.signal.aborted)setJob({input,result});
      }).catch(e=>{if(!ac.signal.aborted)setJob({input,error:input.entry.roofMount&&e instanceof TypeError
          ?"未取得完整的整柜试装数据，请重新检查。":errorText(e)});});
    },delay);
    return ()=>{window.clearTimeout(timer);ac.abort();};
  },[input,attempt,delay]);
  const current=job?.input===input?job:undefined;
  const adjusting=!!input&&job?.input.entry===input.entry&&job.input.source.draft===input.source.draft&&
    (!!input.entry.lifter&&job.input.liftSide!==input.liftSide||!!input.entry.stay&&job.input.stayPoints!==input.stayPoints||!!input.entry.plate&&job.input.plateEdit!==input.plateEdit||!!input.entry.strip&&job.input.stripRows!==input.stripRows||!!input.entry.wall&&job.input.wallDirection!==input.wallDirection||!!input.entry.joint&&job.input.jointTube!==input.jointTube||!!input.postDraft&&job.input.postDraft!==input.postDraft||!!input.entry.brace&&job.input.braceEdit!==input.braceEdit);
  const display=adjusting?job:current;
  const mesh=useAssemblyMeshes(display?.result?.plan.mounts??[]);
  const missing=current?.result?.plan.mounts.find(m=>mesh.errors[m.material.id]);
  const innerPlan=input&&innerCodes.includes(input.entry.p.code)?current?.result?.sheet.fixingPlan?.innerDoor:undefined;
  const postIssue=useMemo(()=>innerPlan?.parts.every(p=>mesh.assets[p.item])?
    postMeshIssue(innerPlan,mesh.assets):"",[innerPlan,mesh.assets]);
  const error=current?.error || postIssue || (missing?missing.material.name+"的三维模型读取失败。":"");
  const ready=!!current?.result && !error && current.result.plan.mounts.every(m=>mesh.assets[m.material.id]);
  return {result:display?.result,adjusting,ready,error,assets:mesh.assets,retry:()=>{
    setJob(undefined);run(v=>v+1);mesh.reload();
  }};
}
export type CheckView=ReturnType<typeof useCabinetCheck>;

export function CabinetTest({test,input,field,measure,railChange,railIndex}:{railIndex?:number;railChange?:(v:NonNullable<TestInput["postDraft"]>,index:number)=>void;test:CheckView;input:TestInput;field?:RuleField;measure?:(key?:RuleField)=>void}){
  const layer=useRef<SVGSVGElement>(null);
  const [through,xray]=useState<boolean>();
  const [focus,zoom]=useState(0);
  const [door,setDoor]=useState<boolean>();
  const [choice,pick]=useState("");
  const [leaf,seeLeaf]=useState<"door"|"door_right">();
  const {entry:{p},source:{draft}}=input;
  const {result,assets,error,ready}=test;
  const [angle,turn]=useState(0);
  const [openReady,outerReady]=useState(false);
  const inner=innerCodes.includes(p.code)?result?.sheet.fixingPlan?.innerDoor:undefined;
  const ruler=useMemo(()=>{
    if(!field||!result)return;
    const entry=result.sheet.structurePlan?.entry;
    const lift=result.sheet.fixingPlan?.liftingRule;
    const wall=result.sheet.fixingPlan?.wallRule;
    if(input.entry.wall&&wall){
      const {width:w,height:h,depth:d}=result.sheet.spec, e=wall.edge;
      const line:import("./cabinet-measure").Callout={key:field,angle:[Math.PI,.12],supports:true,
        a:[e,d,h-e],b:[w-e,d,h-e],label:"横向孔距 "+(w-2*e)+" mm",dots:[],box:[[0,d-10,-30],[w,d+wall.gap,h+30]]};
      if(field==="spanY"){line.b=[e,d,e];line.label="纵向孔距 "+(h-2*e)+" mm";}
      if(field==="seat"){line.b=[e,d+wall.gap,h-e];line.label="离墙 "+wall.gap+" mm";line.angle=[2.1,.15];}
      line.dots=[line.a,line.b];
      return {...line,layer};
    }
    if(input.entry.lift&&lift){
      const {width:w,height:h,depth:d}=result.sheet.spec;
      const x=lift.side,y=lift.quantity===4?x:(d+lift.frontAllowance)/2;
      const a:[number,number,number]=[x,y,h],b:[number,number,number]=[w-x,y,h];
      const line:import("./cabinet-measure").Callout={key:field,angle:[.08,1.27],supports:true,
        a,b,label:"孔距 "+(w-2*x)+" mm",dots:[a,b],box:[[0,0,h-6],[w,d,h+60]]};
      if(lift.quantity===4){
        line.dots=[a,b,[x,d-y,h],[w-x,d-y,h]];
        if(field==="pitchY"){line.b=[x,d-y,h];line.label="前后孔距 "+(d-2*y)+" mm";}
      }
      if(field==="front"){line.b=[x,0,h];line.label="距柜前 "+y+" mm";}
      if(field==="seat"){line.b=[0,y,h];line.label="距侧边 "+x+" mm";}
      return {...line,layer};
    }
    const value=input.entry.bottom&&entry?.standard?measureBottom(entry,field):result.roof?measureRoof(result.roof,field):measurePost(result.sheet,field);
    return value&&{...value,layer};
  },[field,result,input.entry.bottom]);
  useEffect(()=>{xray(undefined);if(field)pick("");},[field]);
  useEffect(()=>{turn(0);pick("");},[input.postDraft]);
  if(error)return <div role="alert" className="cp-empty"><AlertTriangle/><strong>未通过试装预检</strong>
    <span>{error}</span><Button size="sm" variant="secondary" onClick={test.retry}><RotateCcw size={14}/>重新检查</Button></div>;
  if(!result||!ready&&!test.adjusting)return <div role="status" className="cp-empty">{result?"正在加载整柜模型…":"正在核对本柜安装位置…"}</div>;
  const {plan,sheet,conflicts}=result;
  const target=plan.mounts.filter(m=>input.entry.joint?m.hardware==="hinge":input.entry.lift?m.fix?.kind==="ring":inner?!!m.inner:m.material.id===p.id);
  const picked=railChange?target.find(m=>m.interior?.index===railIndex):plan.mounts.find(m=>m.id===choice);
  const points=input.entry.strip?sheet.structurePlan?.panels?.strips?.points:undefined;
  const pair=input.entry.strip&&sheet.spec.model==="AE-202";
  const side=pair&&points?.some(p=>p.face===leaf)?leaf:undefined;
  const ids=input.entry.control?input.entry.control.ids:input.entry.lifter?liftIds(input.source.draft,input.liftSide??"both"):input.entry.stay?stayIds(sheet.structurePlan?.controls?.config.leaves):input.entry.strip?(side?points!.flatMap((item,i)=>item.face===side?[stripId+"#"+i]:[]):[stripId]):input.entry.joint&&!picked?[tubeId,pinId,...target.map(m=>m.id)]:input.entry.foam?["foam"]:ruler?target.map(m=>m.id):picked?[picked.id]:conflicts.length?conflicts:target.map(m=>m.id);
  const selected=plan.mounts.find(m=>m.id===ids[0]);
  const inside=!!selected && (selected.inner||selected.crossbar || selected.rule.side==="inside"&&!selected.outfit&&!selected.fix);
  const locate=()=>{
    measure?.(input.entry.bottom?"spanX":undefined);
    if(inner&&result.swing?.warning.includes("短折边")){
      turn(result.swing.limit);
      pick(plan.mounts.find(m=>m.inner?.kind==="post03")?.id??"");
    }
    zoom(v=>v+1);
  };
  const transparent=through??!!ruler?.supports;
  return <div className="cp-scene auto-canvas" data-lift={input.entry.lift?true:undefined} aria-label="整柜试装预览">
    <FittingStage spec={plan.spec} mounts={plan.mounts} assets={assets} selected={selected} select={id=>{
        const v=target.find(m=>m.id===id)?.interior;
        if(railChange&&input.postDraft&&v&&!v.linked)railChange(input.postDraft,v.index);
        else{measure?.();pick(id);}
      }}
      onInside={railChange?(m,u,_,snap)=>{
        const v=m.interior,layout=sheet.fixingPlan?.interior,fix=input.postDraft;
        if(!v||!layout||v.code!==p.code||v.linked||!fix?.interior?.[p.code]?.[v.index])return;
        const next=snapPosition(v,layout,u,0,snap);
        railChange(changeRail(fix,p.code,v.index,next.position),v.index);
      }:undefined}
      open={inner?true:door??(!!input.entry.control||!!input.entry.lifter||!!input.entry.stay||!!input.entry.joint||!!input.entry.foam||!!input.entry.strip||!!input.entry.brace||!!input.spaceOnly||!!inside)} setOpen={setDoor} onOuterReady={inner?outerReady:undefined}
      innerView={inner?{mode:"cabinet",pivot:inner.pivot,angle:openReady&&!field?Math.min(angle,result.swing?.limit??0):0}:undefined} highlightFoam={!!input.entry.foam} linkage={sheet.linkage?.settings} linked={!!sheet.hingePlan}
      inspection={{ids,through:transparent,isolate:false,focus,locate,ruler,
        measure:measure?()=>measure(field?undefined:inner?"postDepth":input.spaceOnly?"postWidth":"spanX"):undefined}} manualHoles={activeHoles(draft)} compact automatic/>
    {ruler&&<svg ref={layer} role="img" aria-label={ruler.label} className="cp-measure">
      <g>{ruler.dots.map((_,i)=><g key={i}><circle r="6"/><path d="M-9 0H9M0 -9V9"/></g>)}</g>
      <path className="cp-extension"/><path/><path className="cp-anchors"/>
      <g><rect y="-14" height="28" rx="7"/><text y="4.5" textAnchor="middle">{ruler.label}</text></g>
    </svg>}
    {inner&&result.swing&&!field&&<label className="inner-scrub">内门
      <input type="range" aria-label="内门试装开度" min={0} max={result.swing.limit} value={angle}
        disabled={!openReady||!result.swing.limit} onChange={e=>turn(+e.target.value)}/>
      <output>{angle}°</output>
    </label>}
    <div className="cp-view-actions">
      {pair&&(["door","door_right"] as const).map(face=><button key={face} type="button" aria-pressed={side===face}
        disabled={!points?.some(p=>p.face===face)} onClick={()=>{seeLeaf(face);setDoor(true);locate();}}>{face==="door"?"左门":"右门"}</button>)}
      {pair&&<button type="button" aria-pressed={!side} onClick={()=>{seeLeaf(undefined);setDoor(true);locate();}}>整柜</button>}
      {!pair&&!input.entry.brace&&!input.spaceOnly&&<button type="button" onClick={()=>{pick("");setDoor(undefined);locate();}} disabled={input.entry.strip?!sheet.structurePlan?.panels?.strips:!input.entry.control&&!input.entry.lifter&&!input.entry.stay&&!input.entry.foam&&!input.entry.bottom&&!conflicts.length&&!target.length}>
        <Focus/>{conflicts.length?"定位冲突":field?"定位":"定位选件"}</button>}
      <button type="button" onClick={()=>xray(!transparent)} aria-pressed={transparent}><Eye/>透视</button>
      {field&&<button type="button" onClick={()=>{pick("");measure?.();}}>整柜</button>}
    </div>
  </div>;
}

export function CheckFacts({test,input}:{test:CheckView;input:TestInput}){
  const {result,ready,error}=test;
  if(!result||error)return null;
  const {plan,problems,advice,change}=result;
  const {source:{draft},entry:{p}}=input;
  const mounted=plan.mounts.filter(m=>input.entry.joint?m.hardware==="hinge":m.material.id===p.id);
  const parts=change.parts??draft.parts;
  const removed=input.baseline?[]:draft.parts.filter(i=>!parts.some(v=>v.id===i.id));
  const companions=input.baseline?[]:parts.filter(i=>i.id!==p.id&&!draft.parts.some(v=>i.id===v.id));
  const changes=input.baseline?difference(input.baseline,result.sheet):[];
  const positions=mounted.map(m=>m.hardware==="ring"&&mounted.length===1&&Math.abs(m.x-plan.spec.width/2)<0.01
    ?"柜顶居中":assemblySide(m));
  const panels=mounted.flatMap(m=>m.crossbar?.code===cross.panel&&m.material.version===cross.panelLayout.version?[m.crossbar]:[]);
  const brackets=mounted.flatMap(m=>m.crossbar?.code===cross.bracket&&m.material.version===cross.bracketLayout.version?[m.crossbar]:[]);
  const rear=[...panels,...brackets].map(m=>mm(plan.spec.depth-m.centre[1]));
  return <>
    {!!changes.length&&<div className="cp-delta"><strong>{problems.length?"拟变更":isLock(p.code)?"应用后变更 · 门板选配":"应用后变更"}</strong>
      {changes.map((t,i)=><div key={i} className={t.startsWith("移除")?"cp-warn":""}>{t}</div>)}</div>}
    {removed.map(i=><p key={i.id} className="cp-warn">应用后移出 {i.name} × {i.perUnit}</p>)}
    {companions.map(i=><p key={i.id}>随同装入 {i.name} × {i.perUnit}</p>)}
    {p.fitting?.template==="lock"&&mounted.length>0&&<>
      {mounted.length===2&&p.code==="30102000002"?
        <p>上锁距顶 / 下锁距底　{Number((plan.spec.height-6-mounted[0].y).toFixed(2))} / {Number(mounted[1].y.toFixed(2))} mm</p>:
        <p>锁芯距门底　{mounted.map(m=>Number(m.y.toFixed(2))).join(" / ")} mm</p>}
      <p>距锁边　{Number((mounted[0].hand==="right"?mounted[0].x:plan.spec.width-5-mounted[0].x).toFixed(2))} mm</p>
    </>}
    {rear.length>0?<>
      {brackets.length>0?<p>向柜后内凹 · 中心距柜底　{brackets.map(m=>mm(m.centre[2])).join("、")} mm</p>:
        <p>各排中心距柜顶　{panels.map(m=>mm(plan.spec.height-m.centre[2])).join("、")} mm</p>}
      <p>安装面距背板　{rear.every(n=>n===rear[0])?rear[0]:rear.join("、")} mm</p>
      {panels.some(m=>m.position.support)&&<p>支承回边　{panels.map(m=>m.position.support||"—").join("、")} mm</p>}
    </>:!!mounted.length&&<p>安装位置　{[...new Set(positions)].join("、")}</p>}
    {problems.length?<div className="cp-warn" role="alert">
      <strong>未通过装配检查</strong>{problems.map(t=><p key={t}>{t}</p>)}
    </div>:ready&&<strong className={advice.length?"":"cp-pass"} role="status">
      {advice.length?"仍需核对":"本次试装通过"} · 已定位 {input.entry.stay?input.qty+" 套":(input.entry.control||input.entry.lifter?input.qty:mounted.length)+" 件"}</strong>}
    {input.baseline&&advice.length===1?<p className="cp-advice">{advice[0]}</p>:!!advice.length&&<details className="cp-advice" open><summary>整柜待核事项 · {advice.length}</summary>
      {advice.map(t=><p key={t}>{t}</p>)}</details>}
  </>;
}
