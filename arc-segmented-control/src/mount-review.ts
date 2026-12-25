import type {Parameters,ParameterTemplate,RuleDraft} from "./mount-parameter-data";
import {leafHeight,policy,stockLock} from "./door-lock-policy";
import {automaticRod} from "./ae-linkage";
import {hardware,assemblySide} from "./assembly-layout";
import {axisLabel,doorLimit,returnPattern,returnBores} from "./hinge-layout";
import type {Sheet} from "./bom-data";
import {surfaces,templates} from "./datum-layout";
import {presets,baseRule,type Dim,type Mount,type Rule,type Spec} from "./fitting-layout";
import {loadPrices,materialRequest,modelKinds,type PriceRecord} from "./price-library-api";
import {choices} from "./reference-trial";
import {rulesIn,describeRule,modes} from "./standard-config";
import type {Changes} from "./review-pose";
import profile from "./ae-linkage.json" with {type:"json"};
import {refs} from "./control-layout";
import {locationName} from "./mount-placement";
import {registeredTrial} from "./fixing-layout";
import type {Directory} from "./mount-directory-data";

export const labels:Record<string,string>={"AE-101:left":"单门左开","AE-101:right":"单门右开","AE-202":"双开门",reference:"关联参考"};
export const states={pending:"待核对",draft:"已校正",confirmed:"已确认",issue:"需修改",missing:"待补资料",undefined:"待配置",reference:"仅参考",disabled:"已停用"};
export type State=keyof typeof states;
export type Result="pending"|"draft"|"confirmed"|"issue"|"missing";
export type Dims=Record<Dim,number>;
export type Edition={profile?:import("./profile-geometry").Profile;inherited?:Record<string,{scope:string;number:number;field:number}>;followers?:import("./ae-linkage").FollowerSet&{settings:import("./ae-linkage").DriveSettings};sites?:import("./surface-sites").Sites;windowRule?:import("./window-attachment").CoverRule;plinth?:import("./base-rule-data").BaseRule;roofKit?:{schema?:number;rules:import("./roof-kit-data").KitRules;parentRelease?:number};placement?:import("./mount-placement").Placement;baseRule?:import("./fitting-layout").Definition;fieldVersions?:Record<string,number>;parameters?:Parameters;number:number;moves:Changes;version:number;count:number;restore?:number};
export type RecordEntry={profileChange?:boolean;profileSamples?:import("./profile-geometry").Verification["results"];followerChange?:boolean;memberChanges?:import("./welded-assemblies").Member[];
  memberCheck?:{number:number;role:import("./welded-assemblies").Member;proof:string};baseChange?:boolean;kitChange?:boolean;internalParts?:import("./roof-kit-data").Role[];kitCheck?:{role:import("./roof-kit-data").Role;number:number};confirmedRelease?:number;parents?:{id:string;stamp:string;number:number}[];placementChange?:boolean;selected?:string[];remainingDraft?:RecordEntry;parameters?:Parameters;parameterDraft?:boolean;samples?:Dims[];scopeBatch?:number;actor:string;created:string;revision:number;state:Result;note:string;dims:Dims;moves:Changes;edition?:Edition;
  version:number|null;rule:number;link:number;matches:boolean;drawingMatch?:boolean};
export type ReviewCase=Pick<RecordEntry,"version"|"rule"|"link"|"revision">&{blocked?:boolean;followerReverse?:boolean;newPanel?:boolean;stamp:string;history:RecordEntry[];active?:Edition;template?:ParameterTemplate;parameterDraft?:RuleDraft;parameterHistory?:RuleDraft[]};
export type Index=Record<string,Record<string,ReviewCase>>;
export type Data=Awaited<ReturnType<typeof loadLibrary>>;
export type ProjectTrial={
  scope:string;dims:Dims;itemId?:string;initial?:Changes;
  preview:(item:PriceRecord,moves:Changes,signal:AbortSignal)=>Promise<Sheet>;
  apply:(item:PriceRecord,moves:Changes)=>void;
};
export type TrialRequest={id?:string;scope:string;project?:ProjectTrial};
export type Subject={tryScope?:boolean;project?:ProjectTrial;roofTrial?:import("./mount-roof-standard").TrialRule;item:PriceRecord;scope:string;entry:ReviewCase;area:string;place:string;type:string;
  state:State;current?:RecordEntry;rule?:Rule;ready:boolean;reason:string;usage:string[];key:string};

