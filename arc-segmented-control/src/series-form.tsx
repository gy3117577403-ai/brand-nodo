import { useRef, type ReactNode } from "react";
import { NumberField } from "./arc/number-field/number-field";
import { selectedSeries, seriesLabel, snapshotSeries } from "./product-series";
import { type Specs, kindNames } from "./selection-api";
import { axes, axisNames, type Family, useSeriesBook } from "./series-data";

export function useFamilyOptions(f:Specs, local:{value:string;label:string}[] = []) {
  const source=useSeriesBook();
  const series=source.book?.rows??snapshotSeries;
  const product=selectedSeries(f,series);
  const family=source.book?.rows.find(r=>r.value===product?.value);
  const original=seriesLabel(f,series)||(f.kind?kindNames[f.kind]:"");
  const legacy=!product&&original&&(!local.length||f.series);
  const value=product?.value??(legacy?"historical":local.length?f.kind:"");
  const options=[
    ...(legacy?[{value:"historical",label:original,disabled:true}]:[]),
    ...series.filter(item=>item.value===value||source.book?.rows.some(r=>r.value===item.value&&r.usable))
      .map(item=>({value:item.value,label:item.label,disabled:!source.book||!!source.error||
        !source.book.rows.some(r=>r.value===item.value&&r.usable)})),
    ...local,
  ];
  function changes(row:Family) {
    if(value===row.value||!f.kind&&!f.series&&!f.model)return [];
    const details=["切换系列后，按新系列重新匹配标准配置和适配物料。"];
    if(f.frontDoor&&!row.profile.doors.includes(f.frontDoor))details.push("门型将重新选择。");
    if(f.material && (row.value==="AE" || f.series==="AE" ||
      row.profile.materials.length&&!row.profile.materials.includes(f.material)))details.push("原柜体材质与板料选择需重新核对。");
    const count=Object.values(f.catalogParts||{}).reduce((n,parts)=>n+(parts?.length||0),0);
    if(count || f.materialBom || f.bomPlan)details.push((count?count+" 项已选物料及":"")+"原装配关系将清除，请重新选配。");
    for(const axis of axes) {
      const [lo,hi]=row.profile.bounds[axis], size=Number(f[axis]);
      if(size && ((lo&&size<Number(lo))||(hi&&size>Number(hi))))details.push(axisNames[axis]+"度超出新系列范围，保留原值待核对。");
    }
    if(row.value!=="AE")details.push("该系列的自动核价待接入，不能沿用 AE 价格。");
    return details;
  }
  return {source,series,product,profile:family?.profile,selector:{source,options,value,changes,model:f.model}};
}

export function allowDoor(profile:Family["profile"]|undefined, value:string, current:string) {
  return !profile || profile.doors.includes(value) || value===current ||
    (value==="SINGLE" && profile.doors.some(d=>d.endsWith("_SINGLE")));
}
export function SeriesQuantity({fields:f,disabled,integer,change,error,children}:{
  fields:Specs; disabled:boolean;integer:boolean;change:(v:string)=>void;error?:string;children?:ReactNode;
}) {
  const start=useRef(f.quantity);
  const control=useRef<HTMLDivElement>(null);
  const roll=useRef<Animation|undefined>(undefined);
  function step(value:number) {
    // Arc uses a plain draft mirror for integers so incomplete edits remain visible.
    // Animate only that layer on a step, never the input, caret or unit.
    const mirror=integer && control.current?.querySelector<HTMLElement>("span[data-hidden]+span[aria-hidden]");
    if(mirror && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      roll.current?.cancel();
      roll.current=mirror.animate([{translate:"0 "+(value>Number(f.quantity)?4:-4)+"px",opacity:.45},
        {translate:"0 0",opacity:1}],{duration:140,easing:"cubic-bezier(.17,.75,.22,1)"});
    }
    change(String(value));
  }
  const unit=f.kind==="cabinet"||!f.kind?"台":f.unit;
  return <div ref={control} data-spec="quantity" className="sc-quantity" data-long={f.quantity.length>=5||undefined}
    onFocusCapture={e=>{
      if(e.target instanceof HTMLInputElement){start.current=f.quantity;e.target.select();}
    }}
    onClick={e=>{if(e.target instanceof HTMLInputElement&&e.detail===1)e.target.select();}}
    onKeyDownCapture={e=>{
      if(!(e.target instanceof HTMLInputElement)||e.nativeEvent.isComposing||!integer)return;
      if(e.key==="Escape") {
        e.preventDefault();e.stopPropagation();change(start.current);e.target.blur();
      } else if(e.key==="Enter") {
        e.preventDefault();e.stopPropagation();
        if(error||e.repeat)return;
        const next=e.target.closest(".sel-grid")?.querySelector<HTMLInputElement>('[data-spec~="width"] input:not(:disabled),[data-spec="thickness"] input:not(:disabled)');
        if(next){next.focus();next.select();}else e.target.blur();
      }
    }}>
    <NumberField id="selection-quantity" label="数量" locale="zh-CN" size="sm"
      min={integer?1:0.001} max={integer?99999999:undefined} step={integer?1:0.001}
      formatOptions={{ minimumFractionDigits:0,maximumFractionDigits:integer?0:3 }}
      suffix={unit || undefined} limitHint={edge=>edge==="min"?"已达最小":"已达上限"}
      textInput={integer?{value:f.quantity,invalid:!!error,onChange:text=>change(text.normalize("NFKC").trim())}:undefined}
      value={error?1:Number(f.quantity)||1} disabled={disabled} onValueChange={step}/>
    {error?<small className="sel-field-problem" role="alert">{error}</small>:children}
  </div>;
}
