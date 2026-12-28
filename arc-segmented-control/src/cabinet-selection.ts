import type { CabinetDraft, CabinetPart } from "./engineering-api";
import type { PriceRecord, MaterialCatalog, ModelKind } from "./price-library-api";
import type { BomRow, Sheet } from "./bom-data";
import {permitsLockSelection,pointCount} from "./door-lock-policy";
import { purchaseEntries, purchaseLimits } from "./purchase-selection";
import { compareProposal } from "./material-category-proposal";
import { hardware } from "./assembly-layout";
import { eligible, getSpec, isAE, ruleKey, type Spec } from "./fitting-layout";
import { rails, zone, insideModel } from "./interior-layout";
import { innerAvailable, inner, innerCodes, innerModel } from "./inner-door-layout";
import {plinthModel} from "./base-windows";
import { isRoof, outfitCodes } from "./outfit-layout";
import {projectRoof,roofModel,type ProjectMount} from "./cabinet-roof-choice";
import { initialCount, plateCode, eyeCode, wallCodes } from "./fixing-layout";
import { crossCodes, cross } from "./crossbar-layout";
import { rulesIn } from "./standard-config";
import { locateOnly } from "./fastening-layout";

export type PickProject = { project: string; draft: CabinetDraft; roofMount?:ProjectMount };
export type PickPage = "candidate" | "confirmed" | "trial" | "installed" | "all";
export type PickState = "已标配" | "可试装" | "已装配" | "待配置" | "缺少配套" | "尺寸不符" | "不适用" | "仅供参考" | "随件配套" | "互斥";
export type CabinetEntry = {
  recovery?:{quantity:number;slot?:string};
  preference?:import("./mount-quick").Choice;
  proof?:import("./assembly-evidence").Proof;custom?:boolean;
  p: PriceRecord; category: string; state: PickState; reason: string;
  installed?: Pick<CabinetPart,"perUnit"|"version"|"unit">; row?:BomRow; origin?:string; swap?:boolean; hint?:string;
  required?: string; local?: string; caption: string; sort: number; roofMount?:ProjectMount;
  wall?:{rule:import("./fixing-layout").WallRule;part:import("./fixing-layout").WallVariant};
  plinth?:Sheet["baseWindowRule"];
  lift?:import("./fixing-layout").LiftingRule;
  stay?:NonNullable<Sheet["stayRule"]>;
  lifter?:NonNullable<Sheet["liftRule"]>;
  control?:import("./cabinet-controls").ControlChoice;
  joint?:import("./hinge-layout").HingeJoint;
  foam?:import("./cabinet-foam").FoamChoice;
  plate?:import("./cabinet-plate").PlateChoice;
  strip?:import("./door-strip").StripChoice;
  brace?:import("./cabinet-brace").BraceChoice;
  bottom?:import("./cabinet-entry-standard").Bottom;
  roofMode?:"fitted"|"compare";
};
type Verdict = Pick<CabinetEntry, "state" | "reason" | "required">;
const {base, cover, weld} = outfitCodes;
const issue = (state: PickState, reason: string, required?: string): Verdict => ({state, reason, required});
export const cabinetLabel = (d: CabinetDraft) => d.model === "AE-202" ? "双开门" :
  d.doorHinge === "left" ? "单开门 · 左开" : d.doorHinge === "right" ? "单开门 · 右开" : "单开门";
export const dimensionLabel = (d: CabinetDraft) =>
  [d.dimensions.width, d.dimensions.height, d.dimensions.depth].map(v=>v || "—").join(" × ")+"\u00a0mm";
// The drawing identifier is a search/display alias. Keep the original name and BOM code.
export const pickerCode=(p:PriceRecord)=>locateOnly(p.code,p.version??0)?p.code+" · 图纸版":p.code||p.modelCode;
export const initialUnits = (p: PriceRecord, d: CabinetDraft, previous?:number) => d.parts.find(x=>x.id===p.id)?.perUnit ?? p.assemblyCount ??
  (p.code==="30102000002"?previous??pointCount({model:d.model,height:Number(d.dimensions.height)}):
    initialCount(p.code,d.model,d.dimensions.height,p.version,previous));

