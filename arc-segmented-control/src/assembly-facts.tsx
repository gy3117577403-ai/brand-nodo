import {useMemo} from "react";
import type {CabinetStock,SheetKey} from "./engineering-api";
import type {Sheet,BomRow} from "./bom-data";
import type {Spec,Mount,MeshData} from "./fitting-layout";
import type {StructureItem} from "./assembly-structure";
import {stripId,braceId,structureSlot,tubeId,pinId} from "./assembly-structure";
import {sizing} from "./structure-layout";
import {usesHingeJoint} from "./ae-assembly-policy";
import {braceStandard,braceVariant} from "./door-brace";
import {parameter,gauges,boardMetal,braceMeasure,spanText,weights,kgText,type Measure,type Fact} from "./assembly-mass";
import {installedMeasure,nativeMeasure,entryMeasure} from "./assembly-physical";
import type {TestInput,CheckView} from "./cabinet-selection-check";
import "./assembly-facts.css";

type Context={sheet:Sheet;stock?:CabinetStock;spec:Spec;cabinet?:MeshData;assets:Record<string,MeshData>};
type Entry={id:string;row?:BomRow;structure?:StructureItem;parts:Mount[]};
type Reading={m:Measure;n:number;sum?:number|null;unit?:string;sizeLabel?:string;extra?:Fact[]};

