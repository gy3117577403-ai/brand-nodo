import type {CabinetStock,SheetKey} from "./engineering-api";
import type {DoorBraceRule} from "./door-brace";

export type Measure={
  material:string;size?:string;gauge?:string;kg?:number;source?:string;pending?:string;
};
export type Fact=[string,string];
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
  const rho=density(material);
  if(!rho||!volume||!Number.isFinite(volume)||volume<=0)
    return {material,pending:!material?"缺材质":!rho?"密度待核":"缺实体体积"};
  return {material,kg:volume*rho/1e6,source};
}
export const kgText=(kg:number)=>kg<0.00005?"< 0.0001 kg":Number(kg.toFixed(4))+" kg";
export function weights(m:Measure,n:number,total?:number):Fact[]{
  const hint=m.pending||"待核",missing=hint.includes("待核")||hint==="待生成 CAD"?hint:"待核 · "+hint;
  const ok=m.kg!=null&&m.kg>0&&Number.isFinite(m.kg);
  const sum=total??(ok?m.kg!*n:undefined);
  return [["单重",ok?kgText(m.kg!):missing],
    ["合计重量",sum&&sum>0&&Number.isFinite(sum)?kgText(sum):"待核"]];
}
export const sheetNames={cold_rolled:"冷轧板",galvanized:"镀锌板",stainless:"不锈钢板"};
export function boardMetal(stock:CabinetStock|undefined,key:SheetKey){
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
export function braceMeasure(stock:CabinetStock|undefined,rule:DoorBraceRule,b:{length:number;count:number;endBore:number}):Measure{
  const t=stock?.brace?.thickness??rule.thickness;
  return {...metal(boardMetal(stock,"brace"),braceVolume(rule,t,b),"成形净体积"),gauge:gauges([t]),
    size:spanText([rule.width,rule.depth,b.length])};
}
export function bracePosition(height:number,length:number){
  return Number(((height-length)/2).toFixed(8));
}