export const selectionLimits=(entry:CabinetEntry,sheet?:Sheet)=>entry.recovery?{min:entry.recovery.quantity,max:entry.recovery.quantity,step:1}:entry.control?{min:entry.control.count,max:entry.control.count,step:1}:entry.plate?{min:1,max:1,step:1}:entry.p.assemblyCount?{min:entry.p.assemblyCount,max:entry.p.assemblyCount,step:1}:entry.plinth?{min:1,max:countLimit(entry.p),step:1}:entry.foam?{min:entry.foam.count,max:entry.foam.count,step:1}:entry.brace?{min:entry.brace.count,max:entry.brace.count,step:1}:entry.wall?{min:entry.wall.rule.quantity,max:entry.wall.rule.quantity,step:1}:entry.bottom?{min:entry.bottom.count,max:entry.bottom.count,step:1}:sheet?purchaseLimits(entry.p,sheet):{min:1,step:1,max:countLimit(entry.p)};

export function cabinetSpec(d: CabinetDraft): Spec {
  return {...getSpec(d), gauge:d.sheetStock.door?.thickness, frameGauge:d.sheetStock.wrap?.thickness ?? d.sheetStock.body?.thickness};
}

// Same material families as quote_bom.dimensions. The project BOM rechecks every
// selection against the live catalog, configured rules and exact project revision.
function stockFamily(d: CabinetDraft) {
  if (d.cabinetMaterial) {
    const cabinet = d.sheetStock.body?.category ?? d.cabinetMaterial;
    return cabinet === "stainless" ? "stainless" : "steel";
  }
  if (d.mountMaterial) {
    // Historical sales orders chose a mounting plate before a cabinet was specified.
    const plate = d.sheetStock.mount?.category ?? d.mountMaterial;
    return plate === "stainless" ? "stainless" : "steel";
  }
  const body=d.sheetStock.body;
  if(!body?.thickness)return "";
  const grade=(body.grade || ({cold_rolled:"冷轧板",stainless:"不锈钢板",galvanized:"镀锌板"} as const)[body.category]).trim().toUpperCase();
  if(["SPCC","SECC","冷轧板","冷轧钢板","碳钢","碳钢板","普钢"].includes(grade))return "steel";
  if(["SUS304","SUS316","不锈钢板","不锈钢","不锈钢304","不锈钢316"].includes(grade))return "stainless";
  if(["SGCC","镀锌板"].includes(grade))return "galvanized";
  return "";
}

