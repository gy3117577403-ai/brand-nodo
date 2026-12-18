import {hardware,assemblySide} from "./assembly-layout";
import type {Sheet} from "./bom-data";
import {surfaces,templates} from "./datum-layout";
import {presets,baseRule,type Dim,type Mount,type Rule,type Spec} from "./fitting-layout";
import {loadPrices,materialRequest,modelKinds,type PriceRecord} from "./price-library-api";
import {choices} from "./reference-trial";
import {rulesIn,describeRule,modes} from "./standard-config";
import type {Changes} from "./review-pose";
import profile from "./ae-linkage.json" with {type:"json"};
import {refs} from "./control-layout";
import type {Directory} from "./mount-directory-data";

export const labels:Record<string,string>={"AE-101:left":"单门左开","AE-101:right":"单门右开","AE-202":"双开门",reference:"关联参考"};
export const states={pending:"待核对",draft:"已校正",confirmed:"已确认",issue:"需修改",missing:"待补资料",undefined:"未定义",reference:"仅参考",disabled:"已停用"};
export type State=keyof typeof states;
export type Result="pending"|"draft"|"confirmed"|"issue"|"missing";
export type Dims=Record<Dim,number>;
export type Edition={number:number;moves:Changes;version:number;count:number;restore?:number};
export type RecordEntry={actor:string;created:string;revision:number;state:Result;note:string;dims:Dims;moves:Changes;edition?:Edition;
  version:number|null;rule:number;link:number;matches:boolean};
export type ReviewCase=Pick<RecordEntry,"version"|"rule"|"link"|"revision">&{stamp:string;history:RecordEntry[];active?:Edition};
export type Index=Record<string,Record<string,ReviewCase>>;
export type Data=Awaited<ReturnType<typeof loadLibrary>>;
export type Subject={item:PriceRecord;scope:string;entry:ReviewCase;area:string;place:string;type:string;
  state:State;current?:RecordEntry;rule?:Rule;ready:boolean;reason:string;usage:string[];key:string};

export async function loadLibrary(signal:AbortSignal){
  const [index,directory,...lists]=await Promise.all([materialRequest<Index>("mount-reviews",undefined,signal),
    materialRequest<Directory>("mount-directory",undefined,signal),
    ...modelKinds.map(kind=>loadPrices(kind,undefined,signal))]);
  const info=lists[0].materialCatalog;
  if(!info||!lists.every(l=>l.canManage))throw new Error("请使用技术或管理员身份打开。");
  const items=lists.flatMap(l=>l.items);
  for(const [id,cases] of Object.entries(index)){
    const p=items.find(m=>m.id===id);
    if(!p||!directory.links.groups[id]||Object.keys(cases).some(scope=>!directory.links.places[id+"@"+scope])||
       Object.values(cases).some(c=>(p.version??null)!==c.version||(p.fitting?.revision??0)!==c.rule))
      throw new Error("读取期间物料版本有变化，请刷新。");
  }
  return {index,items,info,directory};
}