// The PDF roof is a separate project rule. A signed catalogue edition cannot approve it.
export async function withRoofSample(directory:Directory,items:PriceRecord[],signal:AbortSignal):Promise<Directory>{
  const roofs=items.filter(p=>p.code==="FJ.FYD.400.250"&&p.version===1&&p.modelCode===p.code);
  if(roofs.length!==1)return directory;
  const id=roofs[0].id;
  try{
    const book=await materialRequest<{scopes:string[];fingerprint:string;history:{revision:number;values:Record<string,unknown>}[]}>(
      "mount-trial",{operation:"roofStandard",action:"read",id,scope:"AE-101:left"},signal);
    const v=book.history.find(r=>r.revision===2)?.values;
    const tested={side:5,rear:20,low:25,rise:25,inset:20.5,subtract:105,datum:53.5,frontGap:40,rearGap:8,steel:1.5,gauge:1.5,diameter:7,slotX:12.5,slotY:10.5,seat:"plate"};
    if(book.fingerprint==="72cf0347ce6715725ef47aa1daee46220a0cde44b27368bd5d48f476680210e5"&&v&&
      Object.entries(tested).every(([k,n])=>v[k]===n)&&Array.isArray(book.scopes))
      return {...directory,roofSample:{id,scopes:book.scopes}};
  }catch(error){if(signal.aborted)throw error;}
  return directory;
}

export async function loadLibrary(signal:AbortSignal){
  const [index,directory,...lists]=await Promise.all([materialRequest<Index>("mount-reviews",undefined,signal),
    materialRequest<Directory>("mount-directory",undefined,signal),
    ...modelKinds.map(kind=>loadPrices(kind,undefined,signal))]);
  const info=lists[0].materialCatalog;
  if(!info||!lists.every(l=>l.canManage))throw new Error("请使用技术或管理员身份打开。");
  const items=lists.flatMap(l=>l.items);
  if(!directory.adaptations||items.some(p=>{
    const value=directory.adaptations?.[p.id];
    return !value||value.version!==(p.version??null)||value.managementVersion!==(p.managementVersion??0);
  }))throw Error("物料适配记录已更新，请重新读取。");
  const registry=directory.registry;
  if(registry&&registry.schema!==1)throw new Error("安装位置数据已更新，请刷新页面。");
  for(const p of items){
    const ref=registry?.models[p.id];
    if(ref&&((ref.version??null)!==(p.version??null)||(ref.modelCode??"")!==(p.modelCode??"")))
      throw new Error("板件或部件模型已更新，请刷新。");
  }
  for(const [id,cases] of Object.entries(index)){
    const p=items.find(m=>m.id===id);
    if(!p||!directory.links.groups[id]||Object.keys(cases).some(scope=>{
      const model=scope.split(":")[0];
      const assigned=scope==="reference"||p.targets?.some(t=>t==="*"||t===model||t===info.cabinetIndex[model]?.parent);
      const trial=info.cabinetIndex[model]?.active&&registeredTrial(p,scope,directory);
      return !(assigned||trial)||!directory.links.places[id+"@"+scope];
    })||
       Object.values(cases).some(c=>(p.version??null)!==c.version||(p.fitting?.revision??0)!==c.rule))
      throw new Error("读取期间物料版本有变化，请刷新。");
  }
  return {index,items,info,directory:await withRoofSample(directory,items,signal)};
}

