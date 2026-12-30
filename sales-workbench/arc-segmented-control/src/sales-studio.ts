import type { Specs, SelectionLine, AssemblyItem, DoorLockChoice, InnerEquipment } from "./selection-api";
import {manageExhibit, previewQuoteAssembly} from "./selection-api";
import {modelKinds, type ModelKind, type PricePart, type QuoteParts} from "./price-library-api";
import {cabinetValue, mountingPlate} from "./selection-mount-material";
import {publicText} from "./sales-gallery";
import type {ScenePool, SalesModel} from "./sales-scene";
import type {MobileMesh} from "./sales-mobile-mesh";

export type Context={quote:string;actor:string;line:SelectionLine;fields:Specs;pool:ScenePool;model:SalesModel;
  keyFor:(f:Specs)=>string;adopt?:(f:Specs)=>void;exit:()=>void;inbox?:boolean};
type Picked=Pick<PricePart,"id"|"revision"|"version"|"perUnit"|"name"> & {kind:ModelKind};
type Shape={width:string;height:string;depth:string;thickness:string;baseHeight:string;door:string;metal:string;
  finish:string;lock:DoorLockChoice;inner?:InnerEquipment;mount:Specs["mountMaterial"];picks:Picked[]};
export type Zone="body"|"door"|"base";
export type Paint=Record<Zone,string>;
export type Plan={id:string;name:string;spec:Shape;paint:Paint};
export type Lens={az:number;el:number;zoom:number;x:number;y:number;open:boolean;spread:boolean;clear:boolean;size:boolean};
export type Site={mode:"product"|"floor"|"wall"|"space";figure:boolean;grid:boolean;clearance:string;aisle:string;wallHeight:string};
export type Spot={node:number;xyz:number[];label:string};
export type Pin={id:string;plan:string;version:number;shape:string;at:number;role:"销售"|"模拟客户";type:string;text:string;spot?:Spot;
  lens:Lens;site:Site;state:"open"|"working"|"done";replies:{text:string;time:number}[]};
export type Cover={company:string;title:string;name:string;logo:string;enabled:boolean};
export type Desk={plans:Plan[];active:string;compare:string;cover:Cover;pins:Pin[];
  views:{id:string;name:string;data:Lens;site:Site}[];site:Site;origin:string;sequence:number};
