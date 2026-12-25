import {rails} from "./interior-layout";
import {plinthModel} from "./base-windows";
import samples from "./assembly-samples.json" with {type:"json"};
import type {Subject} from "./mount-review";
import type {Directory} from "./mount-directory-data";
import type {CabinetEntry} from "./cabinet-selection";

export const hands=["AE-101:left","AE-101:right","AE-202"] as const;
export const handName=["单门左开","单门右开","双开门"];
export const proofLabels={confirmed:"人工确认",partial:"部分确认",trial:"试装通过",pending:"待复核",
  issue:"有问题",missing:"待补资料",undefined:"待配置",disabled:"已停用",reference:"仅参考",draft:"已校正",unknown:"未读取"};
export type Grade=keyof typeof proofLabels;
export type Proof={grade:Grade;label:string;detail:string};
export function proof(grade:Grade,detail="",label:string=proofLabels[grade]):Proof{return {grade,detail,label};}
const records:Record<string,{group:string;stamps:Record<string,string>}>=samples.items;
const sources:Record<string,{date:string;test:string;pending:string}>=samples.sources;
const builtins:Record<string,string>={
  "ae/bottom/formed-entry":"三种凸台规格 · 6.6 mm 差异待核",
  "ae/bottom/flat-entry":"螺柱方向与密封件待核，双开带底座仅核空间",
  "ae/door/foam":"R6 与转角，双开中缝仍待核",
  "ae/door/foam-seam":"中缝侧 15 mm 与左门搭边纵条待核",
  "ae/door/lift":"每扇 1 件 · 提升斜座、固定方式和实际提升量待核",
  "ae/door/stay":"每扇 1 套 · 上框 150.6 mm · 90° · 固定孔位、锁止配合待核",
  "ae/inside/depth-rail":"D−23 · 四面定位，夹紧端、后端微量重合、灯夹和开关支架固定方式待核",
  "ae/back/mount-plate":"安装板 · 15 mm 折边待核",
  "ae/door/strip":"横装 · 随弯角件孔距，固定件待核",
  "ae/door/brace":"长度与排孔 · Ø6 端孔待核",
  "ae/door/outer":"门缝、板厚和开启顺序",
  "ae/box-weld/m8":"按柜宽分档 · 安装板宽度基准待核",
  "ae/box-weld/earth":"前折边 20 / 90 mm · 距底 20 mm",
  "ae/inner-door/side-studs":"立柱随外门方向 · 焊点待核",
  "ae/back/wall":"三款壁挂件 · 小壁挂件待核",
  "ae/top/m12":"吊环加强板 · 锁紧与承载能力待核",
  "ae/outfit/fasteners":"每组四点联动 · 螺栓长度及锁紧方式待核",
  "ae/base/windows":"侧面开孔与盖板联动 · 柜底安装孔距待核",
  "ae/door/hinge-joint":"铰链管与插销 · 零间隙、凸焊与供货待核"
};
export function structureProof(rule:{family?:string;revision:number;scopes:string[]},scope:string){
  if(rule.family==="ae/door/hinge-joint"&&rule.revision===2&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R2 · 动静铰链与插销联动 · 零间隙、凸焊与插销供货待核");
  if(rule.family==="ae/back/wall"&&rule.revision===2&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R2 · 上下或左右安装 · 紧固、密封与承载待核");
  if(rule.family==="ae/top/m12"&&rule.revision===2&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R2 · 柜深分档 · 顶板孔位、锁紧与承载能力待核");
  if(rule.family==="ae/base/windows"&&rule.revision===2&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R2 · 默认进深 D−20 · 前后孔距为底座进深减 70 mm · 四面开孔与盖板联动");
  if(rule.family==="ae/door/foam-seam"&&rule.revision===3&&scope==="AE-202"&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R3 · 左右门三边发泡，保留搭边纵条，端部衔接待核");
  if(rule.family==="ae/door/foam-seam"&&rule.revision===2&&scope==="AE-202"&&rule.scopes.includes(scope))
    return proof("trial","结构规则 R2 · 右门三边，横条距锁边 15 mm，端部衔接待核");
  const note=rule.family&&Object.hasOwn(builtins,rule.family)&&builtins[rule.family];
  return note&&rule.revision===1&&rule.scopes.includes(scope)?proof("trial","结构规则 R1 · "+note):proof("pending");
}
export function confirmed(s:Subject){
  const c=s.current;
  return !!(s.ready&&s.state==="confirmed"&&c?.state==="confirmed"&&c.matches&&c.actor?.trim()&&Number.isFinite(Date.parse(c.created))&&!c.selected&&!c.kitChange&&
    !s.entry.blocked&&s.entry.version===(s.item.version??null)&&s.entry.rule===(s.item.fitting?.revision??0));
}
export function statusFor(s:Subject,d:Directory):Proof{
  const c=s.current;
  if(confirmed(s)&&c){
    const size=c.dims?[c.dims.width,c.dims.height,c.dims.depth].join(" × ")+" mm":"";
    const date=new Date(c.created);
    const when=Number.isFinite(+date)?date.toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}):"";
    const v="V"+(s.entry.active?.number??c.confirmedRelease??1);
    return proof("confirmed",[v,c.actor,when,size].filter(Boolean).join(" · "),
      s.item.code==="FJ.FYD.400.250"?"原版已确认":"已确认");
  }
  const grade=s.state==="confirmed"?"pending":s.state;
  const binding=d.adaptations?.[s.item.id];
  if((binding?.control||binding?.structural)&&binding.scopes.includes(s.scope)&&
     binding.version===s.item.version&&binding.managementVersion===(s.item.managementVersion??0)&&
     (grade==="undefined"||grade==="reference"))
    return proof("pending",s.reason,binding.linked?"联动待核":"待复核");
  if(grade!=="pending"||!s.ready||s.entry.blocked||s.entry.revision||s.entry.history.length||
    s.entry.parameterDraft||s.entry.active?.number&&s.entry.active.number!==1||
    s.entry.version!==s.item.version||s.entry.rule!==(s.item.fitting?.revision??0))
    return proof(grade,s.reason||c?.note||(s.entry.history.length&&!c?"历史记录与现版不匹配":""));
  const lift=d.liftingRule,p=s.item;
  if(lift?.revision===2&&p.selectable&&p.version===lift.modelVersion&&p.targets?.includes("AE-101")&&
     ((p.code===lift.code&&p.modelCode==="AE-PUR-"+p.code)||(p.code===lift.plate&&p.modelCode===p.code)))
    return structureProof(lift,s.scope);
  const lifter=d.liftRule;
  if(lifter&&p.code===lifter.code&&p.modelCode===p.code&&p.version===lifter.modelVersion&&p.meshUrl)
    return structureProof(lifter,s.scope);
  const stay=d.stayRule;
  if(stay&&p.code===stay.code&&p.modelCode===p.code&&p.version===stay.modelVersion&&p.meshUrl)
    return structureProof(stay,s.scope);
  const rail=d.railRule;
  if(rail&&p.selectable&&p.version===rail.modelVersion&&p.modelCode===p.code&&p.meshUrl&&rail.lengths.includes(rails[p.code]))
    return structureProof(rail,s.scope);
  const wall=d.wallRule;
  if(wall?.revision===2&&p.selectable&&p.version===wall.modelVersion&&p.modelCode===p.code&&p.meshUrl&&
     wall.variants.some(v=>v.code===p.code))return structureProof(wall,s.scope);
  const plinth=d.baseWindowRule;
  if(plinth?.revision===2&&plinth.modelVersion===s.item.version&&plinthModel(s.item))
    return structureProof(plinth,s.scope);
  // A sample identifies an exact material binding and hand. It never writes to the review log.
  const ref=Object.hasOwn(records,s.item.code)&&records[s.item.code];
  if(!ref||!ref.stamps[s.scope]||ref.stamps[s.scope]!==s.entry.stamp)return proof("pending");
  const rule=ref.group==="joint"?d.hingeJointRule:ref.group==="wall"?d.wallRule:
    ref.group==="lift"?d.liftingRule:ref.group==="inside"?d.innerPostRule:null;
  if(ref.group==="joint"&&rule?.family==="ae/door/hinge-joint"&&rule.revision===2)
    return structureProof(rule,s.scope);
  if(rule!==null&&(!rule||rule.revision!==1||!rule.scopes.includes(s.scope)))return proof("pending");
  const source=sources[ref.group];
  if(!source)return proof("pending");
  const detail=[source.date,source.test,source.pending].join(" · ");
  return ref.group==="replacement"?proof("pending",detail,"仅定位"):proof("trial",detail);
}
export function summarize(rows:Proof[],detail:string):Proof{
  if(!rows.length)return proof("undefined",detail);
  const n=rows.filter(p=>p.grade==="confirmed").length;
  if(n)return proof(n===rows.length?"confirmed":"partial",detail,(n===rows.length?"已确认 ":"部分确认 ")+n+"/"+rows.length);
  const worst=(["issue","missing","unknown","draft","pending","undefined","disabled","trial","reference"] as Grade[])
    .find(g=>rows.some(r=>r.grade===g))??"pending";
  return proof(worst,detail);
}
export function chosenProof(e:CabinetEntry,scope:string,saved:Proof|undefined,roof?:Directory["roofSample"]):Proof{
  const rule=e.lifter??e.stay??e.plinth??e.plate?.rule??e.strip?.rule??e.brace?.rule??e.foam?.rule??e.bottom?.rule??(e.lift?.revision===2?e.lift:undefined);
  if(e.installed&&e.installed.version!==e.p.version)return proof("pending","已装版本与库内版本不同");
  if(e.foam&&scope==="AE-202"&&(!e.foam.rule.meeting||structureProof(e.foam.rule.meeting,scope).grade!=="trial"))
    return proof("pending","双开中缝规则需核对");
  if(rule)return structureProof(rule,scope);
  if(e.roofMount&&e.roofMode!=="compare"){
    return "roofRevision" in e.roofMount&&e.roofMount.roofRevision===2&&e.p.version===1&&
      e.p.code==="FJ.FYD.400.250"&&roof?.id===e.p.id&&roof.scopes.includes(scope)&&hands.some(k=>k===scope)?
      proof("trial","PDF R2 · 仅用于本柜试装，独立于原装配规则","R2 试装通过"):proof("pending");
  }
  if(e.joint?.manual&&e.joint.length!==25)return proof("pending","非标配管长需按本柜复核");
  if(e.custom||e.local||e.roofMode==="compare"&&saved?.grade!=="confirmed")
    return proof("pending","本柜配置需单独核对");
  return saved??proof("unknown");
}
export function unitPrice(e:CabinetEntry){
  const p=e.p;
  if(p.priceHidden||p.price==null||!String(p.price).trim()||!Number.isFinite(Number(p.price)))return "";
  return "¥"+Number(p.price).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:4})+(p.unit?"/"+p.unit:"");
}
