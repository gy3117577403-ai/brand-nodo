import type {CabinetDraft, CabinetPart} from "./engineering-api";
import type {PriceRecord} from "./price-library-api";
import type {Sheet} from "./bom-data";
import {outfitCodes, type OutfitPart} from "./outfit-layout";

export type ProjectMount=NonNullable<CabinetPart["cabinetMount"]>;

// Only an explicit project capability may use the saved trial. Never change
// the catalogue's target list, or promote a legacy placement to a new edition.
export function projectRoof(d:CabinetDraft, mount?:ProjectMount) {
  return mount && mount.model===d.model && "roofRevision" in mount && mount.roofRevision===2 &&
    (d.model==="AE-101" || d.model==="AE-202") ? mount : undefined;
}

export function roofModel(p:PriceRecord){
  return p.kind==="accessory" && p.code===outfitCodes.weld && p.modelCode===p.code &&
    p.selectable && p.version===1 && !!p.meshUrl && !!p.fitting;
}

export function roofScope(d:CabinetDraft){
  if(d.model==="AE-202")return d.model;
  if(d.model==="AE-101"&&(d.doorHinge==="left"||d.doorHinge==="right"))return d.model+":"+d.doorHinge;
  throw Error("请先核对防雨顶的柜型和开门方向。");
}

export function requireRoofRule(book:{history?:{revision:number}[];scopes?:string[]},scope:string){
  if(!book.scopes?.includes(scope)||!book.history?.some(r=>r.revision===2))
    throw Error("未找到适用于本柜的防雨顶 R2，请在三维装配规则核对试装版本。");
}

type TrialRoof=OutfitPart & {roofRevision?:number;roofSeat?:{drop:number}};
export function checkedRoof(sheet:Sheet & {trialIssues?:string[]}, id:string){
  const roofs=sheet.fixingPlan?.outfit?.parts.filter(p=>p.kind==="weld"||p.kind==="slope")??[];
  const top:TrialRoof|undefined=roofs.find(p=>p.item===id && p.kind==="weld");
  const fault=sheet.trialIssues?.[0]||top?.issue||top?.warning;
  if(fault)throw Error(fault);
  const plates=top?.structure?.plates??[];
  if(roofs.length!==1||top?.roofRevision!==2||top.invalid||!top.roofSeat||
     plates.length!==2||new Set(plates.map(q=>q.role)).size!==2||
     plates.some(q=>q.length!==top.supportLength||Math.abs(q.height-q.gauge-top.roofSeat!.drop)>0.01)||
     top.points.length!==4||new Set(top.points.map(p=>p.x+","+p.y)).size!==4)
    throw Error("未取得完整的 R2 固定板贴合和四孔定位，请核对本柜规格。");
  return top;
}
