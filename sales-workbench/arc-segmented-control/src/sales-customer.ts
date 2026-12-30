import type { SalesModel } from "./sales-scene";
import { catalogue, type Showcase } from "./sales-showcase";
import { cabinetCategory, cabinetLabel } from "./selection-mount-material";
import type { Specs } from "./selection-api";

export type ExhibitLine={
  key:string; index:number; label:string; blocked:string; revision:number; fields:Specs;
  load:()=>Promise<{model:SalesModel;proof:string}>;
};
export type SalesSource={
  collection:ExhibitLine[];
  quote:string; line:string; revision:number; proof:string; actor:string; seller:string; customer:string; fields:Specs;
  studio:()=>Showcase;
};
export type Settings={
  duration:15|30|45; vertical:boolean; subtitles:boolean; brand:boolean;
  client:boolean; customer:string; project:string;
  card:boolean; name:string; phone:string; highlights:string[];
};
export type Product=ReturnType<typeof product>;
const clean=(v:string|undefined,max=32)=>(v||"").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,max);
export const scopeOf=(s:SalesSource)=>JSON.stringify([s.actor,s.quote,s.line]);
export const cardKey=(s:SalesSource)=>"nodo.publicCard.1."+s.actor;
export function initialSettings(source:SalesSource,model:SalesModel):Settings {
  let name="",phone="";
  if(source.actor)try{
    const card=JSON.parse(localStorage.getItem(cardKey(source))||"null");
    if(card && typeof card.name==="string" && typeof card.phone==="string"){
      name=clean(card.name,18);phone=clean(card.phone,24);
    }
  }catch{/* A card is optional. */}
  const item=product(source,model);
  return {duration:30,vertical:false,subtitles:true,brand:true,client:false,
    customer:clean(source.customer,46),project:"",card:false,
    name:name || (/^(系统|管理员|admin)$/i.test(source.seller)?"":clean(source.seller,18)),
    phone,highlights:item.features.slice(0,2)};
}

// Positive list only. Never copy the originating quote, BOM records, drawing
// annotations, internal part numbers or the source product's filename into output.
export function product(source:SalesSource,model:SalesModel){
  const f=source.fields, spec=model.spec;
  const category=cabinetCategory(f);
  const grade=f.cabinetGrade || (/^SUS(?:304|316)$/i.test(f.material)?f.material.toUpperCase():"");
  const material=category==="stainless"?[grade,"不锈钢板"].filter(Boolean).join(" "):cabinetLabel(category)||"";
  const hand=spec.model==="AE-202"?"双开门":spec.hinge==="left"?"左单门":"右单门";
  const measures=[spec.width,spec.height,spec.depth];
  const dims=measures.join(" × ")+" mm";
  const gauge=Number(f.thickness)>0?Number(f.thickness)+" mm":"";
  const finish=clean(f.finish,22),color=clean(f.color,18);
  const legend=catalogue(model);
  const components=Array.from(model.roots.values());
  const has=(test:RegExp)=>components.some(p=>test.test(p.name));
  const lock=components.map(p=>p.name.match(/(?:^|[^A-Z0-9])(MS[- ]?\d{3,4})(?!\d)/i)?.[1]).find(Boolean);
  const features=[material,hand,
    legend.some(p=>p.layer==="inner")?"内门组件":"",
    legend.some(p=>p.layer==="mount")?"安装板":"",
    lock?lock.toUpperCase()+" 门锁":has(/门锁|大锁|小锁/)?"门锁组件":"",
    has(/密封条/)?"发泡密封条":"",has(/吊环/)?"吊环":"",
    has(/防雨顶/)?"防雨顶":"",has(/限位器/)?"门限位器":""
  ].filter(Boolean);
  return {model:spec.model,hand,measures,dims,gauge,material,finish,color,legend,features,
    incomplete:model.missing.length>0};
}
export function publicSettings(item:Product,draft:Settings){
  const customer=draft.client?clean(draft.customer,46):"";
  const project=draft.client?clean(draft.project,32):"";
  const name=draft.card?clean(draft.name,18):"", phone=draft.card?clean(draft.phone,24):"";
  const highlights=draft.highlights.filter(t=>item.features.includes(t)).slice(0,3);
  return {duration:draft.duration,vertical:draft.vertical,subtitles:draft.subtitles,brand:draft.brand,
    customer,project,contact:[name,phone].filter(Boolean).join("  ·  "),highlights};
}
export type PublicSettings=ReturnType<typeof publicSettings>;
export type Brief={item:Product;options:PublicSettings;version:string;date:string;logo?:HTMLImageElement};
export const notice=(p:Product)=>p.incomplete?"部分附件未展示，实际生产以双方确认图纸为准。":"本方案供产品选型参考，实际生产以双方确认图纸为准。";
export function wechat({item:p,options:o,version}:Brief,video:boolean,pdf:boolean){
  const lead=o.project?"这是为「"+o.project+"」准备的":"这是根据贵司需求准备的";
  const detail=Array.from(new Set([p.hand,p.material,...o.highlights].filter(Boolean)));
  return ["您好，"+lead+" AE 系列机柜方案（"+version+"）。",
    "宽 × 高 × 深为 "+p.dims+"，"+detail.join("、")+"。",
    video&&pdf?"视频展示了开门和装配过程，方案书第 3 页是分解图，第 4 页是尺寸图。":
      video?"视频中可以看到柜门开启和内部装配关系。":"方案书第 3 页是分解图，第 4 页是尺寸图。",
    p.incomplete?"部分附件未在模型中展示，具体配置以双方确认图纸为准。":"",
    "麻烦您重点看一下开门方向和安装空间，有需要调整的地方请告诉我。",o.contact].filter(Boolean).join("\n");
}
export const fileName=(b:Brief)=>"AE机柜_"+b.item.measures.join("×")+"_"+b.item.hand+"_"+b.version;