export type Edition={version:number;time:number;reason:string;plan:Plan;revision:number;cover:Cover};
export type Archive={desk:Desk|null;versions:Edition[];seq:number};
export const uid=()=>Array.from(crypto.getRandomValues(new Uint32Array(3)),v=>v.toString(36)).join("-");
export const home:Lens={az:.51,el:.245,zoom:1,x:0,y:0,open:false,spread:false,clear:false,size:false};
export const original:Site={mode:"product",figure:false,grid:false,clearance:"",aisle:"",wallHeight:""};
export const colors:Record<string,string>={
  RAL7035:"#c5c8c4",RAL7022:"#4c4b44",RAL9005:"#202225",RAL7032:"#b8b7a8",RAL9016:"#f1f2ed",
  RAL5015:"#277cad",RAL7030:"#928e85",RAL7016:"#383f43",RAL7040:"#9ca6af",RAL9003:"#f6f6f6",
  RAL9002:"#dadbd5",RAL7038:"#b2b8b2",RAL5010:"#004c89",RAL9006:"#adb0b2",RAL9010:"#f4f2e7",
  RAL3020:"#b82820",RAL2004:"#e65818",RAL1003:"#f1b820",RAL6005:"#144738","拉丝本色":"#b6c1c9"
};
export const colorCode=(s:string)=>s.trim().toUpperCase().replace(/^RAL\s+/,"RAL");
export const publicName=(s:string,fallback:string)=>s.trim()&&publicText(s,30)?s.trim():fallback;
export const doorName=(d:string)=>d==="DOUBLE"?"双开门":d==="RIGHT_SINGLE"?"右单门":"左单门";
export const metalName=(s:string)=>s==="cold_rolled"?"冷轧板":s==="galvanized"?"镀锌板":s==="stainless"?"不锈钢板":s;
export const sizeName=(p:Plan)=>[p.spec.width,p.spec.height,p.spec.depth].join(" × ")+" mm";
export const pickPart=(part:PricePart,kind:ModelKind):Picked=>({kind,id:part.id,name:part.name,perUnit:part.perUnit,version:part.version,revision:part.revision});
export function fromSelection(ctx:Context):Plan{
  const f=ctx.fields;
  const metal=cabinetValue(f);
  const shade=colorCode(f.color||"")||(/SUS|stainless/.test(metal)?"拉丝本色":"");
  const split=f.requirements?.match(/^【展厅分色】门板 (.+?)，底座 (.+)$/m);
  const part=(s?:string)=>s&&s!=="随柜"?s:shade;
  return {id:"current",name:"当前选型",paint:{body:shade,door:part(split?.[1]),base:part(split?.[2])},spec:{
    width:f.width,height:f.height,depth:f.depth,thickness:f.thickness,baseHeight:f.baseHeight||"",
    door:f.model==="AE_DOUBLE"?"DOUBLE":f.frontDoor==="RIGHT_SINGLE"||ctx.model.spec.hinge==="right"?"RIGHT_SINGLE":"LEFT_SINGLE",
    metal,finish:f.finish||"",lock:f.doorLock||"stock",inner:f.innerEquipment,mount:f.mountMaterial||mountingPlate(ctx.line),
    picks:modelKinds.flatMap(kind=>f.catalogParts?.[kind]?.map(p=>pickPart(p,kind))??[])
  }};
}
export const physical=(p:Plan)=>JSON.stringify({...p.spec,finish:undefined});
export const design=(p:Plan)=>JSON.stringify([p.spec,p.paint]);
export function initial(plan:Plan):Desk{
  return {plans:[plan],active:plan.id,compare:"",sequence:0,cover:{enabled:false,company:"",logo:"",title:"",name:""},
    origin:design(plan),pins:[],views:[],site:original};
}
export function resume(desk:Desk|null,original:Plan):Desk{
  if(!desk)return initial(original);
  if(desk.origin===design(original))return desk;
  // Keep conversations pinned to their old revision. A stale proposal is never substituted for the live selection.
  const current=desk.plans.find(p=>p.id==="current");
  const previous=uid();
  const used=desk.pins.some(p=>p.plan==="current");
  const plans=desk.plans.filter(p=>p.id!=="current");
  if(current&&used)plans.push({...current,id:previous,name:"上次选型"});
  return {...desk,origin:design(original),active:"current",compare:"",plans:[original,...plans],
    pins:desk.pins.map(p=>p.plan==="current"?{...p,plan:previous}:p)};
}
export function fieldsOf(ctx:Context,plan:Plan,options?:AssemblyItem[]):Specs {
  const f=ctx.fields, s=plan.spec;
  const old=fromSelection(ctx);
  const double=s.door==="DOUBLE";
  const grade=s.metal==="SUS304"||s.metal==="SUS316"?s.metal:undefined;
  const material:Partial<Specs>=old.spec.metal===s.metal?{}:{
    material:grade||metalName(s.metal),cabinetMaterial:grade?"stainless":s.metal==="galvanized"?"galvanized":"cold_rolled",cabinetGrade:grade};
  const parts:QuoteParts={};
  for(const kind of modelKinds){
    parts[kind]=s.picks.filter(p=>p.kind===kind).map(p=>{
      const saved=f.catalogParts?.[kind]?.find(v=>v.id===p.id&&v.revision===p.revision);
      if(saved)return {...saved,perUnit:p.perUnit};
      const item=options?.find(v=>v.id===p.id&&v.kind===kind&&v.revision===p.revision);
      if(options&&!item)throw Error("附件适配已改变，请在方案中重新选择。");
      // A preview only consumes catalogue identity and quantity. Pricing is hydrated on explicit adoption.
      if(!item)return {...p,code:"",unit:"",measure:"",specification:"",price:null,basis:"参考价" as const,note:""};
      const {id,name,unit,specification,measure,code,version,revision,price,basis}=item;
      return {id,name,unit,specification,measure,code,version,revision,price,basis,note:"",perUnit:p.perUnit};
    });
  }
  const evidence={...f.evidence};
  for(const k of ["width","height","depth"] as const)if(f[k]!==s[k])delete evidence[k];
  const next:Specs={...f,...material,width:s.width,height:s.height,depth:s.depth,thickness:s.thickness,baseHeight:s.baseHeight,
    model:double?"AE_DOUBLE":"AE_SINGLE",frontDoor:s.door,rearDoor:"",doorLock:s.lock,innerEquipment:s.inner,
    catalogParts:parts,mountMaterial:s.mount,evidence,finish:s.finish};
  if(s.door!==old.spec.door)next.doorHinge="";
  if(old.paint.body!==plan.paint.body)next.color=plan.paint.body==="拉丝本色"?"":plan.paint.body;
  if(options){
    const notes=(f.requirements||"").split("\n").filter(t=>!t.startsWith("【展厅分色】")).join("\n");
    const different=plan.paint.door!==plan.paint.body||plan.paint.base!==plan.paint.body;
    const text=different?"【展厅分色】门板 "+(plan.paint.door||"随柜")+"，底座 "+(plan.paint.base||"随柜"):"";
    next.requirements=[notes,text].filter(Boolean).join("\n");
    next.salesAssembly=undefined;
  }
  return next;
}
export async function adoptFields(ctx:Context,plan:Plan){
  const raw=fieldsOf(ctx,plan);
  const check=await previewQuoteAssembly(ctx.quote,ctx.line.key,ctx.line.revision,raw,new AbortController().signal);
  if(!check.ready||check.invalid.length)throw Error(check.invalid[0]?.reason||check.message||"选配不兼容，请先调整。");
  if(check.doorLock&&check.doorLock.value!==plan.spec.lock&&plan.spec.lock!=="stock")throw Error("门锁适配已变化，请重新选择。");
  return fieldsOf(ctx,plan,check.options);
}
export function differences(a:Plan,b:Plan){
  const facts=(p:Plan)=>{
    const {spec:s,paint:c}=p;
    const lock=s.lock==="stock"?"标配":s.lock==="none"?"不装":s.lock==="MS813-pair"?"双 MS813":s.lock;
    return [doorName(s.door),sizeName(p),metalName(s.metal),s.thickness+" mm",lock,s.finish,c.body,c.door,c.base,
      (s.baseHeight||"0")+" mm",s.picks.map(i=>i.name+" × "+i.perUnit).join("、"),JSON.stringify(s.inner??{})];
  };
  const before=facts(a),after=facts(b);
  return ["门型","尺寸","板材","料厚","门锁","处理","柜体色","门板色","底座色","底座高","选配","内门配件"].flatMap((key,i)=>
    before[i]!==after[i]?[{key,a:i===11?"原配置":before[i]||"—",b:i===11?"已调整":after[i]||"—"}]:[]);
}
export const versionLabel=(n:number)=>"V"+String(n).padStart(2,"0");
export const stamp=(n:number)=>new Date(n).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
export const issue=(e:unknown)=>e instanceof Error?e.message:"暂时无法处理，请重试。";
export const api=<T,>(ctx:Context,action:string,values?:Record<string,unknown>)=>
  manageExhibit<T>(ctx.quote,ctx.line.key,{actor:ctx.actor,action:"studio-"+action,revision:ctx.line.revision,...values});
export type Historical={edition:Edition;mesh:MobileMesh};
