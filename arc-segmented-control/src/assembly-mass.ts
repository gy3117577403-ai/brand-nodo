import type {CabinetStock,SheetKey} from "./engineering-api";
import {braceVariant,type DoorBraceRule} from "./door-brace";

export type Measure={
  material:string;size?:string;gauge?:string;kg?:number;source?:string;
};
export type Fact=[string,string];
export function parameter(value?:string|null){
  const s=value?.trim()??"";
  return /^(?:[-—–/]|0(?:\.0+)?(?:\s*(?:kg|mm))?|待核对?|(?:材料|材质|板厚)?待确认|未提供|未指定|未填写|图纸未注明|暂无数据|未单列|未知|未注明|多材质)$/.test(s)||
    /估算|推测|图纸待核|（图示）/.test(s)?"":s;
}
export function stockName(code:string,version?:number|null,value?:string|null){
  // V1 forming and unfolding drawings disagree on the wall bracket stock.
  if(code==="FJ.AE.HDXBGJ"&&(version??1)===1)return "";
  return parameter(value);
}
export const dimension=(v:number)=>Number(v.toFixed(4));
export const spanText=(values:number[])=>values.length&&values.every(v=>Number.isFinite(v)&&v>0)
  ?values.map(dimension).join(" × ")+" mm":undefined;
export const gauges=(values:(number|undefined)[])=>{
  const nums=Array.from(new Set(values.filter((v):v is number=>!!v&&v>0&&Number.isFinite(v))));
  return nums.length?nums.map(dimension).join(" / ")+" mm":undefined;
};

// kg per litre of solid metal. No finish, paint, packaging or cutting allowance.
// Steel 7.85, SUS304 7.93, SUS316 7.98. Never use an enclosure option to
// infer the alloy of a purchased mechanism or a multi-material assembly.
export function density(material:string){
  if(/配置|合金|多材质/.test(material))return;
  if(/冷轧|镀锌|碳钢/i.test(material))return 7.85;
  const grade=material.replace(/\s/g,"").replace(/^(304L?|316L?)不锈钢板?(?:·(?:SUS|AISI)?\1)?$/i,"$1");
  if(/^(?:不锈钢板?·?)?(?:(?:SUS|AISI)?304L?|06Cr19Ni10)$/i.test(grade))return 7.93;
  if(/^(?:不锈钢板?·?)?(?:(?:SUS|AISI)?316L?|06Cr17Ni12Mo2)$/i.test(grade))return 7.98;
  if(/不锈|stainless|待核/i.test(material))return;
  if(/SPCC|S[EG]CC|Q235|普钢|冷板/i.test(material))return 7.85;
}
export function metal(material:string,volume?:number,source="CAD 净体积"):Measure{
  material=parameter(material);
  const rho=density(material);
  if(!rho||!volume||!Number.isFinite(volume)||volume<=0)
    return {material};
  return {material,kg:volume*rho/1e6,source};
}
export const kgText=(kg:number)=>kg<0.00005?"< 0.0001 kg":Number(kg.toFixed(4))+" kg";
export function weights(m:Measure,n:number,total?:number|null):Fact[]{
  const valid=m.kg!=null&&m.kg>0&&Number.isFinite(m.kg)&&!!m.source&&
    ["CAD 净体积","成形净体积","原始 STEP 净体积","盖板净体积","弯角件图签"].includes(m.source);
  const sum=valid&&total!==null?total??m.kg!*n:undefined;
  return [["单重",valid?kgText(m.kg!):""],
    ["合计重量",sum&&sum>0&&Number.isFinite(sum)?kgText(sum):""]];
}
export const sheetNames={cold_rolled:"冷轧板",galvanized:"镀锌板",stainless:"不锈钢板"};
export function boardMetal(stock:CabinetStock|undefined,key:SheetKey){
  if(!stock)return "";
  const group=key==="door"||key==="mount"?key:"body";
  const value=stock?.[key]??stock?.[group];
  return [sheetNames[value?.category??(group==="mount"?"galvanized":"cold_rolled")],value?.grade].filter(Boolean).join(" · ");
}

export const innerBend=.3,cornerRadius=6.5;
// Developed section of the U includes two quarter annuli. Each free end
// has two R6.5 corners. A through hole pierces both flanges, a row hole one.
export function braceVolume(rule:DoorBraceRule,t:number,b:{length:number;count:number;endBore:number}){
  const outer=innerBend+t;
  const area=(rule.width*2+rule.depth-4*outer)*t+Math.PI*(outer**2-innerBend**2)/2;
  const cuts=4*cornerRadius**2*(1-Math.PI/4)+Math.PI*(b.count*rule.bore**2/4+b.endBore**2);
  return area*b.length-cuts*t;
}
export function braceMeasure(stock:CabinetStock|undefined,rule:DoorBraceRule,b:{length:number;count:number;endBore:number},code?:string):Measure{
  const v=braceVariant(code);
  // The fixed C and Z drawings have different flanges and holes. Do not
  // approximate either with the adjustable section's developed volume.
  if(v)return {material:v.material,gauge:gauges([v.thickness]),size:spanText([v.width,v.depth,v.length]),
    ...(v.unitKg!=null?{kg:v.unitKg,source:"弯角件图签"}:{})};
  const t=stock?.brace?.thickness??rule.thickness;
  return {...metal(boardMetal(stock,"brace"),braceVolume(rule,t,b),"成形净体积"),gauge:gauges([t]),
    size:spanText([rule.width,rule.depth,b.length])};
}
export function bracePosition(height:number,length:number){
  return Number(((height-length)/2).toFixed(8));
}