function candidate(p: PriceRecord, d: CabinetDraft, info: MaterialCatalog, spec: Spec, replacing?: string, roofMount?:ProjectMount,plinth=false): Verdict {
  if(!p.selectable)return issue("仅供参考","属于总成或参考模型，不能单独添加到整柜。");
  const {code,targets=[]}=p;
  if(!roofMount&&!targets.length)return issue("待配置","尚未指定适用柜型。请先在物料库核对适用范围。");
  const cabinet=info.cabinetIndex[d.model];
  if(!cabinet?.active || (!roofMount&&(p.applicable===false || !targets.some(t=>t==="*" || t===d.model || t===cabinet.parent)))){
    const names=targets.map(t=>info.cabinetIndex[t]?.name || t);
    return issue("不适用","当前适用范围为"+names.join("、")+"，未包含"+cabinetLabel(d)+"。");
  }
  // The special double-door adapter cannot be inferred from family/universal tags.
  if(!plinth&&!roofMount && d.model==="AE-202" && [eyeCode,plateCode,...Object.values(outfitCodes),...innerCodes].includes(code) &&
    !(code===weld && targets.includes(d.model) && p.modelCode===code && p.version===1))
    return issue("不适用","此版本未开放双开门独立装配。");
  const family=stockFamily(d);
  if(!family)return issue("待配置","请先补全柜体的板材牌号和厚度。");
  const rules=rulesIn(p,info,d.model);
  if(rules.length && !rules.some(rule=>!rule.variant || rule.variant===family))
    return issue("不适用","当前柜体材质与此型号的配置要求不符。");
  if(!p.meshUrl || !p.version || !p.fitting)
    return issue("待配置",!p.meshUrl?"当前版本缺少可用三维模型。":"尚未配置此模型的装配规则。");
  if(![d.dimensions.width,d.dimensions.height,d.dimensions.depth].every(v=>Number(v)>=1 && Number(v)<=10000) ||
    (d.model==="AE-101"&&!d.doorHinge))
    return issue("待配置","请先填写完整的柜体尺寸和开门方向。");
  if(roofMount){
    if(d.parts.some(i=>i.code===eyeCode))
      return issue("互斥","吊环与防雨顶共用柜顶空间。请先移出吊环，再试装防雨顶。");
    return issue("可试装","按装配规则随柜宽、柜深调整，整柜试装核对两块固定板和四孔位置。");
  }
  const rule=p.fitting.rules[ruleKey(spec,p.fitting.rules)];
  if(!hardware(p)){
    if(!rule?.enabled || !p.fitting.size)return issue("待配置","缺少"+cabinetLabel(d)+"的安装定位规则。");
    if(!eligible(rule,spec))return issue("尺寸不符","当前宽、高或深度超出了该物料的安装规则范围。");
  }
  if(insideModel(p) && rails[code]){
    const len=zone(spec,"left").recommended;
    if(!len)return issue("尺寸不符","柜深 "+spec.depth+" mm 无 D−23 标准扩展轨。");
    if(rails[code]!==len)return issue("尺寸不符","柜深 "+spec.depth+" mm 需 L"+len+" 扩展轨。");
  }
  if(crossCodes.includes(code) && !p.fitting.revision && spec.width<cross.width+2*(spec.frameGauge??0))
    return issue("尺寸不符","柜内净宽不足以容纳 "+cross.width+" mm 横装件。");
  const present=(code:string)=>d.parts.some(i=>i.code===code && i.id!==replacing);
  if(code===cover && !present(base))return issue("缺少配套","底座盖板需要先安装底座焊接总成。",base);
  if(innerModel(p) && code!==inner.codes.leaf && !present(inner.codes.leaf))
    return issue("缺少配套","请先选内门板，试装时将同时核对两款立柱。",inner.codes.leaf);
  if(code===plateCode)return issue("随件配套","吊环加强板由采购件中的 M12 吊环自动带入。");
  return issue("可试装", rails[code] ? "柜深 − 23 mm · 左右侧、顶底可选" : "");
}

