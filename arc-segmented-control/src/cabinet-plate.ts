import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import type {Core,Structure} from "./structure-layout";
import {boardRect,standard,standardWelds,pinHoles,studStandard} from "./mount-layout";
import {trialFixings} from "./fixing-layout";

export const plateId="structure/mount";
export type PlateRule=NonNullable<Structure["mountPlateRule"]>;
export type PlateChoice={rule:PlateRule;manual:boolean;base:Structure};
const part=(plan:Structure,rule:PlateChoice["rule"],w:number,h:number)=>({
  id:plateId,name:rule.name,code:[rule.code,w,h].join("."),unit:"件",version:rule.revision,
  specification:[plan.width,plan.height,plan.gauge.mount].join(" × ")+" mm"
});

export function pickedPlate(plan:Structure|undefined,s?:{width:number;height:number}):CabinetPart|undefined{
  if(!s||!plan?.mountPlateRule||!plan.config.mounting?.edition)return;
  return {...part(plan,plan.mountPlateRule,s.width,s.height),perUnit:1,kind:"accessory",origin:"engineering",state:"placeable",partId:null,note:""};
}
export function plateChoice(d:CabinetDraft,base?:Structure,replace?:string):CabinetEntry|undefined{
  const rule=base?.mountPlateRule;
  if(!base||!rule||replace&&replace!==plateId||!rule.scopes.includes(d.model==="AE-101"?d.model+":"+d.doorHinge:d.model))return;
  const category="安装板",manual=!!base.config.mounting?.edition;
  const p={...part(base,rule,+d.dimensions.width,+d.dimensions.height),kind:"accessory" as const,modelCode:rule.code,category,measure:"",price:null,basis:"参考价" as const,
    note:"",revision:rule.revision,effectiveFrom:"",modelStatus:"",meshUrl:null,imageUrl:null,image2x:null,selectable:true,editable:false};
  return {p,category,plate:{rule,base,manual},caption:"安装板 M8 种焊螺柱 缺口",sort:0,
    installed:{perUnit:1,unit:p.unit,version:rule.revision},state:manual?"已装配":"已标配",reason:""};
}
export function editPlate({rule,base}:PlateChoice,restore=false):Core{
  const c=base.config,old=c.mounting,stud=base.studRule??studStandard;
  if(restore)return {...c,mount:0,fold:0,lip:rule.lip,edge:stud.edge,end:stud.end,
    mounting:old?.fixed?{...standard,fixed:true}:undefined};
  const weld=old?.weld??(old?.stations?"points":old&&standardWelds(c,stud)?"cabinet":"plate");
  return {...c,mounting:{...old??standard,weld,edition:rule.revision}};
}
// Preserve all non-plate parameters and convert cabinet-fixed holes only once.
export function changePlate(d:CabinetDraft,core:Core){
  const fixingSettings={...d.fixingSettings??trialFixings(),structure:core};
  if(!core.mounting?.fixed)return {fixingSettings};
  const size={width:+d.dimensions.width,height:+d.dimensions.height};
  const before=boardRect(size,d.fixingSettings?.structure?.mounting);
  return {fixingSettings,holes:pinHoles(d.holes,before,boardRect(size,core.mounting),d.model==="AE-101"&&d.doorHinge==="right")};
}
