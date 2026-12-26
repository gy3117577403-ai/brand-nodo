import {braceId} from "./assembly-structure";
import {braceFitError,braceStandard,braceVariant,braceVariants,lockRails,doorBraces,type DoorBraceRule} from "./door-brace";
import {bracePosition} from "./assembly-mass";
import {defaults,type PanelSettings} from "./panel-layout";
import {coreDefault,type Core} from "./structure-layout";
import {defaultFixing} from "./fixing-layout";
import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";

// A structural choice edits the original weldment. Its identity is stable across
// resizes and must never be sent in draft.parts, priced or mounted a second time.
export {braceId};
export type BracePosition=PanelSettings["brace"];
export type BraceChoice={rule:DoorBraceRule;position:BracePosition;standard?:BracePosition;manual:boolean;count:number;variant?:string};
export type BraceEdit={position:BracePosition;restore?:boolean;variant?:string|null};
// A position-only edit keeps the installed drawing. Null is an explicit
// return to the adjustable section, distinct from restoring factory placement.
export function selectedBrace(item:BraceChoice,edit?:BraceEdit){
  return edit?.restore||edit?.variant===null?undefined:edit?.variant??item.variant;
}
export const asDefault=(r:DoorBraceRule):BracePosition=>({inset:r.inset,end:r.end});
const part=(model:string,h:number,pos:BracePosition,r:DoorBraceRule,code?:string)=>{
  const {length,perUnit}=doorBraces(h,model==="AE-202",r,pos,code);
  const v=braceVariant(code),section=v??r;
  return {id:braceId,name:r.name,code:v?.code??r.code+"."+Number(length.toFixed(6)),unit:"根",perUnit,version:r.revision,
    specification:[section.width,section.depth,Number(length.toFixed(6))].join(" × ")+" mm"+(v?" · "+v.material+" "+v.thickness+" mm":"")};
};

export function pickedBrace(model:string,h:number,panels?:PanelSettings,r=braceStandard):CabinetPart|undefined{
  if(!panels?.braceRevision||panels.braceDisabled)return;
  return {...part(model,h,panels.brace,r,panels.braceVariant),kind:"accessory",origin:"engineering",state:"placeable",
    partId:null,note:"随外门板焊接",version:panels.braceRevision};
}

export function braceChoice(rule:DoorBraceRule|undefined,d:CabinetDraft,replace?:string,sheet?:import("./bom-data").Sheet):CabinetEntry|undefined{
  if(!rule||replace&&replace!==braceId)return;
  const scope=d.model==="AE-101"?d.model+":"+d.doorHinge:d.model;
  if(!rule.scopes.includes(scope))return;
  const panels=d.fixingSettings?.structure?.panels??sheet?.structurePlan?.panels?.config;
  const dual=d.model==="AE-202",lock=sheet?.lockPlan?.[0]?.kind;
  const linked=sheet?.structurePlan?.lockBraceRule??sheet?.lockBraceRule;
  const standard=lock&&linked?lockRails(dual,lock,linked,rule):undefined;
  const b=panels?.brace??asDefault(rule),manual=!!panels?.braceRevision;
  const position=standard&&b.seam==null&&b.inset===rule.inset?{...standard,end:b.end}:b;
  const variant=panels?.braceVariant;
  const {perUnit:count,...item}=part(d.model,+d.dimensions.height,position,rule,variant);
  const category="柜门及配件";
  const p={...item,kind:"accessory" as const,modelCode:rule.code,category,measure:"",price:null,basis:"参考价" as const,
    note:"",revision:rule.revision,effectiveFrom:"",modelStatus:"",meshUrl:null,imageUrl:null,image2x:null,selectable:true,editable:false};
  return {p,category,brace:{rule,position,manual,count,variant,...standard?{standard}:{}},
    caption:"门板加强件 外门板焊接 弯角件 "+braceVariants.map(v=>v.code).join(" "),sort:0,
    installed:panels?.braceDisabled?undefined:{perUnit:count,unit:p.unit,version:panels?.braceRevision??rule.revision},
    state:panels?.braceDisabled?"可试装":manual?"已装配":"已标配",reason:""};
}

export function changeBrace(d:CabinetDraft,item:BraceChoice,edit?:BraceEdit){
  const fixing=d.fixingSettings??defaultFixing;
  const structure:Core={...(d.fixingSettings?.structure??coreDefault)};
  const previous=structure.panels??defaults;
  const pos=edit?.restore?asDefault(item.rule):edit?.position??item.position;
  // Saving length alone must leave both rail offsets following the lock.
  const auto=item.standard&&pos.inset===item.standard.inset&&pos.seam===item.standard.seam;
  // Dragging a rendered rail can supply a full computed plan. Persist only
  // its editable coordinates, never computed hole counts or profile fields.
  const brace=auto?{inset:item.rule.inset,end:pos.end}:{inset:pos.inset,end:pos.end,...pos.seam!=null?{seam:pos.seam}:{}};
  const panels:PanelSettings={...previous,brace};
  delete panels.braceDisabled;
  const variant=selectedBrace(item,edit);
  if(variant)panels.braceVariant=variant;
  else delete panels.braceVariant;
  if(variant!==previous.braceVariant||brace.inset!==previous.brace.inset||brace.seam!==previous.brace.seam||brace.end!==previous.brace.end)delete panels.approved;
  if(edit?.restore)delete panels.braceRevision;
  else panels.braceRevision=item.rule.revision;
  structure.panels=panels;
  return {fixingSettings:{...fixing,structure}};
}

// Rebase the fixed drawing in the same draft update as the new height,
// retaining any filter positions and other changes already in the patch.
export function resizeBrace(next:CabinetDraft):{patch:Partial<CabinetDraft>;error?:string}{
  const fix=next.fixingSettings,core=fix?.structure,p=core?.panels;
  if(!fix||!core||!p?.braceVariant)return {patch:{}};
  const height=+next.dimensions.height,v=braceVariant(p.braceVariant);
  const error=braceFitError(p.braceVariant,height);
  if(!v||error)return p.braceDisabled?{patch:{}}:{patch:{},error};
  const end=bracePosition(height,v.length);
  if(end===p.brace.end)return {patch:{}};
  const panels={...p,brace:{...p.brace,end}};
  delete panels.approved;
  return {patch:{fixingSettings:{...fix,structure:{...core,panels}}}};
}
