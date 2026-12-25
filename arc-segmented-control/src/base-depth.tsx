import {useState} from "react";
import {Input} from "./arc/input/input";
import {NumberField} from "./arc/number-field/number-field";
import Segments from "./arc/segmented-control/segmented-control";
import {baseLength,depthRule,type BaseDepth,type BaseSize} from "./outfit-layout";
import "./base-depth.css";

const modes=[{value:"auto",label:"随柜深"},{value:"custom",label:"自定义进深"}];
const anchors=[{value:"back",label:"后沿齐平"},{value:"center",label:"居中"},{value:"front",label:"前沿齐平"}];
const round=(n:number)=>Number(n.toFixed(2));
const numeric={size:"sm" as const,step:1,largeStep:10,scrub:true,suffix:" mm",locale:"zh-CN",
  limitHint:false,formatOptions:{maximumFractionDigits:2,useGrouping:false}};

export function BaseSizeFields({cabinet,size,change}:{cabinet:number;size:BaseSize;change:(v:BaseSize)=>void}){
  const {height,baseDepth:custom}=size;
  const [draft,type]=useState<string>();
  const setDepth=(baseDepth?:BaseDepth)=>change({...size,baseDepth});
  const length=round(baseLength(cabinet,custom)),anchor=custom?.anchor??"back";
  const factor=anchor==="center"?2:1;
  const gap=round((cabinet-length)/factor);
  const min=depthRule.minimumExclusive+1;
  const update=(v:number,a=anchor)=>setDepth({anchor:a,depth:round(v)});
  return <section className="plinth-depth" aria-label="底座尺寸设置">
    <div className="plinth-height">
      <Input label="底座高度" inputMode="decimal" type="number" step="any" value={draft??String(height)}
        onFocus={e=>e.currentTarget.select()} onBlur={()=>type(undefined)}
        onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}
        onChange={e=>{
          const n=round(e.currentTarget.valueAsNumber);
          type(e.currentTarget.value);
          if(Number.isFinite(n)&&n>0&&n!==height)change({...size,height:n,heightOverride:true});
        }}/>
      <span>mm</span>
    </div>
    <Segments label="底座进深方式" fullWidth variant="workbench" value={custom?"custom":"auto"} options={modes}
      onValueChange={v=>v==="auto"?setDepth():update(length)}/>
    <div className="plinth-dims">
      <NumberField {...numeric} label="底座进深" value={length} min={min} max={cabinet} onValueChange={n=>update(n)}/>
      <NumberField {...numeric} label={anchor==="front"?"后沿缩进":"前沿缩进"}
        value={Math.max(0,gap)} min={0} max={(cabinet-min)/factor}
        onValueChange={n=>update(cabinet-factor*n)}/>
    </div>
    {custom?<Segments label="底座定位基准" fullWidth variant="workbench" value={anchor} options={anchors}
      onValueChange={v=>update(length,v as BaseDepth["anchor"])}/>:
      <small>后沿齐平 · 进深 D − {depthRule.deduction} mm</small>}
    {length>cabinet&&<span role="alert">进深超过柜深 {cabinet} mm，请缩短或恢复随柜深</span>}
  </section>;
}
