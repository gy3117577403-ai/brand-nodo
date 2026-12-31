import {DoorOpen,Frame,Layers,PanelBottom,PanelTop,PanelLeft,PanelRight,Square} from "lucide-react";
import {aeBusinessName} from "./ae-kits";
import {lockSet} from "./assembly-choices";
import {tubeId,pinId,braceId,stripId} from "./assembly-structure";
import {foamId} from "./cabinet-foam";
import {plateId} from "./cabinet-plate";
import profile from "./ae-linkage.json" with {type:"json"};
import {wallCodes,eyeCode,plateCode} from "./fixing-layout";
import {isRoof,outfitCodes} from "./outfit-layout";
import {kit} from "./interior-layout";
import {innerCodes} from "./inner-door-layout";
import {isBottomId} from "./cabinet-entry-standard";

// One structural order and one label per material in the picker and the rule dialog.
export const groups=[
  ["外门板",DoorOpen],["顶板",PanelTop],["底板",PanelBottom],["围板",Frame],
  ["背板",PanelLeft],["安装板",Square],["内门组件",PanelRight],["底座",Layers]
] as const;
export type Area=typeof groups[number][0];
export function areaOf(id:string,code:string,name:string):Area{
  if(id===stripId||/资料盒/.test(name))return "外门板";
  if(code===kit.strip)return "底板";
  if(code===kit.lamp||code===profile.controlMaterials.lamp||code===profile.controlMaterials.sensor||code===profile.controlMaterials.bracket)return "顶板";
  if(innerCodes.includes(code)||/内门/.test(name))return "内门组件";
  if(id==="entry"||isBottomId(id)||/底板|底盖板|进线板/.test(name))return "底板";
  if(code===outfitCodes.base||code===outfitCodes.cover||/底座/.test(name))return "底座";
  if(code.startsWith(outfitCodes.weld+".")||isRoof(code)||code===eyeCode||code===plateCode||/吊环|防雨顶|顶板/.test(name))return "顶板";
  if(wallCodes.includes(code)||/背板|壁挂|挂壁/.test(name))return "背板";
  if(id===plateId||/安装板/.test(name))return "安装板";
  if([braceId,stripId,foamId,tubeId,pinId].includes(id)||lockSet(code)||/门|铰链|密封|锁|弯角|安装条|资料盒/.test(name))return "外门板";
  return "围板";
}

export function optionName(o:{id:string;code:string;name:string}){
  return o.code===kit.strip?"安装条":
    o.code==="JN-ATT-026"?"壁挂件":
    o.code==="FJ.A4"?"A4 资料盒（图纸版）":/^JN-ATT-01[01](-SS)?$/.test(o.code)?
    o.name+(o.code.endsWith("-SS")?"（304 不锈钢）":"（碳钢）"):aeBusinessName(o.code,o.name);
}
