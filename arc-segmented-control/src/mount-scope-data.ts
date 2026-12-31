import type {MaterialCatalog, PriceRecord} from "./price-library-api";
import type {Proposal} from "./material-management";
import {cabinetGroup,cabinetName} from "./material-zone";
import {eyeCode,plateCode} from "./fixing-layout";
import {hardware} from "./assembly-layout";
import profile from "./ae-linkage.json" with {type:"json"};

// The scope editor can narrow a legacy assignment, never broaden it through a
// series shortcut. The server still decides which mount cases actually exist.
const singleOnly=new Set([eyeCode,plateCode,...Object.values(profile.outfitCodes),
  ...Object.values(profile.innerDoor.codes)]);
export function canTrial(item:PriceRecord,model:string){
  return hardware(item)==="weld"&&item.selectable!==false&&
    (model==="AE-101"||model==="AE-202")&&!!item.meshUrl;
}
// Each trial must name a concrete model and, for a single door, the hinge side.
export const roofTrialScopes=[
  {value:"AE-101:left",label:"单开门 · 左开"},
  {value:"AE-101:right",label:"单开门 · 右开"},
  {value:"AE-202",label:"双开门"},
];
export function trialScopesFor(item:PriceRecord,info:MaterialCatalog){
  return roofTrialScopes.filter(({value})=>{
    const model=value.split(":")[0],entry=info.cabinetIndex[model];
    return entry?.active&&(!entry.parent||info.cabinetIndex[entry.parent]?.active)&&canTrial(item,model);
  });
}
export function excludedModel(item:PriceRecord){
  if(canTrial(item,"AE-202"))return "";
  if(singleOnly.has(item.code))return "AE-202";
  if(hardware(item)==="seal")return "AE-101";
  return "";
}

export const sameTargets=(a:string[],b:string[])=>
  a.length===b.length&&a.every(t=>b.includes(t));

export function includesModel(targets:string[],info:MaterialCatalog,model:string){
  const m=info.cabinetIndex[model];
  return !!m&&(targets.includes("*")||targets.includes(model)||targets.includes(m.parent));
}

export function targetLabel(key:string,info:MaterialCatalog){
  if(key==="*")return "通用";
  const item=info.cabinetIndex[key];
  if(!item)return key+"（已失效）";
  return cabinetName(item)+(!item.parent?" · 全系列":"")+(item.active?"":"（停用）");
}
export function rangeText(targets:string[],info:MaterialCatalog){
  return targets.map(t=>targetLabel(t,info)).join("、")||"柜型待分类";
}

export function scopeAllowed(item:PriceRecord,info:MaterialCatalog,next:string[]){
  const blocked=excludedModel(item);
  if(blocked&&(!next.length||next.includes("*")||next.includes(blocked)||
    next.includes(info.cabinetIndex[blocked]?.parent||"AE")))return false;
  return next.every(k=>k==="*"||item.targets?.includes(k)||info.cabinetIndex[k]?.active);
}

// The preview must start from what was displayed. The server's check then
// protects the interval between the impact preview and the actual commit.
export function matchesPreview(plan:Proposal["plan"],item:PriceRecord,info:MaterialCatalog,next:string[],items=[item]){
  const members=items.filter(p=>cabinetGroup(p)===cabinetGroup(item));
  const changed=new Map(members.filter(p=>!sameTargets(p.targets??[],next)).map(p=>[p.id,p]));
  if(!plan.check||!changed.size||plan.changes.length!==changed.size)return false;
  return plan.changes.every(row=>{
    const current=changed.get(row.id);
    return !!current&&changed.delete(row.id)&&row.code===current.code&&row.name===current.name&&
      row.specification===current.specification&&row.before.kind===current.kind&&
      row.before.version===(current.managementVersion??0)&&sameTargets(row.before.targets,current.targets??[])&&
      row.after.kind===current.kind&&sameTargets(row.after.targets,next)&&scopeAllowed(current,info,row.after.targets);
  });
}
