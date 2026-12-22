import {useMemo} from "react";
import type {CabinetStock,SheetKey} from "./engineering-api";
import type {Sheet,BomRow} from "./bom-data";
import type {Spec,Mount,MeshData} from "./fitting-layout";
import type {StructureItem} from "./assembly-structure";
import {braceId,structureSlot,tubeId} from "./assembly-structure";
import {sizing} from "./structure-layout";
import {braceStandard} from "./door-brace";
import {gauges,boardMetal,braceMeasure,spanText,weights,kgText,type Measure,type Fact} from "./assembly-mass";
import {installedMeasure,nativeMeasure,entryMeasure} from "./assembly-physical";
import type {TestInput,CheckView} from "./cabinet-selection-check";
import "./assembly-facts.css";

type Context={sheet:Sheet;stock?:CabinetStock;spec:Spec;cabinet?:MeshData;assets:Record<string,MeshData>};
type Entry={id:string;row?:BomRow;structure?:StructureItem;parts:Mount[]};
type Reading={m:Measure;n:number;sum?:number;unit?:string;sizeLabel?:string;extra?:Fact[]};

function structureMeasure(item:StructureItem,active:string,ctx:Context):Reading{
  const {sheet,cabinet,stock}=ctx,plan=sheet.structurePlan!,n=item.count;
  const id=item.id,key=id.slice("structure/".length);
  const b=plan.panels?.brace;
  if(id===braceId&&b){
    const r=plan.doorBraceRule??braceStandard;
    return {m:{...braceMeasure(stock,r,b),size:spanText([b.length])},n,sizeLabel:"单根长度",
      extra:[["截面",spanText([r.width,r.depth])!]]};
  }
  const size=sizing(sheet.spec,plan.outerDoorRule);
  const side=active===structureSlot(id,1)?1:0;
  const parts=cabinet?.parts.filter(p=>p.id===key||key==="door"&&p.id==="door_right")??[];
  const board=["door","top","bottom","mount","wrap"].includes(key);
  if(board){
    const dims=key==="door"?size.leaf:key==="wrap"?size.wrap:key==="mount"?[plan.width,plan.height]:size.board(plan.wrap);
    const v=parts.length===n?parts.map(p=>nativeMeasure(p,stock)):[];
    const kg=v.map(m=>m.kg).filter((k):k is number=>k!=null);
    const different=kg.length===2&&Math.abs(kg[0]-kg[1])>1e-7;
    const total=kg.length===n?kg.reduce((a,b)=>a+b,0):undefined;
    const chosen=v.find((_,i)=>parts[i].id===(side?"door_right":key));
    const m:Measure=chosen??{material:boardMetal(stock,key as SheetKey),pending:"待生成 CAD"};
    const gauge=key==="wrap"?plan.wrap:key==="mount"?plan.gauge.mount:key==="door"?plan.gauge.door:
      key==="top"?plan.panel.top:plan.panel.bottom;
    return {n,m:{...m,gauge:gauges([gauge]),size:spanText(dims)},sum:total,
      unit:different&&id===active?kgText(v[parts.findIndex(p=>p.id==="door")].kg!)+" / "+kgText(v[parts.findIndex(p=>p.id==="door_right")].kg!):undefined};
  }
  const text=key==="stud"?"M8 × 32 mm":key==="earth"?"M6 × 14 mm":id===tubeId?undefined:
    item.name.includes("种焊")?"M6 × 16 mm":undefined;
  return {n,m:{material:"",size:text,pending:"缺实重"}};
}
function selected(entry:Entry,active:string,ctx:Context):Reading{
  const {sheet,assets,spec}=ctx,{row,id}=entry;
  if(entry.structure)return structureMeasure(entry.structure,active,ctx);
  if(row){
    const mounts=entry.parts;
    const current=mounts.find(v=>v.id===active)??mounts[0];
    const m=installedMeasure(row,current,assets[id],spec);
    return {m,n:row.perUnit};
  }
  if(id==="entry"){
    const bottom=sheet.structurePlan?.entry,plate=entryMeasure(bottom);
    if(plate)return {m:plate,n:bottom!.plates.length};
  }
  if(id==="foam")return {n:sheet.spec.model==="AE-202"?2:1,m:{material:"发泡条",pending:"缺每米重量"}};
  return {m:{material:"",pending:"缺档案"},n:1};
}
function Facts({reading}:{reading:Reading}){
  const {m,n,sum,unit,extra,sizeLabel}=reading;
  const list:Fact[]=[];
  if(m.size)list.push([sizeLabel??"尺寸",m.size]);
  if(extra)list.push(...extra);
  list.push(["材质",m.material&&m.material!=="图纸未注明"?m.material:"待核"]);
  if(m.gauge)list.push(["板厚",m.gauge]);
  const [single,total]=weights(m,n,sum);
  if(unit)list.push(["单重 · 左 / 右",unit]);
  else list.push(single);
  list.push(total);
  const note=m.source?m.source+" · 本柜 "+n+" 件合计":undefined;
  return <dl className="asm-measure" aria-label="规格与重量" title={note}>
    {list.map(([key,value])=><div key={key} data-wide={value.length>17||undefined}>
      <dt>{key}</dt><dd>{value}</dd>
    </div>)}
    {m.source?.includes("估算")&&<div className="asm-estimate"><dt>重量依据</dt><dd>{m.source}</dd></div>}
  </dl>;
}
export function SelectionFacts({input,test}:{input:TestInput;test:CheckView}){
  const {result,assets}=test;
  const id=input.entry.p.id;
  const reading=useMemo(()=>{
    if(!result)return;
    const {sheet,plan}=result;
    if(input.entry.bottom){
      const entry=sheet.structurePlan?.entry,m=entryMeasure(entry);
      if(m&&entry)return {m,n:entry.plates.length};
    }
    const row=sheet.rows.find(r=>r.id===id&&!r.depth);
    if(row)return selected({id,row,parts:plan.mounts.filter(p=>p.material.id===id)},"",{sheet,assets,spec:plan.spec});
  },[result,id,input.entry.bottom,assets[id]]);
  return reading?<Facts reading={reading}/>:null;
}
export function AssemblyFacts({entry,active,...ctx}:Context&{active:string;entry:Entry}){
  const value=useMemo(()=>selected(entry,active,ctx),
    [entry.id,active,ctx.sheet,ctx.stock,ctx.cabinet,ctx.assets[entry.id]]);
  return <Facts reading={value}/>;
}
