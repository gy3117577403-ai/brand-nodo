import {useEffect,useState} from "react";
import {editConflict} from "./assembly-guard";
import {resetBrace,setBraces,toggleFoam} from "./assembly-relations";
import {editRow,lockPatch,lockSet,removals,restoreRow,rootsOf} from "./assembly-choices";
import {braceId,stripId} from "./assembly-structure";
import {detach} from "./assembly-removal";
import {presetLift,setStayEnd} from "./control-layout";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {rails} from "./interior-layout";
import {preferredFace,seedChoice} from "./cabinet-choice-default";
import {liftIds,lockVariantPatch} from "./purchase-selection";
import type {LockOption} from "./assembly-locks";
import {railSettings} from "./cabinet-rail-panel";
import {plateId} from "./cabinet-plate";
import {foamId} from "./cabinet-foam";
import {isBottomId} from "./cabinet-entry-standard";
import {initialUnits,selectionLimits,type CabinetEntry,type PickProject} from "./cabinet-selection";
import {changeControl} from "./cabinet-controls";
import {changeFilter,type FilterAction} from "./cabinet-filters";
import {useCabinetCheck,type Change,type TestInput} from "./cabinet-selection-check";
import {previewAssembly} from "./engineering-api";
import {errorText} from "./standard-config";
import type {Sheet} from "./bom-data";
import type {PriceRecord} from "./price-library-api";

export type DirectSource=PickProject & {apply:(patch:Change,checked?:Sheet)=>void};
type Operation={source:DirectSource;sheet:Sheet;id:string;input?:TestInput;patch?:Change};

function remove(sheet:Sheet,{draft:d}:PickProject,id:string,e?:CabinetEntry):Change|undefined{
  if(e?.control)return changeControl(d,e.control,false);
  if(id.startsWith("control/")&&!e)return detach(sheet,d,id,"自选")?.patch;
  if(id===foamId)return toggleFoam(d,false);
  const core=sheet.structurePlan,config=core?.config.controls??core?.controls?.config;
  if((e?.stay||e?.lifter)&&core&&config){
    const leaves=config.leaves.map(l=>e.stay?
      l.stopR1?setStayEnd(setStayEnd(l,"top",false,e.stay),"bottom",false,e.stay):l:
      l.liftR1?presetLift(l,false):l);
    const controls={...config,approved:undefined,leaves};
    const fix:Fixing=d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing;
    const innerDoor=fix.innerDoor??(e.stay?sheet.fixingPlan?.innerDoor?.config:undefined);
    return {fixingSettings:{...fix,innerDoor,structure:{...core.config,controls}}};
  }
  if(isBottomId(id)||[stripId,braceId,plateId].includes(id))
    return detach(sheet,d,isBottomId(id)?"entry":id,"自选")?.patch;
  const row=rootsOf(sheet).find(r=>r.id===id);
  if(!row)return;
  if(lockSet(row.code))return lockPatch(sheet,d,"none");
  return detach(sheet,d,id,row.source,row)?.patch??editRow(d,row,{type:"remove",id});
}

function assemble(source:PickProject,sheet:Sheet,entry:CabinetEntry,records:PriceRecord[],replaceId?:string):TestInput{
  const {draft}=source,{p}=entry;
  const baseline=p.kind==="auxiliary"?sheet:undefined;
  const {min,max}=selectionLimits(entry,baseline);
  const previous=draft.parts.find(q=>q.id===replaceId);
  const seed=seedChoice(entry,draft,sheet);
  const qty=entry.lifter?liftIds(draft,seed.liftSide).length:seed.stayPoints?.length??entry.strip?.rows.flat().length??
    Math.min(max,Math.max(min,initialUnits(p,draft,previous?.perUnit)));
  const postDraft=rails[p.code]||entry.preference?.kind==="face"?
    preferredFace(railSettings(p.code,qty,draft,sheet),entry,draft):seed.postDraft;
  return {entry,source,records,baseline,previous:sheet,qty,replaceId,...seed,postDraft};
}

// A choice is committed once against the exact draft it was checked on. The
// resolved sheet, never a local checkbox flag, owns quantities and membership.
export function useDirectChoice(source:DirectSource|undefined,sheet:Sheet|undefined,records:PriceRecord[]|undefined,disabled:boolean){
  const [operation,run]=useState<Operation>();
  const [issue,report]=useState<{draft:PickProject["draft"];message:string}>();
  const current=operation&&!disabled&&operation.source.draft===source?.draft&&operation.source.project===source.project?operation:undefined;
  const {ready,error,result}=useCabinetCheck(current?.input,0);
  useEffect(()=>{
    if(!operation)return;
    if(!current){run(undefined);return;}
    const {source,patch,sheet}=current;
    const done=(change?:Change,message?:string,checked?:Sheet)=>{
      run(undefined);
      if(message||!change)report({draft:source.draft,message:message||"装配未完成，请重试。"});
      else source.apply(change,checked);
    };
    if(patch){
      const controller=new AbortController();
      previewAssembly(source.project,{...source.draft,...patch},controller.signal).then(after=>{
        if(controller.signal.aborted)return;
        done(patch,editConflict(sheet,source.draft,after,{...source.draft,...patch},records??[]),after);
      }).catch(err=>{if(!controller.signal.aborted)done(undefined,errorText(err));});
      return ()=>controller.abort();
    }
    const problem=error||result?.problems[0];
    if(problem||ready)done(result?.change,problem,result?.sheet);
  },[current,operation,ready,error,result,records]);

  function toggle(id:string,added:boolean,entry?:CabinetEntry,replaceId?:string,reset=false){
    if(!source||!sheet||!records||operation||disabled)return;
    report(undefined);
    const {draft}=source;
    try{
      const restore=!added&&entry?.p.kind==="auxiliary"&&!lockSet(entry.p.code)&&removals(sheet,draft).find(r=>r.id===id);
      const patch=reset&&id===braceId?resetBrace(draft,sheet):
        added?remove(sheet,source,id,entry):id===braceId?setBraces(draft,sheet,true):
        id===foamId?toggleFoam(draft,true):restore&&!entry?.recovery?restoreRow(draft,restore):undefined;
      if(patch)run({id,sheet,source,patch});
      else if(!added&&entry?.state==="可试装")run({id,sheet,source,input:assemble(source,sheet,entry,records,replaceId)});
      else report({draft,message:entry?.reason||"装配信息已变化，请重新选择。"});
    }catch(err){report({draft,message:errorText(err)});}
  }
  function changeLock(variant:LockOption){
    if(!source||!sheet?.structurePlan||!records||operation||disabled)return;
    report(undefined);
    try{
      const patch=lockVariantPatch(source.draft,sheet,variant);
      if(patch)run({id:"outer-lock",sheet,source,patch});
      else report({draft:source.draft,message:"锁型已变化，请重新选择。"});
    }catch(err){report({draft:source.draft,message:errorText(err)});}
  }
  function setFilter(action:FilterAction){
    if(!source||operation||disabled)return;
    const {draft}=source;
    report(undefined);
    const {patch,error}=changeFilter(draft,action,sheet);
    if(error){report({draft,message:error});return;}
    if(!patch.fixingSettings)return;
    // A removal must still work after a resize has made the current fit invalid.
    if(action.type==="disable"||action.type==="remove")source.apply(patch);
    else if(sheet)run({id:"filter-9803",sheet,source,patch});
  }
  return {toggle,changeLock,setFilter,busy:current?.id,message:issue&&issue.draft===source?.draft?issue.message:"",clear:()=>report(undefined)};
}