export function cabinetEntries(records:PriceRecord[], info:MaterialCatalog, d:CabinetDraft, replacing?:string,
  kind:ModelKind="accessory",sheet?:Sheet, mount?:ProjectMount, wallRule?:import("./fixing-layout").WallRule) {
  const spec=cabinetSpec(d);
  const source=records.filter(p=>p.kind===kind&&(!isAE(d.model)||permitsLockSelection(p)));
  const rule=kind==="accessory"?projectRoof(d,mount):undefined;
  const roofs=source.filter(p=>p.code===weld);
  // Match the diagram by its full signature, never by an ambiguous name or code.
  const {groups}=compareProposal(source.map(p=>({...p,kind,targets:p.targets??[],version:p.version??0})));
  const mapped=new Map<string,{category:string;sort:number;caption:string}>();
  groups.forEach((g,index)=>g.leaves.forEach((l,position)=>{
    if(l.item)mapped.set(l.item.id,{category:g.name,sort:index*1000+position,caption:l.caption});
  }));
  const entries:CabinetEntry[]=source.map(p=>{
    const installed=d.parts.find(i=>i.id===p.id);
    const placement=installed?.cabinetMount;
    const revision=placement && "roofRevision" in placement ? placement.roofRevision : undefined;
    const local=placement?.model===d.model ? (revision?"随本柜尺寸调整":"仅本柜") : undefined;
    const assignment=mapped.get(p.id)??{category:p.purpose||"未分类",sort:groups.length*1000,caption:p.name};
    const canInspect=rule&&installed&&installed.version===p.version&&installed.perUnit===1&&
      !installed.fitOverrides&&!installed.placement&&roofModel(p)&&roofs.length===1;
    const roofMode:CabinetEntry["roofMode"]=!canInspect?undefined:projectRoof(d,placement)?"fitted":!placement?"compare":undefined;
    const roofMount=(!installed||roofMode)&&p.code===weld?rule:undefined;
    const variant=wallRule?.variants.find(v=>v.code===p.code&&p.modelCode===p.code&&p.version===wallRule.modelVersion);
    const wall=variant&&wallRule&&p.selectable&&p.meshUrl&&p.fitting&&!p.fitting.revision&&
      wallRule.scopes.includes(d.model==="AE-202"?d.model:d.model+":"+d.doorHinge)?{rule:wallRule,part:variant}:undefined;
    const plinth=mount&&plinthModel(p)&&sheet?.baseWindowRule?.scopes.includes(d.model==="AE-202"?d.model:d.model+":"+d.doorHinge)&&
      (!d.parts.some(q=>q.code===base)||!!d.fixingSettings?.outfit?.windows)?sheet.baseWindowRule:undefined;
    const lift=sheet?.liftingRule?.code===p.code?sheet.liftingRule:undefined;
    const trial=lift&&d.model==="AE-202"&&p.targets?.includes("AE-101")&&p.selectable&&p.modelCode==="AE-PUR-"+p.code&&
      p.version===lift.modelVersion&&!!p.meshUrl&&!!p.fitting&&info.cabinetIndex[d.model]?.active;
    const status=installed ? issue("已装配",roofMode==="compare"?"现装沿用原图孔距。点「试装新版规则」查看本柜尺寸和孔距变化。":local?"这里展示库内原模型。点「定位」查看随本柜尺寸变化的防雨顶。":
      installed.version!==p.version?"本柜沿用已装版本。点「定位」查看实际装配，零件预览显示库内最新模型。":"当前整柜已选用此型号。")
      : d.model==="AE-101"&&innerModel(p)&&(d.fixingSettings?.structure?.controls??sheet?.structurePlan?.controls?.config)?.leaves.some(l=>l.stop)
        ?issue("互斥","请先移除门限位器，再选配内门。")
      : isRoof(p.code)&&d.parts.some(i=>i.code===eyeCode)?issue("互斥","请先移除吊环和随装加强板。")
      : roofMount&&(roofs.length!==1||!roofModel(p))?issue("待配置","请核对焊接式防雨顶的物料、模型版本和装配规则。")
      : plinth?candidate({...p,applicable:true,targets:[d.model]},d,info,spec,replacing,undefined,true)
      : wall?candidate({...p,applicable:true,targets:[d.model]},d,info,spec,replacing)
      : trial?issue("可试装","双开门仅试装，暂不加工。")
      : candidate(p,d,info,spec,replacing,roofMount);
    if(plinth&&!installed&&status.state==="可试装"){
      if(spec.width<431||spec.depth<225)Object.assign(status,issue("尺寸不符","底座要求柜宽至少 431 mm，柜深至少 225 mm。"));
      else status.reason=p.code===base?"四面完整，可在板面开孔中选面开口。":"随开口安装。直接添加时按前、后、左、右依次开口。";
    }
    if(lift&&!installed&&status.state==="可试装"){
      const family=stockFamily(d);
      if(!["steel","stainless"].includes(family)||p.specification!==(family==="steel"?"普钢配置":"不锈钢配置"))
        Object.assign(status,issue("不适用","请选择与柜体材质相符的吊环。"));
      else if(lift.revision===1&&!(spec.height>=lift.minHeight!&&spec.height<=lift.maxHeight!))
        Object.assign(status,issue("尺寸不符","仅供柜高 "+lift.minHeight+"–"+lift.maxHeight+" mm 的重型箱体试装。"));
      else status.reason=lift.quantity===4?"顶板四角各 1 件，随装 4 块加强板。":"顶板两侧各 1 件，随装 2 块加强板。";
    }
    const existing=wall?d.parts.find(i=>wallCodes.includes(i.code)):isRoof(p.code)?d.parts.find(i=>isRoof(i.code)):undefined;
    const swap=!!existing&&status.state==="可试装";
    const hint=swap?"替换 "+existing.name:roofMode==="compare"?"现装原版 · 可对比新规则":!installed&&roofMount&&status.state==="可试装"?"随柜宽、柜深调整":undefined;
    if(wall)p={...p,name:wall.part.name};
    return {p,installed,custom:!!(installed?.fitOverrides||installed?.placement),local,roofMount,roofMode,swap,hint,lift,wall,plinth,...assignment,...status};
  });
  entries.sort((a,b)=>a.sort-b.sort || a.category.localeCompare(b.category,"zh-CN") || a.p.code.localeCompare(b.p.code));
  if(kind==="auxiliary")return sheet?purchaseEntries(entries,sheet,d,replacing):[];
  return entries;
}

