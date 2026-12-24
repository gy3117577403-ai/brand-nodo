import type {BomRow,Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {braceId,stripId,tubeId} from "./assembly-structure";
import {plateId,changePlate,editPlate} from "./cabinet-plate";
import {changeBottom} from "./cabinet-entry-standard";
import {changeStrip} from "./door-strip";
import {braceStandard} from "./door-brace";
import {changeBrace,asDefault} from "./cabinet-brace";
import {outfitCodes} from "./outfit-layout";
import {syncPlinth} from "./base-windows";
import {editRow} from "./assembly-choices";

type Removal={patch:Partial<CabinetDraft>;impact:string};

// Virtual groups are owned by the cabinet settings. Reuse the same mutators as
// the pickers so the preview, undo history and saved model all see one edit.
export function detach(sheet:Sheet,d:CabinetDraft,id:string,source:string,row?:BomRow):Removal|undefined{
  const base=sheet.structurePlan;
  if(!base)return;
  if(row){
    if(!d.parts.some(p=>p.id===row.id))return;
    if(row.code===outfitCodes.base&&d.fixingSettings?.outfit?.windows?.length)
      return {patch:syncPlinth(d,editRow(d,row,{type:"remove",id:row.id})),impact:"同时移除底座开口、固定孔和配套盖板。"};
    if(row.code===outfitCodes.cover&&d.fixingSettings?.outfit?.windows?.length)
      return {patch:syncPlinth(d,editRow(d,row,{type:"remove",id:row.id})),impact:"同时移除本组底座开口和四角固定孔，保留底座。"};
    return;
  }
  const fix:Fixing=d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing;
  const active={...d,fixingSettings:{...fix,structure:fix.structure??base.config}};
  const impact="移除自选设置，恢复本柜标配。";
  if(id==="entry"&&base.entry?.standard)
    return {patch:changeBottom(active),impact:"同时移除配套开口和固定件，保留手动孔。"};
  if(id===stripId&&base.doorStripRule)
    return {patch:changeStrip(active,base.doorStripRule,[]),impact:"移除本组安装条，保留弯角件。"};
  if(id===plateId&&source==="自选"&&base.mountPlateRule)
    return {patch:changePlate(active,editPlate({base,rule:base.mountPlateRule,manual:true},true)),impact};
  if(id===braceId&&source==="自选"){
    const rule=base.doorBraceRule??braceStandard,position=asDefault(rule);
    return {patch:changeBrace(active,{rule,position,manual:true,count:sheet.spec.model==="AE-202"?4:2},{position,restore:true}),impact};
  }
  const hp=sheet.hingePlan;
  if(id===tubeId&&hp?.joint?.manual){
    const hingeSettings={hingeTop:hp.top,hingeBottom:hp.bottom,sides:hp.sides,middle:hp.middle,...d.hingeSettings};
    delete hingeSettings.confirmed;
    delete hingeSettings.tubeLength;
    return {patch:{hingeSettings},impact};
  }
  const cfg=base.controls?.config;
  if(!cfg||!id.startsWith("control/"))return;
  const [,kind,key]=id.split("/"),index=Number(key),leaf=cfg.leaves[index];
  // Per-end stays and the TS015 use their own position-aware operations.
  const controls={...cfg,approved:undefined};
  if(kind==="light"&&cfg.light.enabled)controls.light={...cfg.light,enabled:false};
  else if(leaf&&(kind==="sensor"||kind==="lift"&&!leaf.liftR1||kind==="stop"&&!leaf.stopR1)&&leaf[kind])
    controls.leaves=cfg.leaves.map((q,i)=>i===index?{...q,[kind]:false}:q);
  else return;
  return {patch:{fixingSettings:{...fix,structure:{...base.config,controls}}},impact:"移除所选装配及其联动件。"};
}