const places:Partial<Record<NonNullable<Mount["hardware"]>,[string,string]>>={
  weld:["顶部与底座","柜顶 · 焊接式"],slope:["顶部与底座","柜顶 · FJD1"],
  base:["顶部与底座","柜体底部"],cover:["顶部与底座","底座侧面"],
  short:["锁具与传动","门内 · 联动锁杆"],long:["锁具与传动","门内 · 联动锁杆"],
  hinge:["铰链与密封","柜框铰链侧"],tube:["铰链与密封","门板铰链侧"],seal:["铰链与密封","双门中缝"],
  wall:["壁挂与吊装","柜体背板"],plate:["壁挂与吊装","顶板内侧"],ring:["壁挂与吊装","顶板外侧"],
  innerDoor:["内门组件","柜内 · 内门组"],crossbar:["柜内安装","柜内横装"],interior:["柜内安装","柜内安装面"]
};
const subparts:Record<string,string>={
  "FJ.FYD.400.250.01":"防雨顶板 · 随焊接总成定位","FJ.FYD.400.250.02":"顶盖固定板 · 随焊接总成定位",
  "FJ.AE.DZ.500.100.250.01":"底座焊件 · 随底座总成定位","FJ.AE.DZ.500.100.250.02":"底座焊件 · 随底座总成定位",
  "2519.000":"门限位器 · 长槽臂与滑座配合","FJ.JP.XCZJ.30":"开关支架 · 随行程开关定位",
  "JN-ATT-009-LIGHT":"原长灯 · 需核对柜内净宽","JN-ATT-009-LIMIT":"行程开关 · 门控联动"
};
export function parentAssembly(s:Subject,data:Data){
  if(s.ready||s.scope==="reference")return;
  const parent=[profile.outfitCodes.weld,profile.outfitCodes.base].find(k=>s.item.code.startsWith(k+"."));
  const item=parent&&data.items.find(p=>p.code===parent&&data.index[p.id]?.[s.scope]);
  return item?{name:item.name,key:item.id+"@"+s.scope}:undefined;
}
export const groups=["顶部与底座","锁具与传动","铰链与密封","门板附件","内门组件","柜内安装","壁挂与吊装","其他物料","参考模型"];
export const identity=(r:Subject)=>({id:r.item.id,scope:r.scope,stamp:r.entry.stamp,revision:r.entry.revision});
export const isMain=(s:Subject)=>s.scope!=="reference";
export function subjects(data:Data){
  const out:Subject[]=[];
  for(const item of data.items){
    for(const [scope,entry] of Object.entries(data.index[item.id]??{})){
      const spec:Spec=scope==="AE-202"?presets["AE-202"]:{...presets["AE-101"],hinge:scope.endsWith("left")?"left":"right"};
      const fit=item.fitting,rule=fit&&baseRule(spec,fit.rules,0),d=fit?.datum,k=hardware(item);
      const reference=scope==="reference"||item.selectable===false;
      const available=!!(item.meshUrl&&item.version);
      const mapped=!!k||!!(rule&&fit?.size);
      const ready=!reference&&available&&mapped&&rule?.enabled!==false;
      const type=reference?"参考模型":!available?"待补模型":!mapped?"未定义":d?templates[d.mode]:k?"专用联动":entry.rule?"已保存规则":"预设规则";
      const match=choices.find(c=>c[0]===item.code);
      const reason=reference?(subparts[item.code]||match?.[4]||item.modelNote||"未绑定独立装配规则"):
        !available?"缺少可用的三维模型":!mapped?"此柜型尚未定义安装规则":!ready?"该规则已停用":"";
      const [area,place]=reference?["参考模型",subparts[item.code]?.split(" · ")[0]||"候选比对"]:
        k&&places[k]?places[k]!: [fit?.template==="lock"?"锁具与传动":fit?.template==="box"?"门板附件":"其他物料",
        rule?(d?surfaces[d.surface]:"门板")+(rule.side==="inside"?"内侧":"外侧"):"待定义"];
      const current=entry.history[0]?.matches?entry.history[0]:undefined;
      const state:State=current&&current.state!=="pending"?current.state:reference?"reference":!available?"missing":
        !mapped?"undefined":!ready?"disabled":"pending";
      const usage=reference?[]:rulesIn(item,data.info,spec.model).map(r=>modes[r.mode]+" · "+describeRule(r,data.items));
      out.push({item,scope,entry,area,place,type,state,current,rule,ready,reason,usage,key:item.id+"@"+scope});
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
    const r=s.rule,d=s.item.fitting?.datum;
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
  add("安装",assemblySide(m));
  if(p){
    add("宽 × 深 × 高",[p.width,p.depth,p.height].join(" × ")+" mm");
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
    if(config)add("长度模式",config.automatic?"随门高与传动轴":"指定长度");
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
  }else if(m.hardware==="seal"){
    add("位置",m.index?"中缝下部":"中缝上部");add("中心距底",mm(m.y));
  }else if(m.profile==="lock"){
    add("中心距底",mm(m.y));
    if(m.material.modelCode.includes("821"))add("传动轴","下偏 "+mm(profile.shaft));
  }
  return out;
}

function signed(n:number){return (n>=0?"+":"")+Number(n.toFixed(2));}
