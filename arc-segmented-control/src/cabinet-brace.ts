import {braceId} from "./assembly-structure";
import {braceStandard,lockRails,doorBraces,type DoorBraceRule} from "./door-brace";
import {defaults,type PanelSettings} from "./panel-layout";
import {coreDefault,type Core} from "./structure-layout";
import {defaultFixing} from "./fixing-layout";
import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";

// A structural choice edits the original weldment. Its identity is stable across
// resizes and must never be sent in draft.parts, priced or mounted a second time.
export {braceId};
export type BracePosition=PanelSettings["brace"];
export type BraceChoice={rule:DoorBraceRule;position:BracePosition;standard?:BracePosition;manual:boolean;count:number};
export type BraceEdit={position:BracePosition;restore?:boolean};
export const asDefault=(r:DoorBraceRule):BracePosition=>({inset:r.inset,end:r.end});
const part=(model:string,h:number,pos:BracePosition,r:DoorBraceRule)=>{
  const {length,perUnit}=doorBraces(h,model==="AE-202",r,pos);
  return {id:braceId,name:r.name,code:r.code+"."+Number(length.toFixed(6)),unit:"根",perUnit,version:r.revision,
    specification:[r.width,r.depth,Number(length.toFixed(6))].join(" × ")+" mm"};
};

export function pickedBrace(model:string,h:number,panels?:PanelSettings,r=braceStandard):CabinetPart|undefined{
  if(!panels?.braceRevision||panels.braceDisabled)return;
  return {...part(model,h,panels.brace,r),kind:"accessory",origin:"engineering",state:"placeable",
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
  const {perUnit:count,...item}=part(d.model,+d.dimensions.height,position,rule);
  const category="柜门及配件";
  const p={...item,kind:"accessory" as const,modelCode:rule.code,category,measure:"",price:null,basis:"参考价" as const,
    note:"",revision:rule.revision,effectiveFrom:"",modelStatus:"",meshUrl:null,imageUrl:null,image2x:null,selectable:true,editable:false};
  return {p,category,brace:{rule,position,manual,count,...standard?{standard}:{}},caption:"门板加强件 外门板焊接 弯角件",sort:0,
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
  const brace=auto?{inset:item.rule.inset,end:pos.end}:{...pos};
  const panels:PanelSettings={...previous,brace};
  delete panels.braceDisabled;
  if(brace.inset!==previous.brace.inset||brace.seam!==previous.brace.seam||brace.end!==previous.brace.end)delete panels.approved;
  if(edit?.restore)delete panels.braceRevision;
  else panels.braceRevision=item.rule.revision;
  structure.panels=panels;
  return {fixingSettings:{...fixing,structure}};
}
