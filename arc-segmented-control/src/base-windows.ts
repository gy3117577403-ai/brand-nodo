import type {CabinetDraft,CabinetFace} from "./engineering-api";
import type {PriceRecord} from "./price-library-api";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {baseLength,defaultOutfit,outfitCodes,windowPattern as rule,sides,type BaseCut,type BaseSize,type OutfitPart,type OutfitSettings} from "./outfit-layout";

const {base,cover}=outfitCodes;
export function withBaseSize(settings:Fixing,{height,baseDepth,heightOverride}:BaseSize):Fixing{
  const setup:OutfitSettings=settings.outfit??defaultOutfit;
  const resized=height!==setup.height;
  // Keep centred cuts on the midline. User-positioned cuts keep their bottom datum.
  const windows=resized?setup.windows?.map(q=>Math.abs(q.v-setup.height/2)<.006?
    {...q,v:Math.round(height*50)/100}:q):setup.windows;
  const depthChanged=baseDepth?.depth!==setup.baseDepth?.depth||baseDepth?.anchor!==setup.baseDepth?.anchor;
  return {...settings,outfit:{...setup,windows,height,heightOverride,baseDepth,
    base:depthChanged?{...setup.base,along:0}:setup.base,approved:undefined}};
}
export function plinthModel(p:PriceRecord){
  return p.kind==="accessory"&&[base,cover].includes(p.code)&&p.modelCode===p.code&&p.version===rule.modelVersion&&
    !!p.selectable&&!!p.meshUrl&&!!p.fitting&&!!p.targets?.includes("AE-101");
}
export function baseBoards(d?:CabinetDraft|null,host?:OutfitPart):CabinetFace[]{
  const cfg=d?.fixingSettings?.outfit;
  if(d?(!cfg?.windows||!d.parts.some(p=>p.code===base)):!host?.windows)return [];
  const height=cfg?.height??host?.height??rule.baseHeight;
  const w=host?.width??Number(d?.dimensions.width)-1,depth=host?.depth??baseLength(Number(d?.dimensions.depth),cfg?.baseDepth);
  if(!(w>0&&depth>0&&height>0))return [];
  return rule.sides.map(s=>({id:"base-"+s,part:"base",name:"底座"+sides[s]+"面",axes:"外侧视图 · 向右、向上",
    width:s==="front"||s==="back"?w:depth,height,margin:2}));
}

// The number of plates is derived from the selected faces. Direct picking also
// reserves a real window on each requested face, keeping existing offsets.
export function syncPlinth(d:CabinetDraft,patch:Partial<CabinetDraft>,preferred?:string):Partial<CabinetDraft>{
  if(!patch.parts)return patch;
  const parts=patch.parts,had=d.parts.some(p=>p.code===base),has=parts.some(p=>p.code===base);
  const fixing:Fixing=patch.fixingSettings??d.fixingSettings??defaultFixing;
  const setup:OutfitSettings=fixing.outfit??defaultOutfit;
  const prev=d.fixingSettings?.outfit?.windows;
  if(!has){
    if(!had)return patch;
    const clean={...patch,parts:parts.filter(p=>p.code!==cover)};
    if(!fixing.outfit)return clean;
    // Plinth geometry and the combined drilling approval expire together.
    // The canopy settings and other fitting families are independent.
    const {base:mounting,sides,height}=defaultOutfit;
    return {...clean,fixingSettings:{...fixing,outfit:{...setup,base:{...mounting,drill:false},sides,height,
      heightOverride:undefined,windows:undefined,windowOrder:undefined,baseDepth:undefined,approved:undefined}}};
  }
  // An archived base without custom windows retains its original four cutouts.
  if(had&&!prev&&!patch.fixingSettings?.outfit?.windows)return patch;
  const qty=parts.find(p=>p.code===cover)?.perUnit??0;
  const source=patch.fixingSettings?.outfit?.windows??prev??[];
  if(prev&&source===prev&&qty===prev.length)return patch;
  const windows=source.slice(0,qty);
  const dims=patch.dimensions??d.dimensions;
  const order=preferred&&!windows.length&&rule.sides.includes(preferred)?
    [preferred,...rule.sides.filter(s=>s!==preferred)]:rule.sides;
  for(const side of order){
    if(windows.length>=qty)break;
    if(windows.some(q=>q.side===side))continue;
    const span=side==="front"||side==="back"?Number(dims.width)-1:baseLength(Number(dims.depth),setup.baseDepth);
    windows.push({side,u:span/2,v:setup.height/2,width:rule.width,height:rule.height});
  }
  // Preview the four mounting holes on first selection. Technical approval
  // remains tied to the current points, independent of the four face cuts.
  const mounting=had?setup.base:{...setup.base,drill:defaultOutfit.base.drill};
  return {...patch,fixingSettings:{...fixing,outfit:{...setup,base:mounting,approved:undefined,windows}}};
}

export function windowChange(d:CabinetDraft,side:string,cut?:BaseCut,record?:PriceRecord):Partial<CabinetDraft>{
  const fixing=d.fixingSettings,setup=fixing?.outfit;
  if(!setup?.windows||!fixing||!d.parts.some(p=>p.code===base))throw Error("请先选配完整底座");
  const windows=setup.windows.filter(q=>q.side!==side);
  if(cut)windows.push({...cut,automatic:setup.windows.find(q=>q.side===side)?.automatic??
    !setup.windows.some(q=>q.side===side)});
  windows.sort((a,b)=>rule.sides.indexOf(a.side)-rule.sides.indexOf(b.side));
  const parts=d.parts.filter(p=>p.code!==cover),existing=d.parts.find(p=>p.code===cover);
  if(windows.length){
    const perUnit=windows.length;
    if(existing)parts.push({...existing,perUnit});
    else {
      if(!record||record.code!==cover||!plinthModel(record))throw Error("未找到匹配的底座盖板，请核对物料版本");
      const {id,name,code,version,specification,unit}=record;
      parts.push({id,name,code,version,specification,unit,perUnit,kind:"accessory",state:"draft",origin:"engineering",note:"",partId:null});
    }
  }
  return {parts,fixingSettings:{...fixing,outfit:{...setup,windows,approved:undefined}}};
}