const places:Partial<Record<NonNullable<Mount["hardware"]>,[string,string]>>={
  weld:["顶部与底座","顶板外侧 · 焊接式"],slope:["顶部与底座","顶板外侧 · FJD1"],
  base:["顶部与底座","底板外侧"],cover:["顶部与底座","底座"],
  short:["锁具与传动","门板内侧 · 联动锁杆"],long:["锁具与传动","门板内侧 · 联动锁杆"],
  hinge:["铰链与密封","前折边"],tube:["铰链与密封","门板 · 铰链折边"],seal:["铰链与密封","顶板、底板 · 前折边中缝"],
  wall:["壁挂与吊装","背板外侧"],plate:["壁挂与吊装","顶板内侧"],ring:["壁挂与吊装","顶板外侧"],
  innerDoor:["内门组件","内门组件"],crossbar:["柜内安装","—"],interior:["柜内安装","—"]
};
const subparts:Record<string,string>={
  "FJ.FYD.400.250.01":"防雨顶板 · 随焊接总成定位","FJ.FYD.400.250.02":"顶盖固定板 · 随焊接总成定位",
  "FJ.AE.DZ.500.100.250.01":"底座焊件 · 随底座总成定位","FJ.AE.DZ.500.100.250.02":"底座焊件 · 随底座总成定位",
  "TS015F3D001":"门提升器 · 门内自由边下部",
  "2519.000":"门限位器 · 长槽臂与滑座配合","FJ.JP.XCZJ.30":"开关支架 · 随行程开关定位",
  "JN-ATT-009-LIGHT":"原长灯 · 需核对柜内净宽","JN-ATT-009-LIMIT":"行程开关 · 门控联动"
};
export function parentAssembly(s:Subject,data:Data){
  const place=s.entry.active?.placement;
  if(!s.project&&place?.kind==="panel"&&place.host&&data.index[place.host.id]?.[s.scope])
    return {name:place.host.name,key:place.host.id+"@"+s.scope};
  if(s.ready||s.scope==="reference")return;
  const parent=[profile.outfitCodes.weld,profile.outfitCodes.base].find(k=>s.item.code.startsWith(k+"."));
  const item=parent&&data.items.find(p=>p.code===parent&&data.index[p.id]?.[s.scope]);
  return item?{name:item.name,key:item.id+"@"+s.scope}:undefined;
}
export const groups=["顶部与底座","锁具与传动","铰链与密封","门板附件","内门组件","柜内安装","壁挂与吊装","其他物料","参考模型"];
// An acknowledgement changes the review log, not the mounted model. Keep the
// canvas and focus stable, but always send the newest revision on a write.
export const viewRevision=(s:Subject)=>!s.tryScope&&s.current?.revision===s.entry.revision?
  s.current.confirmedRelease??s.entry.revision:s.entry.revision;
export const identity=(r:Subject)=>({id:r.item.id,scope:r.scope,stamp:r.entry.stamp,revision:r.entry.revision,
  ...(r.tryScope?{tryScope:true,managementVersion:r.item.managementVersion??0}:{})});
export const isMain=(s:Subject)=>s.scope!=="reference";
export function subjects(data:Data,onlyAdmitted=false){
  const out:Subject[]=[];
  for(const item of data.items){
    for(const [scope,entry] of Object.entries(data.index[item.id]??{})){
      if(onlyAdmitted&&!data.directory.adaptations?.[item.id]?.admitted?.includes(scope))continue;
      const spec:Spec=scope==="AE-202"?presets["AE-202"]:{...presets["AE-101"],hinge:scope.endsWith("left")?"left":"right"};
      const fit=entry.active?.placement?.kind==="panel"?entry.active.baseRule??item.fitting:item.fitting;
      const rule=fit&&baseRule(spec,fit.rules,0),d=fit?.datum,k=hardware(item);
      const reference=scope==="reference"||item.selectable===false;
      const available=!!(item.meshUrl&&item.version);
      const mapped=!!k||!!(rule&&fit?.size);
      const ready=!reference&&available&&(mapped||!!entry.newPanel)&&rule?.enabled!==false;
      const type=reference?"参考模型":!available?"待补模型":!mapped?"未定义":d?templates[d.mode]:k?"专用联动":entry.rule?"已保存规则":"预设规则";
      const match=choices.find(c=>c[0]===item.code);
      const reason=reference?(subparts[item.code]||match?.[4]||item.modelNote||"未绑定独立装配规则"):
        !available?"缺少可用的三维模型":!mapped&&!entry.newPanel?"此柜型尚未定义安装规则":!ready?"该规则已停用":"";
      const [area,place]=reference?["参考模型",subparts[item.code]?.split(" · ")[0]||"候选比对"]:
        k&&places[k]?places[k]!: [fit?.template==="lock"?"锁具与传动":fit?.template==="box"?"门板附件":"其他物料",
        rule?(d?surfaces[d.surface]:"门板")+(rule.side==="inside"?"内侧":"外侧"):"待定义"];
      const bind=data.directory.adaptations?.[item.id];
      const linked=bind?.available?.includes(scope)?bind.structural?"关联 AE03 安装板与 M8 固定点，不重复装板":
        bind.control==="bracket"?"随行程开关联动，每个开关 1 件":bind.control==="sensor"?"顶板 · 每扇门 1 件，联动开关支架":
        bind.control==="lamp"?"顶板 · 原长 987 mm，复用已有支承或联动灯支架":"":"";
      const head=entry.history.find(log=>!log.kitChange);
      const current=head?.matches&&!head.parents?.some(ref=>{
        const part=data.index[ref.id]?.[scope];
        return part?.stamp!==ref.stamp||(part.active?.number??1)!==ref.number;
      })?head:undefined;
      // Field releases are independent of the whole-part technical review.
      const verdict=current?.selected?entry.history.find(log=>log.matches&&!log.selected&&!log.kitChange):current;
      const legacyBase=k==="base"&&verdict?.state==="confirmed"&&!verdict.drawingMatch;
      const state:State=legacyBase?"pending":verdict&&verdict.state!=="pending"&&!(current?.selected&&verdict.state==="confirmed")?verdict.state:reference?"reference":!available?"missing":
        !mapped?"undefined":!ready?"disabled":"pending";
      const usage=reference?[]:rulesIn(item,data.info,spec.model).map(r=>modes[r.mode]+" · "+describeRule(r,data.items));
      const target=entry.active?.sites?.["0"]?.placement??entry.active?.placement;
      out.push({item,scope,entry,area,place:target?locationName(target):place,type,state,current,rule,ready,reason:linked||reason,usage,key:item.id+"@"+scope});
    }
  }
  const order=(s:Subject)=>groups.indexOf(s.area)*10+(hardware(s.item)==="weld"?-1:0);
  return out.sort((a,b)=>order(a)-order(b)||a.item.code.localeCompare(b.item.code,"zh-CN",{numeric:true})||
    a.item.id.localeCompare(b.item.id)||a.scope.localeCompare(b.scope));
}

