import type profile from "./ae-linkage.json";
import type {PriceRecord} from "./price-library-api";
import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import type {Structure} from "./structure-layout";
import {coreDefault,sizing} from "./structure-layout";
import {defaults} from "./panel-layout";
import {defaultFixing} from "./fixing-layout";

import {stripId} from "./assembly-structure";
export {stripId};
export type StripRule=typeof profile.doorStripRule;
export type StripConfig={revision:number;rows:number[][]};
export type StripPlan={revision:number;length:number;span:number;count:number;first:number;start:number;
  low:number;high:number;perUnit:number;seat:number;points:{face:"door"|"door_right";step:number;row:number;z:number}[]};
export type StripChoice={rule:StripRule;rows:number[][]};
export function stripChoice(rule:StripRule|undefined,records:PriceRecord[],d:CabinetDraft,replace?:string,sheet?:import("./bom-data").Sheet):CabinetEntry|undefined{
  if(!rule||replace&&replace!==stripId||!rule.scopes.includes(d.model==="AE-101"?d.model+":"+d.doorHinge:d.model))return;
  const source=records.find(p=>p.kind==="accessory"&&p.code===rule.code&&p.selectable&&p.version===1);
  if(!source)return;
  const panels=d.fixingSettings?.structure?.panels??sheet?.structurePlan?.panels?.config;
  const current=panels?.strips;
  const rows=Array.from({length:d.model==="AE-202"?2:1},(_,i)=>current?.rows[i]??rule.defaultRows);
  const core=sheet?.structurePlan,b=core?.panels?.brace,base=core?.doorBraceRule;
  const width=sheet&&sizing(sheet.spec,core?.outerDoorRule).leaf[0];
  const length=core?.panels?.strips?.length??(width&&b&&base?width-b.inset-
    (b.seam??(b.inset+(d.model==="AE-202"?base.seamExtra:0)))+2*(rule.end-base.holeOffset):undefined);
  const specification=(length?Number(length.toFixed(3))+" × ":"")+rule.width+" × "+rule.depth+" mm";
  const p={...source,id:stripId,name:rule.name,specification,price:null,unit:"根",version:rule.revision};
  return {p,category:"安装条",sort:0,caption:"横装 门安装条 弯角件 "+rule.code,strip:{rule,rows},
    installed:current&&!panels?.braceDisabled?{perUnit:current.rows.flat().length,unit:p.unit,version:current.revision}:undefined,
    state:current&&!panels?.braceDisabled?"已装配":"可试装",reason:""};
}

export function pickedStrip(core?:Structure):CabinetPart|undefined{
  const rule=core?.doorStripRule,v=core?.panels?.strips;
  if(!rule||!v)return;
  return {id:stripId,name:rule.name,code:rule.code,unit:"根",kind:"accessory",perUnit:v.perUnit,
    specification:v.length+" × "+rule.width+" × "+rule.depth+" mm",version:v.revision,
    origin:"engineering",state:"placeable",partId:null,note:""};
}

export function changeStrip(d:CabinetDraft,rule:StripRule,rows:number[][]){
  const fixing=d.fixingSettings??defaultFixing;
  const structure:import("./structure-layout").Core=d.fixingSettings?.structure??coreDefault;
  const panels={...(structure.panels??defaults)};
  if(rows.some(list=>list.length)){
    delete panels.braceDisabled;
    panels.strips={revision:rule.revision,rows};
  }
  else delete panels.strips;
  return {fixingSettings:{...fixing,structure:{...structure,panels}}};
}
