import {Switch,Value} from "./fitting-controls";
import type {Spec} from "./fitting-layout";
import {groundPoints,earthStandard,coreRanges,type Core,type Structure,type EarthSide} from "./structure-layout";

const mm=(v:number)=>Number(v.toFixed(2));
export function isSpecialGround(plan:Structure){
  const rule=plan.earthRule??earthStandard;
  return mm(plan.earth[0]-rule.frontPlane)!==rule.front||plan.earth[1]!==rule.bottom;
}

type Props={
  plan:Structure;spec:Spec;side:EarthSide;selectSide:(s:EarthSide)=>void;
  edit?:(v:Core)=>void;custom?:boolean;setCustom?:(v:boolean)=>void;
};
export function EarthReadout({plan,spec,side,selectSide,edit,custom,setCustom}:Props){
  const rule=plan.earthRule??earthStandard;
  const points=groundPoints(plan),both=points.some(([s])=>s!==points[0][0]);
  const front=mm(plan.earth[0]-rule.frontPlane),bottom=plan.earth[1],special=isSpecialGround(plan);
  const change=(key:"earthFront"|"earthBase",label:string,value:number)=>
    <div><dt>{label}</dt><dd>{edit&&custom?
      <Value label={label} value={value} min={coreRanges[key][0]} max={coreRanges[key][1]}
        change={v=>edit({...plan.config,[key]:v})}/>:value} mm</dd></div>;
  return <section className="stud-readout earth-readout" aria-label="接地螺柱规则">
    <header><strong>{rule.code}</strong><b>{both?"左右各 "+points.length/2:(points[0][0]==="left"?"左侧 ":"右侧 ")+points.length} 根</b></header>
    {both&&<Switch label="查看围板" items={[["left","左侧"],["right","右侧"]]} active={side} pick={selectSide}/>}
    {edit&&setCustom?<Switch label="接地位置" items={[["standard","标准定位"],["order","特殊订单"]]}
      active={custom?"order":"standard"} pick={k=>{
        setCustom(k==="order");
        if(k==="standard"&&special)edit({...plan.config,earthFront:rule.front,earthBase:rule.bottom});
      }}/>:special&&<div className="stud-custom-tag">特殊订单</div>}
    <dl className="earth-dimensions">
      {change("earthFront","距围板前折边",front)}
      {rule.pitch>0&&<div><dt>第二根距前折边</dt><dd>{mm(front+rule.pitch)} mm</dd></div>}
      {change("earthBase","距柜底",bottom)}
    </dl>
    <dl>
      <div><dt>首根距整柜前端</dt><dd>{mm(plan.earth[0])} mm</dd></div>
      <div><dt>首根距整柜后端</dt><dd>{mm(spec.depth-plan.earth[0])} mm</dd></div>
    </dl>
    <details>
      <summary>定位依据</summary>
      <p>{rule.source} · V{rule.revision}。从围板前折边外平面向后 {rule.front} mm，从柜底外表面向上 {rule.bottom} mm，量至螺柱中心。</p>
      <p>门侧预留 {rule.frontPlane} mm。朝柜内种焊，只标焊点。</p>
    </details>
  </section>;
}
