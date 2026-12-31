import {adapted, boardIds, type Directory, type AssemblyState} from "./mount-directory-data";
import {hands,handName} from "./assembly-evidence";
import {normalize,type Entry} from "./price-list-data";
import type {PriceRecord, MaterialCatalog} from "./price-library-api";
import {inZone} from "./material-zone";
import {excludedModel} from "./mount-scope-data";

export type Source="all"|"accessory"|"auxiliary";
export const sourceLabels:Record<Source,string>={all:"全部物料",accessory:"自制件",auxiliary:"采购件"};
export const isAE=(key:string)=>["AE","AE-101","AE-202"].includes(key);
export const sourceOf=(p:PriceRecord):Source=>p.kind==="accessory"?"accessory":"auxiliary";
export const sourceLabel=(p:PriceRecord)=>sourceLabels[sourceOf(p)];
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

export type Cell=AssemblyState&{key:string;done:boolean;counts:boolean};
const usable=new Set(["default","select","linked"]);
export const assemblyFilters=["随柜标配","选配可装","联动装配","部分匹配","未适配","仅试装","装配异常"] as const;
export const legend=[
  ["default","随柜 / 条件自动"],["select","选中装配"],["linked","跟随主件"],
  ["pending","未适配"],["trial","仅定位 / 试装"],["issue","装配异常"],["none","不适用"],
] as const;

function cell(p:PriceRecord,key:string,d?:Directory):Cell{
  const model=key.split(":")[0],record=d?.adaptations?.[p.id];
  const entry=d?.materialAssembly?.[p.id],state=entry?.doors[key];
  function result(label:string,why:string,kind:AssemblyState["kind"]="pending"):Cell{
    return {key,label,why,kind,config:"",preview:p.id,done:false,counts:kind==="issue"};
  }
  if(!p.targets?.some(t=>t==="AE"||t===model))return result("—",p.targets?.includes("*")?
    "通用资格不授予 AE 自动装配":"未关联此门型");
  if(!d)return result("读取中","正在读取装配规则");
  if(!state&&excludedModel(p)===model)return result("—","此门型不适用");
  if(!entry||!state||entry.version!==(p.managementVersion??0)||
     record&&(record.version!==(p.version??null)||record.managementVersion!==entry.version))
    return result("待同步","柜型、版本或配置已变化，请更新装配记录","issue");
  const done=usable.has(state.kind);
  // A projection is never a technical grant. Check the exact binding as well,
  // except for a structure price tier which points at the actual plate host.
  if(done&&!(state.preview===p.id?adapted(d,p,key):d.adaptations?.[state.preview]?.scopes.includes(key)))
    return result("匹配失效","装配记录与当前规格不一致","issue");
  const places=done?boardIds(d,state.preview+"@"+key).map(id=>d.places.find(v=>v.id===id&&v.active)?.name)
    .filter(place=>place&&place!=="未设置"&&place!=="未分类"&&!state.why.includes(place)):[];
  const why=places.length?state.why+" · "+places.join("、"):state.why;
  return {...state,why,key,done,counts:true};
}

export function verdict(row:Entry,scope:string,hand:string,d?:Directory){
  const p=row.p,parts=row.group?.paired?row.group.parts:[p];
  const general=!p.targets?.length?"未关联":p.targets.includes("*")?"通用物料":"待开发";
  const supported=isAE(scope)||!scope&&p.targets?.some(t=>isAE(t));
  const cells:Cell[]=supported?doors(scope,hand).map(key=>{
    const list=parts.map(part=>cell(part,key,d));
    if(list.length===1)return list[0];
    const missing=list.find(s=>s.kind==="issue")??list.find(s=>!s.done);
    const base=missing??list[0],counts=list.some(s=>s.counts);
    const why=list.map((s,i)=>(parts[i].kitPartName||parts[i].name)+" · "+s.why).join(" / ");
    if(missing&&counts)return {...base,counts,why,label:"配套不全",kind:"issue" as const,
      preview:list.find(s=>s.label!=="—")!.preview,guard:row.name+"必须成套保留"};
    return {...base,counts,why};
  }):[];
  const applicable=cells.filter(s=>s.label!=="—");
  const checked=applicable.filter(s=>s.done);
  const full=!!applicable.length&&checked.length===applicable.length;
  const issue=applicable.find(s=>s.kind==="issue");
  const partial=!!checked.length&&!full;
  const primary=issue??applicable[0];
  const label=issue?.label??(partial?"部分匹配":primary?.label??(supported?"不适用":general));
  const config=[...new Set(applicable.map(c=>c.config).filter(Boolean))];
  const guard=applicable.find(c=>c.guard)?.guard;
  const candidate=!!applicable.length&&parts.every(part=>d?.materialAssembly?.[part.id]?.candidate)
    &&applicable.every(c=>c.counts&&c.kind==="pending")&&!guard;
  return {label,cells,full,partial,specGap:false,candidate,guard,config,kind:primary?.kind,automatic:full};
}
export type Verdict=ReturnType<typeof verdict>;

export function matchesAssembly(value:Verdict|undefined,filter:string){
  if(!filter)return true;
  if(!value)return false;
  if(filter==="可自动装配")return value.automatic;
  if(filter==="部分匹配")return value.partial;
  if(filter==="安全清理")return value.candidate;
  const kind=({"随柜标配":"default","选配可装":"select","联动装配":"linked","未适配":"pending",
    "仅试装":"trial","装配异常":"issue"} as Record<string,string>)[filter];
  return value.cells.some(c=>c.counts&&c.kind===kind);
}

// Apply the same live status to the tag, its filter, and every member of a
// paired kit. The underlying price record and saved tree remain immutable.
export function configured(row:Entry,value?:Verdict):Entry{
  const configs=value?.config;
  if(!configs?.length||!value)return row;
  const details=[...new Set(value.cells.filter(c=>c.config).map(c=>c.why))];
  const tags={configs,config:configs.join("、"),details};
  const annotate=(r:Entry)=>({...r,...tags,text:r.text+" "+normalize(configs.join(" "))});
  return {...annotate(row),partFilters:row.partFilters?.map(annotate)};
}