export const inPickPage=(entry:CabinetEntry,page:PickPage)=>page==="all" ||
  (page==="installed" ? !!entry.installed : page==="candidate" ? !!entry.plate||!!entry.strip || !!entry.brace || !!entry.foam || entry.state==="可试装" :
    entry.proof?.grade===page&&(!!entry.installed||!!entry.plate||!!entry.strip||!!entry.brace||!!entry.foam||entry.state==="可试装"));
export function countLimit(p:PriceRecord) {
  if(innerCodes.includes(p.code) || isRoof(p.code) || p.code===base)return 1;
  if(wallCodes.includes(p.code)||p.code===cover)return 4;
  if(p.code===plateCode)return 2;
  return 12;
}

// Preflight and apply consume the very same change, including implicit followers,
// existing local placements and the removal of incompatible canopies / covers.
export function proposedParts(d:CabinetDraft,p:PriceRecord,quantity:number,catalog:PriceRecord[],replaceId?:string,roofMount?:ProjectMount) {
  const existing=d.parts.find(i=>i.id===p.id && i.version===p.version);
  if(roofMount && (!projectRoof(d,roofMount)||!roofModel(p)||quantity!==1||
    d.parts.some(i=>i.code===weld||i.code===eyeCode)||catalog.filter(i=>i.kind==="accessory"&&i.code===weld).length!==1))
    throw Error("请核对本柜已装件和 R2 防雨顶版本，每柜限一套。");
  const item:CabinetPart=existing?{...existing,perUnit:quantity}:{
    kind:"accessory",id:p.id,name:p.name,code:p.code,specification:p.specification,unit:p.unit,version:p.version,
    perUnit:quantity,origin:"engineering",state:"draft",partId:null,note:"",
  };
  if(roofMount)item.cabinetMount=roofMount;
  const replace=replaceId ?? (wallCodes.includes(p.code)?d.parts.find(i=>wallCodes.includes(i.code))?.id:undefined) ?? (isRoof(p.code)?d.parts.find(i=>isRoof(i.code))?.id:undefined) ?? p.id;
  const old=d.parts.find(i=>i.id===replace);
  const removeCover=old?.code===base && p.code!==base;
  const removePosts=old?.code===inner.codes.leaf && !innerCodes.includes(p.code);
  const parts=d.parts.flatMap(i=>i.id===replace?[item]:i.id===p.id || (removeCover && i.code===cover) ||
    (wallCodes.includes(p.code)&&wallCodes.includes(i.code)) || (removePosts && innerCodes.includes(i.code)) || (isRoof(p.code)&&isRoof(i.code)) ? [] : [i]);
  if(!old)parts.push(item);
  if(d.model==="AE-101" && p.code===inner.codes.leaf && innerAvailable(p)){
    for(const code of [inner.codes.post03,inner.codes.post0301]){
      if(parts.some(i=>i.code===code))continue;
      const matches=catalog.filter(r=>r.kind==="accessory" && r.code===code && innerAvailable(r));
      if(matches.length!==1)throw Error("缺少唯一可用的内门立柱 "+code+"，请核对配套物料。");
      const {id,name,version,unit,specification}=matches[0];
      parts.push({id,kind:"accessory",code,name,version,unit,specification,perUnit:1,origin:"engineering",state:"draft",partId:null,note:""});
    }
  }
  const releases=!roofMount && !existing && p.code===weld && p.confirmedMounts ?
    Object.fromEntries(Object.entries(p.confirmedMounts).map(([scope,rev])=>[scope+"|"+p.id,rev])):undefined;
  return {parts,releases};
}