function structureMeasure(item:StructureItem,active:string,ctx:Context):Reading{
  const {sheet,cabinet,stock}=ctx,plan=sheet.structurePlan!,n=item.count;
  const id=item.id,key=id.slice("structure/".length);
  const joint=sheet.hingePlan?.joint;
  if(item.component)return {n,m:item.component,sizeLabel:"试装尺寸"};
  if(key.startsWith("inner-nut/")){
    const f=sheet.fixingPlan?.innerDoor?.parts.find(p=>p.item===item.owner)?.clamp;
    return {n,m:{material:"",size:f?"M6 × "+f.pitch+" · 对边 "+f.flats+" × 高 "+f.nutHeight+" mm":undefined},sizeLabel:"试装尺寸"};
  }
  if(joint&&id===tubeId)return {n,m:{material:"",size:spanText([joint.length]),gauge:gauges([1.5])},sizeLabel:"管长"};
  if(joint&&id===pinId)return {n,m:{material:"",size:"Ø"+joint.rule.pinDiameter+" × "+joint.rule.pinLength+" mm"},
    sizeLabel:usesHingeJoint(sheet.spec,sheet.hingePlan)?"直径 × 长度":"试装尺寸"};
  const b=plan.panels?.brace;
  const strip=plan.panels?.strips,rule=plan.doorStripRule;
  if(id===stripId&&strip&&rule){
    return {m:{material:rule.material,size:spanText([strip.length]),gauge:gauges([rule.thickness])},n,
      sizeLabel:"单根长度",extra:[["截面",spanText([rule.width,rule.depth])!]]};
  }
  if(id===braceId&&b){
    const r=plan.doorBraceRule??braceStandard,v=braceVariant(plan.panels?.config.braceVariant);
    const section=v??r;
    return {m:{...braceMeasure(stock,r,b,v?.code),size:spanText([b.length])},n,sizeLabel:"单根长度",
      extra:[["截面",(v?v.profile+" 型 · ":"")+spanText([section.width,section.depth])!]]};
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
    // Never extrapolate one leaf to a second, unverified leaf.
    const m:Measure=chosen&&(kg.length===n||id!==active)?chosen:
      {material:chosen?.material??boardMetal(stock,key as SheetKey)};
    const gauge=key==="wrap"?plan.wrap:key==="mount"?plan.gauge.mount:key==="door"?plan.gauge.door:
      key==="top"?plan.panel.top:plan.panel.bottom;
    return {n,m:{...m,material:m.material||(key==="mount"?plan.mountPlateRule?.material??"":""),gauge:gauges([gauge]),size:spanText(dims)},sum:total??null,
      unit:different&&id===active?kgText(v[parts.findIndex(p=>p.id==="door")].kg!)+" / "+kgText(v[parts.findIndex(p=>p.id==="door_right")].kg!):undefined};
  }
  const text=key==="stud"?"M8 × 32 mm":key==="earth"?"M6 × 14 mm":id===tubeId?undefined:
    item.name.includes("种焊")?"M6 × 16 mm":undefined;
  return {n,m:{material:"",size:text}};
}
function lifterMeasure(r:NonNullable<Sheet["liftRule"]>,n:number):Reading{
  return {n,m:{material:"碳钢",size:spanText([r.width,r.height])},sizeLabel:"固定板尺寸"};
}
function selected(entry:Entry,active:string,ctx:Context):Reading{
  const {sheet,assets}=ctx,{row,id}=entry;
  if(sheet.liftRule?.hardware&&id.startsWith("lift-kit/")){
    const r=sheet.liftRule,k=r.hardware;
    return {n:k.count,m:{material:"",size:id.endsWith("/stud")?"M"+k.diameter+" × "+k.length+" mm":
      id.endsWith("/sleeve")?"Ø"+k.sleeveOD+" × "+r.standOff+" mm":"M"+k.diameter}};
  }
  if(sheet.liftRule&&id.startsWith("control/lift/")&&sheet.structurePlan?.controls?.config.leaves[+id.split("/")[2]]?.liftR1)
    return lifterMeasure(sheet.liftRule,1);
  const stay=sheet.stayRule;
  if(stay&&id.startsWith("control/stop/")&&sheet.structurePlan?.controls?.config.leaves[+id.split("/")[2]]?.stopR1){
    return {n:1,m:{material:"",size:stay.arm+" × "+stay.width+" mm",gauge:stay.gauge+" mm"},sizeLabel:"限位臂尺寸"};
  }
  if(entry.structure)return structureMeasure(entry.structure,active,ctx);
  if(row){
    const mounts=entry.parts;
    const current=mounts.find(v=>v.id===active)??mounts[0];
    const m=installedMeasure(row,current,assets[id]);
    return {m,n:row.perUnit};
  }
  if(id==="entry"){
    const bottom=sheet.structurePlan?.entry,plate=entryMeasure(bottom);
    if(plate)return {m:plate,n:bottom!.plates.length};
  }
  if(id==="foam"||id==="foam-lap"){
    const f=sheet.linkage?.foam,r=sheet.linkage?.settings.foamRule;
    if(r?.meeting&&f?.strip!=null){
      if(id==="foam-lap")return {n:1,m:{material:"PU",size:f.strip+" mm"},sizeLabel:"纵条长度",extra:[["截面","R"+r.meeting.radius]]};
      return {n:2,m:{material:"PU",size:f.left+" mm"},sizeLabel:r.meeting.leftOpen?"左三边长度":"左圈长度",
        extra:[[r.meeting.rightOpen?"右三边长度":"右圈长度",f.right+" mm"],["搭边纵条",f.strip+" mm"],["本柜合计",f.perUnit+" mm"],["截面","R"+r.radius]]};
    }
    if(r&&f)return {n:f.loops??1,m:{material:"PU",size:f.perDoor==null?"":f.perDoor+" mm"},sizeLabel:"单圈长度",
      extra:[["合计长度",f.perUnit==null?"":f.perUnit+" mm"],["截面","R"+r.radius]]};
    return {n:sheet.spec.model==="AE-202"?2:1,m:{material:""}};
  }
  return {m:{material:""},n:1};
}
function Facts({reading}:{reading:Reading}){
  const {m,n,sum,unit,extra,sizeLabel}=reading;
  const list:Fact[]=[];
  list.push([sizeLabel??"尺寸",parameter(m.size)]);
  if(extra)list.push(...extra);
  list.push(["材质",parameter(m.material)]);
  if(!["单圈长度","左三边长度","左圈长度","纵条长度","试装尺寸","直径 × 长度"].includes(sizeLabel??""))list.push([sizeLabel==="管长"?"壁厚":"板厚",parameter(m.gauge)]);
  const [single,total]=weights(m,n,sum);
  if(unit)list.push(["单重 · 左 / 右",unit]);
  else list.push(single);
  list.push(total);
  const note=single[1]&&m.source?m.source+" · 本柜 "+n+" 件合计":undefined;
  return <dl className="asm-measure" aria-label="规格与重量" title={note}>
    {list.map(([key,value])=><div key={key} data-wide={value.length>17||undefined}>
      <dt>{key}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}
export function SelectionFacts({input,test}:{input:TestInput;test:CheckView}){
  const {result,assets}=test;
  const id=input.entry.p.id;
  const reading=useMemo(()=>{
    if(!result)return;
    const {sheet,plan}=result;
    if(input.entry.lifter)return lifterMeasure(input.entry.lifter,input.qty);
    if(input.entry.bottom){
      const entry=sheet.structurePlan?.entry,m=entryMeasure(entry);
      if(m&&entry)return {m,n:entry.plates.length};
    }
    const row=sheet.rows.find(r=>r.id===id&&!r.depth);
    if(row)return selected({id,row,parts:plan.mounts.filter(p=>p.material.id===id)},"",{sheet,assets,spec:plan.spec});
  },[result,id,input.entry.bottom,input.entry.lifter,input.qty,assets[id]]);
  return reading?<Facts reading={reading}/>:null;
}
export function AssemblyFacts({entry,active,...ctx}:Context&{active:string;entry:Entry}){
  const value=useMemo(()=>selected(entry,active,ctx),
    [entry.id,active,ctx.sheet,ctx.stock,ctx.cabinet,ctx.assets[entry.id]]);
  return <Facts reading={value}/>;
}
