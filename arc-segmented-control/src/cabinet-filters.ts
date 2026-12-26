import type {Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import profile from "./ae-linkage.json" with {type:"json"};
import {flip,getSpec,type Spec} from "./fitting-layout";
import {trialFixings,type Fixing} from "./fixing-layout";
import {boardRect} from "./mount-layout";
import {defaults,drawings,isCabinetFilter,makeVent,pct,physical,span,type PanelSettings,type Vent} from "./panel-layout";
import {coreDefault,type Core} from "./structure-layout";

export type FilterRow=NonNullable<Vent["filterRow"]>;
export type FilterSide="left"|"right";
export type FilterAction=
  |{type:"enable"}|{type:"disable"}|{type:"swap"}
  |{type:"add"|"remove";row:FilterRow}
  |{type:"move";row:FilterRow;side?:FilterSide;offset?:number}
  |{type:"delete";index:number};
type Row={index:number;vent:Vent;side:FilterSide;offset:number;rear:number};
type Result={patch:Partial<CabinetDraft>;error?:string};
const rows:FilterRow[]=["top","bottom"];
const model=2,fromFront=114.525,fromEnd=141;
const margin=12+drawings.vents[model].pitch/2+5;
const mm3=(n:number)=>Math.round(n*1000)/1000;
const fail=(error:string):Result=>({patch:{},error});

function settings(d:CabinetDraft,sheet?:Sheet){
  const fixing:Fixing=d.fixingSettings??sheet?.fixingPlan?.settings??sheet?.linkage?.settings.fixing??trialFixings();
  const core:Core=fixing.structure??sheet?.structurePlan?.config??coreDefault;
  const panels=core.panels??sheet?.structurePlan?.config?.panels??sheet?.structurePlan?.panels?.config??defaults;
  return {fixing,core,panels};
}

// Mirroring is its own inverse. The picker uses physical sides while stored
// faces, hole coordinates and the legacy panel editor use drawing coordinates.
function positions(spec:Spec,vents:Vent[]){
  const result:Partial<Record<FilterRow,Row>>={};
  vents.forEach((vent,index)=>{
    if(!isCabinetFilter(vent))return;
    const {width,height}=span(spec,vent.face);
    result[vent.filterRow]={vent,index,side:physical(spec,vent.face) as FilterSide,rear:mm3(width*vent.x/100),
      offset:mm3(height*(vent.filterRow==="top"?100-vent.z:vent.z)/100)};
  });
  return result;
}
export function filterRows(d:CabinetDraft,sheet?:Sheet){
  return positions(getSpec(d),settings(d,sheet).panels.vents);
}

function sizeError(d:CabinetDraft){
  const {height,depth}=d.dimensions;
  if(!(+depth>0&&+depth<=10000&&+height>0&&+height<=10000))return "请先补全柜高和柜深。";
  if(+depth-20<2*margin)return "柜深不足，9803 过滤网需要至少 "+(20+2*margin)+" mm 柜深。";
  if(+height<2*margin)return "柜高不足，9803 过滤网需要至少 "+2*margin+" mm 柜高。";
  return "";
}
function offsetError(h:number,offset:number){
  return Number.isFinite(offset)&&offset>=margin&&offset<=h-margin?"":"过滤网中心距边应为 "+margin+" 至 "+mm3(h-margin)+" mm。";
}
function vertical(h:number,row:FilterRow,offset:number){
  const min=Math.ceil(margin/h*1e8)/1e6;
  return Math.max(min,Math.min(pct(row==="top"?h-offset:offset,h),100-min));
}

// Use the new dimensions even when the preview still describes the previous
// cabinet. A folded plate projects farther forward than a flat one.
function placement(d:CabinetDraft,core:Core,sheet?:Sheet){
  const spec=getSpec(d),plate=boardRect(spec,core.mounting),plan=sheet?.structurePlan;
  const rule=plan?.mountPlateRule??profile.mountPlateRule;
  const folded=core.fold?core.fold===2:spec.height>rule.foldAbove;
  const lip=folded?core.lip??rule.lip:d.sheetStock.mount?.thickness||core.mount||plan?.gauge?.mount||rule.thickness;
  const wrap=d.sheetStock.wrap?.thickness??d.sheetStock.body?.thickness??plan?.wrap??1.5;
  const radius=drawings.vents[model].size/2,fan=wrap+Math.min(32,2*radius*.26);
  const width=span(spec,"left").width,max=width-margin;
  return (row:FilterRow,side:FilterSide,offset:number,x?:number,previousZ?:number)=>{
    const error=offsetError(spec.height,offset);
    if(error)return error;
    const z=previousZ??vertical(spec.height,row,offset),v=spec.height*z/100;
    const gap=side==="left"?plate.x:spec.width-plate.x-plate.width;
    const overlaps=fan>gap&&v+radius>plate.z&&v-radius<plate.z+plate.height;
    const min=overlaps?Math.max(margin,25+lip+radius):margin;
    if(Math.ceil(min/width*1e8)>Math.floor(max/width*1e8))
      return "柜深不足，9803 风机与安装板或折边重叠，请增加柜深或调整安装板。";
    // Keep manual depth positions that still fit. Allow for six-decimal
    // percentage rounding when placing a group against either edge.
    const slack=Math.min(.1,(max-min)/2),rear=x==null?spec.depth-fromFront:x*width/100;
    if(x==null||rear<min||rear>max)x=pct(Math.max(min+slack,Math.min(rear,max-slack)),width);
    return {face:physical(spec,side),x,z};
  };
}
export function filterError(d:CabinetDraft,sheet?:Sheet){
  const error=sizeError(d);
  if(error)return error;
  const current=settings(d,sheet),locate=placement(d,current.core,sheet);
  const active=positions(getSpec(d),current.panels.vents);
  for(const row of rows){
    const item=active[row];
    if(!item)continue;
    const point=locate(row,item.side,item.offset,item.vent.x,item.vent.z);
    if(typeof point==="string")return point;
  }
  return active.top&&active.bottom?"":changeFilter(d,{type:"enable"},sheet).error??"";
}

function changed({fixing,core,panels}:ReturnType<typeof settings>,vents:Vent[]):Result{
  const next:PanelSettings={...panels,vents};
  delete next.approved;
  return {patch:{fixingSettings:{...fixing,structure:{...core,panels:next}}}};
}
function remove(d:CabinetDraft,current:ReturnType<typeof settings>,indices:number[]):Result{
  if(!indices.length)return {patch:{}};
  const vents=current.panels.vents.filter((_,i)=>!indices.includes(i));
  const result=changed(current,vents);
  // Pins refer to the index in the full vent array, including manual groups.
  if(d.positionPins)result.patch.positionPins=d.positionPins.flatMap(pin=>{
    const match=/^panel\/v(\d+)$/.exec(pin);
    if(!match)return [pin];
    const i=Number(match[1]);
    return indices.includes(i)?[]:["panel/v"+(i-indices.filter(j=>j<i).length)];
  });
  return result;
}

export function changeFilter(d:CabinetDraft,action:FilterAction,sheet?:Sheet):Result{
  const current=settings(d,sheet),vents=current.panels.vents,spec=getSpec(d);
  if(action.type==="delete"){
    // A delayed list action must never delete the manual neighbour that has
    // since moved into a removed filter's slot.
    const shown=sheet?.structurePlan?.panels?.config.vents[action.index],target=vents[action.index];
    if(!target||shown&&(shown.filterRow!==target.filterRow||shown.model!==target.model||shown.kit!==target.kit||
      shown.face!==target.face||Math.abs(shown.x-target.x)>1e-5||Math.abs(shown.z-target.z)>1e-5))
      return fail("通风件已变化，请重新选择。");
    return remove(d,current,[action.index]);
  }
  if(action.type==="disable"||action.type==="remove"){
    return remove(d,current,vents.flatMap((v,i)=>isCabinetFilter(v)&&(action.type==="disable"||v.filterRow===action.row)?[i]:[]));
  }
  const error=sizeError(d);
  if(error)return fail(error);
  const active=positions(spec,vents),locate=placement(d,current.core,sheet);
  if(action.type==="enable"||action.type==="add"){
    const missing=rows.filter(row=>!active[row]&&(action.type==="enable"||action.row===row));
    if(!missing.length)return {patch:{}};
    if(vents.length+missing.length>24)return fail("每柜最多 24 组通风件。");
    const extra:Vent[]=[];
    for(const filterRow of missing){
      const top=filterRow==="top",other=active[top?"bottom":"top"];
      const side=other?flip(other.side):top?"left":"right";
      const point=locate(filterRow,side,fromEnd);
      if(typeof point==="string")return fail(point);
      extra.push({...makeVent(point.face,model,point.x,point.z),filterRow,cut:true});
    }
    return changed(current,[...vents,...extra]);
  }
  if(action.type==="swap"){
    const {top,bottom}=active;
    if(!top||!bottom)return fail("请先装上、下两组过滤网。");
    if(top.side===bottom.side)return {patch:{}};
    const a=locate("top",bottom.side,top.offset,top.vent.x,top.vent.z);
    const b=locate("bottom",top.side,bottom.offset,bottom.vent.x,bottom.vent.z);
    if(typeof a==="string")return fail(a);
    if(typeof b==="string")return fail(b);
    return changed(current,vents.map((v,i)=>i===top.index?{...v,...a}:i===bottom.index?{...v,...b}:v));
  }
  if(action.type==="move"){
    const chosen=active[action.row];
    if(!chosen)return fail("请先选择这组过滤网。");
    const {vent,index}=chosen;
    const offset=action.offset??chosen.offset;
    const point=locate(action.row,action.side??chosen.side,offset,vent.x,offset===chosen.offset?vent.z:undefined);
    if(typeof point==="string")return fail(point);
    if(point.face===vent.face&&point.z===vent.z&&point.x===vent.x)return {patch:{}};
    return changed(current,vents.map((v,i)=>i===index?{...v,...point}:v));
  }
  return {patch:{}};
}

// The caller supplies the last valid dimensions while a numeric input is
// incomplete. Rebase only marked groups, keeping every other draft change.
export function resizeFilters(d:CabinetDraft,next:CabinetDraft,sheet?:Sheet):Result{
  if(!next.fixingSettings?.structure?.panels?.vents.some(isCabinetFilter))return {patch:{}};
  const error=sizeError(next)||sizeError(d);
  if(error)return fail(error);
  const from=getSpec(d),to=getSpec(next);
  if(from.model===to.model&&from.hinge===to.hinge&&from.width===to.width&&from.depth===to.depth&&from.height===to.height)
    return {patch:{}};
  const current=settings(next,sheet),vents=[...current.panels.vents];
  const active=positions(from,vents),locate=placement(next,current.core,sheet);
  for(const row of rows){
    const entry=active[row];
    if(!entry)continue;
    const {index,side,offset,vent}=entry;
    const point=locate(row,side,offset,from.depth===to.depth?vent.x:undefined,from.height===to.height?vent.z:undefined);
    if(typeof point==="string")return fail(point);
    vents[index]={...vent,...point};
  }
  return changed(current,vents);
}
