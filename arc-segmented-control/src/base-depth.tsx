import {NumberField} from "./arc/number-field/number-field";
import Segments from "./arc/segmented-control/segmented-control";
import {baseLength,depthRule,type BaseDepth} from "./outfit-layout";
import "./base-depth.css";

const modes=[{value:"auto",label:"随柜深"},{value:"custom",label:"自定义"}];
const anchors=[{value:"back",label:"后沿齐平"},{value:"center",label:"居中"},{value:"front",label:"前沿齐平"}];
const round=(n:number)=>Number(n.toFixed(2));
const numeric={size:"sm" as const,step:1,largeStep:10,scrub:true,suffix:" mm",locale:"zh-CN",
  limitHint:false,formatOptions:{maximumFractionDigits:2,useGrouping:false}};

// Only one dimension is persisted. Editing an inset converts it to the folded
// depth immediately, so changing cabinets cannot leave two conflicting values.
export function BaseDepthFields({cabinet,custom,change}:{cabinet:number;custom?:BaseDepth;change:(v?:BaseDepth)=>void}){
  const length=round(baseLength(cabinet,custom)),anchor=custom?.anchor??"back";
  const factor=anchor==="center"?2:1;
  const gap=round((cabinet-length)/factor);
  const min=depthRule.minimumExclusive+1;
  const update=(v:number,a=anchor)=>change({anchor:a,depth:round(v)});
  return <section className="plinth-depth" aria-label="底座进深设置">
    <Segments label="底座尺寸方式" fullWidth variant="workbench" value={custom?"custom":"auto"} options={modes}
      onValueChange={v=>v==="auto"?change():update(length)}/>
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