export function example(s:Subject):Dims{
  const code=s.item.code,k=hardware(s.item),dual=s.scope==="AE-202";
  const depth=code in profile.interior.rails?Math.max(300,Number(code.split(".").pop())+100):
    k==="cover"?350:k==="weld"?250:300;
  return {width:dual?1000:600,height:k==="plate"||k==="ring"?1000:800,depth};
}

const side={top:"距顶",bottom:"距底",left:"距左",right:"距右",center:"居中偏移",hinge:"距铰链",latch:"距锁边",ratio:"按比例"};
const distance=(key:keyof typeof side,n:number)=>side[key]+" "+n+(key==="ratio"?"%":" mm");
const mm=(v:number)=>Number(v.toFixed(2))+" mm";
export function facts(s:Subject,m?:Mount,sheet?:Sheet){
  const out:[string,string][]=[],add=(key:string,v:string)=>out.push([key,v]);
  if(!s.ready){
    const {leaf,switchHoles,lightSize}=profile.controls;
    const code=s.item.code;
    if(code===refs.stop){
      add("门控预设",leaf.angle+"° · "+(leaf.stop?"默认带入":"选配"));
      add("门侧转轴",mm(leaf.pivot));add("支座进深",mm(leaf.back));
      add("支座横距",mm(leaf.seat));
    }else if(code===refs.bracket||code===refs.sensor){
      add("门控预设","随行程开关核对");add("开关孔距",mm(switchHoles));
      add("预压 / 行程",mm(leaf.press)+" / "+mm(leaf.travel));
    }else if(code===refs.lamp){
      add("原灯外形",lightSize.join(" × ")+" mm");add("试装短灯",mm(profile.controls.light.length));
    }
    const compare=choices.find(c=>c[0]===code);
    if(compare){add("对照件",compare[3]);add("核对要点",compare[4]);}
    return out;
  }
  if(s.rule){
    const r=s.rule,d=(s.entry.active?.baseRule??s.item.fitting)?.datum;
    add("水平",distance(r.across,r.x));add("垂直",distance(r.vertical,r.y));
    add("朝向",(r.turn*90+(d?.twist??0))+"°"+(s.scope==="AE-202"&&(!d||d.surface==="door")?" · "+(r.face==="right"?"右门":"左门"):""));
    if(d){
      add("基准点",d.pin.join(" / "));add("法向",d.normal.join(" / "));
      if(d.end)add("连接端",d.end.join(" / "));
      if(d.diameter)add("配合","轴 Ø"+d.diameter+" · 孔 Ø"+d.bore);
      if(d.depth)add("穿入",mm(d.depth));
      add("法向偏移",mm(d.offset));
    }
    for(const [key,lo,hi] of [["柜宽",r.minWidth,r.maxWidth],["柜高",r.minHeight,r.maxHeight],["柜深",r.minDepth,r.maxDepth]] as const)
      if(lo||hi)add(key,(lo??0)+" – "+(hi??"不限")+" mm");
  }
  if(!m||!sheet)return out;
  const p=m.outfit,fix=m.fix,h=sheet.hingePlan,config=sheet.linkage?.settings;
  add("安装",p&&!p.side?(p.face==="bottom"?"底板外侧":"顶板外侧"):assemblySide(m));
  if(p){
    if(p.kind==="base")add("宽 × 高 × 深",[p.width,p.height,p.depth].join(" × ")+" mm");
    else add("宽 × 深 × 高",[p.width,p.depth,p.height].join(" × ")+" mm");
    if(p.kind==="weld"||p.kind==="slope"){
      add("尺寸随动","柜宽 "+signed(p.width-sheet.spec.width)+" · 柜深 "+signed(p.depth-sheet.spec.depth));
      add("后伸",mm(p.front+p.depth-sheet.spec.depth));
      if(p.kind==="weld")add("原始坡向","门侧低 · 背侧高");
      else add("原始开口","朝柜后");
    }
    if(p.points.length){
      add("安装点",p.points.length+" 处 · Ø"+p.points[0].diameter+" mm");
      add("横 × 纵距",p.pitchX+" × "+p.pitchY+" mm");
    }
  }else if(m.direction){
    add("传动",m.direction===1?"MS821 · 上杆":"MS821 · 下杆");
    add("试装长度",mm(m.h)); add("中心距底",mm(m.y));add("原始朝向","扁杆立装 · 导向座朝门");
    if(config)add("长度模式",automaticRod(config,m.direction===1?"top":"bottom")?"随门高与传动轴":"指定长度");
  }else if(fix){
    add("固定点",[fix.x,fix.y,fix.z].join(" / ")+" mm");add("安装孔","Ø"+fix.diameter+" mm");
  }else if(m.inner){
    const cfg=sheet.fixingPlan?.innerDoor?.config;
    add("位置",m.inner.kind==="leaf"?"内门板":m.inner.hand==="left"?"左立柱":"右立柱");
    if(cfg){add("进深",mm(cfg.recess));add("轴距",mm(cfg.axis));}
    add("焊接点",m.inner.studs.length+" 处");
  }else if(m.interior){
    add("安装面坐标",mm(m.interior.u)+" / "+mm(m.interior.y));
    add("固定点",m.interior.points.length+" 处");
  }else if(m.crossbar){
    add("安装中心",m.crossbar.centre.join(" / ")+" mm");add("安装点",m.crossbar.points.length+" 处");
  }else if((m.hardware==="hinge"||m.hardware==="tube")&&h){
    add("距顶 / 底",mm(h.top)+" / "+mm(h.bottom));
    add("中心距底",h.levels.join(" · ")+" mm");add("铰链管",mm(m.tubeLength??21.2));
    if(h.axis)add("转轴",axisLabel(h.axis));
    add("开门上限",Math.min(doorLimit,h.axis?.previewLimit??doorLimit)+"°");
    if(m.hardware==="hinge")add("围板孔组",h.sides==="none"?"仅定位":returnPattern+" · 距侧边 "+returnBores.edge+" mm");
  }else if(m.hardware==="seal"){
    add("位置",m.index?"中缝下部":"中缝上部");add("中心距底",mm(m.y));
  }else if(m.profile==="lock"){
    add("门板净高","H − "+policy.doorDeduction+" = "+mm(leafHeight(sheet.spec)));
    add("本柜标配",stockLock(sheet.spec));
    add("换型","整组互斥，锁杆随 MS821");
    if(m.material.fitting?.trialLock)add("适用状态","仅试装定位 · 不开孔");
    if(m.material.code==="30102000002"){
      add("数量规则",sheet.spec.model==="AE-202"?"右主动门 2 把":"门高 < "+policy.singlePairAt+" mm 1 把，至 "+policy.rodAbove+" mm 2 把");
      if(sheet.spec.model==="AE-202")add(m.lockFrame?(m.lockFrame==="top"?"锁舌朝上扣顶框":"锁舌朝下扣底框"):"中缝锁扣","逐把待核 · 未确认不开孔");
    }
    add("连杆锁","门高 > "+policy.rodAbove+" mm");
    if(m.lockFrame==="top"||m.rule.vertical==="top")add("中心距顶",mm(leafHeight(sheet.spec)-m.y));
    else add("中心距底",mm(m.y));
    if(m.material.modelCode.includes("821"))add("传动轴","下偏 "+mm(profile.shaft));
  }
  return out;
}

function signed(n:number){return (n>=0?"+":"")+Number(n.toFixed(2));}
