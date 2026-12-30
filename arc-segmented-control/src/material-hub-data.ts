import {adapted, type Directory} from "./mount-directory-data";
import {hands,handName} from "./assembly-evidence";
import type {Entry} from "./price-list-data";
import type {PriceRecord, MaterialCatalog} from "./price-library-api";
import {inZone} from "./material-zone";
import {excludedModel} from "./mount-scope-data";

export type Source="all"|"accessory"|"auxiliary"|"supplies";
export const sourceLabels:Record<Source,string>={all:"全部物料",accessory:"自制件",auxiliary:"采购件",supplies:"辅材"};
export const isAE=(key:string)=>["AE","AE-101","AE-202"].includes(key);
export const sourceOf=(p:PriceRecord):Source=>p.supplySource?"supplies":p.kind==="accessory"?"accessory":"auxiliary";
export const sourceLabel=(p:PriceRecord)=>p.supplySource?(p.kind==="accessory"?"自制辅材":"采购辅材"):sourceLabels[sourceOf(p)];
export const affiliation=(p:PriceRecord)=>!p.targets?.length?"未关联":p.targets.includes("*")?"通用物料":"已关联";
export const area=(p:PriceRecord)=>p.section||"待分类";
export const leaf=(p:PriceRecord)=>p.sectionGroup||p.purpose||p.category||"待分类";
export const areaKey=(p:PriceRecord)=>area(p)+"/"+leaf(p);
export const inArea=(p:PriceRecord,key:string)=>!key||area(p)===key||areaKey(p)===key;
export const doors=(scope:string,hand="")=>hands.filter(key=>scope==="AE-101"?
  key.startsWith("AE-101:")&&(!hand||hand===key):scope==="AE-202"?key==="AE-202":true);
export const doorName=(s:string)=>handName[hands.findIndex(k=>s===k)]||s;

export function assigned(p:PriceRecord,info:MaterialCatalog,scope:string){
  return inZone(p,info,scope)&&!(isAE(scope)&&p.targets?.includes("*")&&excludedModel(p)===scope);
}

export type Cell={key:string;label:string;why:string;done:boolean;counts:boolean};
function cell(p:PriceRecord,key:string,d?:Directory):Cell{
  const model=key.split(":")[0], record=d?.adaptations?.[p.id];
  const result=(label:string,why:string,done=false,counts=true)=>({key,label,why,done,counts});
  if(!p.targets?.some(t=>t==="AE"||t===model)){
    return result("—",p.targets?.includes("*")?"通用资格不授予 AE 自动装配":"未关联此门型",false,false);
  }
  if(!d)return result("读取中","正在读取匹配记录",false,false);
  if(adapted(d,p,key))return record?.linked?
    result("随件装配","随主件自动带入，无需单独选择",true,false):
    result("已匹配","已确认对应门型与当前模型版本",true);
  if(excludedModel(p)===model)return result("—","此门型不适用",false,false);
  if(record?.expired?.includes(key)||record&&(record.version!==(p.version??null)||record.managementVersion!==(p.managementVersion??0)))
    return result("已失效","模型、规则或柜型已变更，请重新核对");
  if(record?.linked)return result("待适配","请先核对配套主件",false,false);
  if(record?.available.includes(key))return result("待适配","已具备试装条件，尚未确认此门型");
  if(p.selectable===false)return result("仅参考","参考模型不单独装配",false,false);
  if(!p.meshUrl&&p.supplySource&&/密封胶|胶水|发泡液|胶带|清洗剂|涂料/.test(p.name))
    return result("无需装配","工艺耗材按实际用量核算",false,false);
  return result("待适配",!p.meshUrl?"缺少模型或安装基准":"未完成当前门型的装配规则");
}

export function verdict(row:Entry,scope:string,hand:string,d?:Directory){
  const p=row.p,parts=row.group?.paired?row.group.parts:[p];
  const general=!p.targets?.length?"未关联":p.targets.includes("*")?"通用物料":"待开发";
  const supported=isAE(scope)||!scope&&p.targets?.some(t=>isAE(t));
  const cells=supported?doors(scope,hand).map(key=>{
    const list=parts.map(part=>cell(part,key,d));
    if(list.length===1)return list[0];
    // A kit is complete only on the intersection of its members' live approvals.
    const missing=list.find(s=>s.label==="已失效")??list.find(s=>!s.done);
    const counts=list.some(s=>s.counts);
    return {...(missing??list[0]),counts,why:list.map((s,i)=>parts[i].name+" · "+s.why).join(" / "),
      label:missing?.label==="—"&&counts?"待适配":(missing??list[0]).label};
  }):[];
  const applicable=cells.filter(s=>s.label!=="—");
  const checked=applicable.filter(s=>s.done);
  const expired=applicable.some(s=>s.label==="已失效");
  const full=!!applicable.length&&checked.length===applicable.length;
  const label=expired?"已失效":full?(checked.every(s=>s.label==="随件装配")?"随件装配":"已匹配"):
    checked.length?"部分匹配":applicable.find(s=>s.counts)?.label??applicable[0]?.label??(supported?"不适用":general);
  return {label,cells,full,automatic:checked.some(s=>s.counts)&&!expired};
}
export type Verdict=ReturnType<typeof verdict>;
