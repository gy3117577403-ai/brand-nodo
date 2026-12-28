import { ArrowUpDown, Check, FoldHorizontal, ScanLine } from "lucide-react";
import { Switch, Value } from "./fitting-controls";
import { Millimetres } from "./assembly-inspector";
import { leftRight, type Hand, type Mount } from "./fitting-layout";
import { mm } from "./ae-linkage";
import {TubeOptions} from "./cabinet-hinge-panel";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { axisLabel,previewLimit,moveMiddle,positionName,returnPattern, type HingePlan, type HingeSettings, type HingeEnd, type HingeView, type Angles } from "./hinge-layout";
import type { Plan } from "./assembly-layout";
import "./hinge.css";

type Props={
  applied?:boolean;
  plan:Plan;selected?:Mount;pick:(id:string)=>void;gaps:HingeSettings;layout:HingePlan;
  edit?:(next:HingeSettings)=>void;inspect:HingeView;view:(v:HingeView)=>void;
  angles:Angles;turn:(next:Angles)=>void;warning?:string;review?:boolean;busy?:boolean;inspector?:boolean;
};

export function HingeControls({plan,selected,pick,gaps,layout,edit,inspect,view,angles,turn,warning,review,busy,inspector,applied}:Props) {
  const {spec,mounts}=plan,dual=spec.model==="AE-202";
  const groups=mounts.filter(m=>m.hardware==="hinge");
  const side=selected?.hand??(dual?"left":spec.hinge);
  const series=groups.filter(m=>m.hand===side);
  const active=series.find(m=>m.index===selected?.index)??series[0];
  const n=series.length;
  if(!active)return <small className="link-alert">本清单无可试装的铰链</small>;
  const field=(key:HingeEnd,label:string)=>inspector?
    <Millimetres label={label} min={30} max={Math.min(5000,spec.height)} value={gaps[key]}
      change={edit?value=>edit({...gaps,[key]:value,confirmed:undefined}):undefined}/>:
    <label>{label}{edit?
    <Value value={gaps[key]} label={"铰链"+label} min={30} max={Math.min(5000,spec.height)}
      change={value=>edit({...gaps,[key]:value,confirmed:undefined})}/>:<strong>{gaps[key]}</strong>}</label>;
  const invalid=groups.find(m=>m.issue)?.issue||layout.issue;
  const issue=invalid||warning;
  const clip=layout.tubeCount>0;
  const hands:Hand[]=dual?["left","right"]:[spec.hinge];
  return <section className="hinge-control" aria-label="铰链定位">
    {!inspector&&<div className="hinge-head"><b>{dual?"每扇 "+n+" 个":leftRight(side)+"铰链 · "+n+" 个"}</b>
      <span>{edit?<><ArrowUpDown/>拖动上下铰链</>:"本版定位"}</span></div>}
    {!inspector&&dual&&<Switch label="铰链侧" active={side} items={[["left","左门"],["right","右门"]]}
      pick={next=>{const other=groups.find(m=>m.rank===active.rank&&m.hand===next);if(other)pick(other.id);}}/>}
    <div className={inspector?"asm-distances":"link-grid"}>{field("hingeTop","距柜顶")}{field("hingeBottom","距柜底")}</div>
    {inspector&&edit&&<div className="ae-hinge-choices">
      {layout.joint&&<TubeOptions value={gaps.tubeLength??layout.joint.length} manual={layout.joint.manual}
        select={v=>edit({...gaps,tubeLength:v==="auto"?undefined:v,confirmed:undefined})}/>}
      <SegmentedControl label="铰链孔" fullWidth value={gaps.sides??"both"}
        options={dual?[{value:gaps.sides==="installed"?"installed":"both",label:"两扇安装侧"},{value:"none",label:"不开孔"}]:
          [{value:"installed",label:"仅安装侧"},{value:"both",label:"双侧预留"},{value:"none",label:"不开孔"}]}
        onValueChange={v=>edit({...gaps,sides:v as HingeSettings["sides"],confirmed:undefined})}/>
      {!active.end&&active.rank!=null&&<Millimetres label={positionName(active.rank,n)+"铰链距底"} value={mm(active.y)}
        min={series[active.rank-1].y+60} max={series[active.rank+1].y-60}
        change={v=>edit(moveMiddle(spec,gaps,n,active.rank!,v))}/>}
      {gaps.middle&&<button type="button" className="ae-link" onClick={()=>edit({...gaps,middle:undefined,confirmed:undefined})}>恢复均布</button>}
    </div>}
    <div className="hinge-head"><span>中心距柜底 · mm</span>
      {gaps.middle?<span>独立定位</span>:n>1&&<span>间距 {mm(series[1].y-series[0].y)}</span>}</div>
    {inspector?<div className="asm-levels">{series.slice().reverse().map(m=>
      <span key={m.id}>{positionName(m.rank!,n)} {mm(m.y)}</span>)}</div>:
    <div className="hinge-levels">{series.slice().reverse().map(m=>
      <button type="button" key={m.id} aria-pressed={active.id===m.id} onClick={()=>pick(m.id)}>
        <span>{positionName(m.rank!,n)}</span><b>{mm(m.y)}</b>
      </button>)}</div>}
    <div className="hinge-current"><ScanLine/>
      <span>{inspect==="holes"&&gaps.sides==="none"?"仅定位":inspect==="holes"?returnPattern:layout.joint?layout.joint.length+" mm 管 · 上下各 "+layout.joint.endGap+" mm":active.tubeLength===25?"25 mm 采购管 · 原形":"21.2 mm 焊接管"}</span>
    </div>
    {layout.axis&&<small className="hinge-current">{axisLabel(layout.axis,applied&&!issue)}</small>}
    {issue&&<small className="link-alert" role="status">{issue}</small>}
    {clip&&<div className="hinge-weld">
      <small>25 mm 管 × {layout.tubeCount} · 自下向上{dual?"，同高先左后右":""}</small>
      {review&&edit&&layout.check?<button type="button" className="lock-verify" aria-pressed={!!layout.confirmed}
        disabled={busy||!!invalid} onClick={()=>edit({...gaps,confirmed:layout.confirmed?undefined:layout.check})}>
        <Check/>{busy?"核对中…":layout.confirmed?"已确认贴合 · 撤销":"确认凸焊贴合，门板不开槽"}</button>:
        <small>{layout.confirmed?"焊接贴合已确认":"凸点与折边重叠 · 工程出图前确认贴合"}</small>}</div>}
    <div className="hinge-head"><b>开门角度 · 上限 {previewLimit(spec)}°</b>
      <button type="button" onClick={()=>{view("cabinet");turn({left:0,right:0});}}><FoldHorizontal/>关门</button></div>
    {hands.map(hand=><label className="hinge-angle" key={hand}><span>{leftRight(hand)}门</span>
      <input type="range" min={0} max={previewLimit(spec)} step={1} value={previewLimit(spec,angles[hand])} aria-label={leftRight(hand)+"门角度"}
        aria-valuetext={previewLimit(spec,angles[hand])+" 度"} onChange={e=>{
          if(inspect==="holes")view("cabinet");
          turn({...angles,[hand]:e.target.valueAsNumber});
        }}/><output>{previewLimit(spec,angles[hand])}°</output></label>)}
  </section>;
}
