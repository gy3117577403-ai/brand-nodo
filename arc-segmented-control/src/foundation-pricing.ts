import {doorNames, type Family, type Foundation, type RecordOption} from "./series-data";

export const groups={series:"产品系列",material:"板材材质",finish:"表面处理",color:"色号"};
export type Group=keyof typeof groups;
export type Rate=RecordOption & {
  amount:string; basis:string; note:string; category:string; density:string; condition:string; effective?:string;
  grade?:string; priceOnly?:boolean; mountOnly?:boolean; conflict:boolean; shared:boolean; rateRevision?:number;
};
export type Catalog={
  families:Family[]; groups:Record<Foundation,Rate[]>; token:string; revision:string; editable:boolean; canPrice:string[];
};
export type Row={value:string; code:string; label:string; scope:string; info:string; active:boolean;
  issue:string; family?:Family; rate?:Rate};
export type Terms={price:string; basis:string; note:string};
export type Sheet={density:string;category:string;effectiveFrom:string};
export type Write={code:string;activate?:boolean;price?:string;basis?:string;note?:string;entry?:RecordOption;sheet?:Sheet};
export type Info={used:boolean; links:string[];history:{actor:string;stamp:string;action:string;before?:string;after?:string;basis?:string}[]};
export type Result={title:string; codes:string[]; batch:number};
export const textures=["平光","橘纹"];
export const unit=(kind:Group)=>kind==="material"?"元/kg":"元/㎡";
export const clean=(v:string)=>v.normalize("NFKC").trim();
export const valid=(v:string)=>/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/.test(v)&&Number(v)>0;
export const fmt=(v?:string)=>v!=null&&v!==""?Number(v).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:4}):"待补价";
export const permitted=(kind:Group,c:Catalog)=>kind!=="series"&&c.canPrice.includes(kind==="material"?"sheet":"coating");
export const activeRate=(kind:Group,r?:RecordOption)=>kind!=="series"&&(kind==="material"||
  (kind==="finish"?r?.code!=="无"&&r?.rate===r?.code:!!r?.surcharge));
export function terms(r?:Rate):Terms {
  return {price:r?.amount?String(Number(r.amount)):"",basis:r?.basis||"业务价",note:r?.note||""};
}
export function sheet(r?:Rate):Sheet {
  return {density:r?.density||"",category:r?.category||(r?.code.startsWith("SUS")?"不锈钢板":"冷轧板"),effectiveFrom:r?.effective||""};
}
// Same 4-decimal unit as the price ledger. Round once, including negative adjustments.
const fixed=(s:string)=>BigInt((s.split(".")[0]||"0")+(s.split(".")[1]||"").padEnd(4,"0"));
function decimal(n:bigint) {
  if(n<=0n)return "";
  const digits=n.toString().padStart(5,"0");
  return (digits.slice(0,-4)+"."+digits.slice(-4)).replace(/\.?0+$/,"");
}
export function adjust(old:string,mode:string,v:string) {
  if(mode==="set")return valid(v)?v:"";
  if(old==="0"&&mode==="delta"&&valid(v))return v;
  if(!valid(old)||!valid(v.replace(/^-/,"")))return "";
  const n=fixed(old), offset=fixed(v.replace(/^-/,""))*(v.startsWith("-")?-1n:1n);
  return decimal(mode==="delta"?n+offset:(n*(1000000n+offset)+500000n)/1000000n);
}
export function colorRate(c:Catalog,r:RecordOption,texture:string,extra:string) {
  const f=c.groups.finish.find(f=>f.code===texture);
  if(!f?.active||(r.allow?.length&&!r.allow.includes(texture)))return "—";
  if(f.conflict)return "价格冲突";
  if(!valid(f.amount)||(r.surcharge&&!valid(extra)))return "待补价";
  return fmt(decimal(fixed(f.amount)+(r.surcharge?fixed(extra):0n)));
}
export function pricesFor(c:Catalog,r:RecordOption,extra:string) {
  return textures.map(name=>name+" "+colorRate(c,r,name,extra)).join("　");
}
export function viewRows(c:Catalog,k:Group):Row[] {
  if(k==="series")return c.families.map(f=>({family:f,value:f.value,code:f.code,label:f.label,
    scope:f.profile.doors.map(d=>doorNames[d]).join(" · ")||"未设门型",
    info:f.profile.materials.join(" / ")||"全部材质",active:f.active&&f.profile.enabled,
    issue:f.issues.filter(t=>/缺产品|面价/.test(t)).join(" · ")}));
  return c.groups[k].map(r=>{
    const scope=k==="material"?(r.mountOnly?"仅安装板":r.gauges?.length?r.gauges.join(" / ")+" mm":"不限料厚"):
      (r.allow?.length?r.allow.join("、"):k==="color"?"全部喷涂":r.code==="无"?"—":"全部材质");
    const info=k==="material"?(r.density?r.density+" g/cm³":"—"):k==="finish"?
      (r.code==="无"?"—":r.rate||"—"):r.surcharge?"+"+fmt(r.amount):"—";
    const amounts=k==="color"?pricesFor(c,r,r.amount):"";
    return {rate:r,code:r.grade||r.code,value:r.code,label:r.label,scope,info,active:r.active,
      issue:r.issue||(amounts.includes("价格冲突")?"价格冲突":amounts.includes("待补价")?"待补价":"")};
  });
}
export function impact(c:Catalog,k:Group,r:Row) {
  if(r.family)return r.family.children.length+" 个子型号 · "+r.family.configs.length+" 项标准配置目标";
  if(k==="material"){
    if(r.rate?.mountOnly)return "安装板用料 · 按重量计价";
    const count=c.families.filter(f=>f.usable&&(!f.profile.materials.length||f.profile.materials.includes(r.value))).length;
    return count+" 个可选系列 · 板件按重量计价";
  }
  if(k==="finish"){
    const codes=c.groups.finish.filter(f=>f.active&&f.rate===r.value).map(f=>f.code);
    const count=c.groups.color.filter(t=>t.active&&(!t.allow?.length||t.allow.some(x=>codes.includes(x)))).length;
    return r.value==="无"?"不计喷涂费用":codes.length+" 种工艺 · "+count+" 个可选色号按喷涂面积计价";
  }
  return "仅此色号 · 工艺单价加一次附加价";
}
