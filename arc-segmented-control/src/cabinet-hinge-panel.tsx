import type {HingePlan,TubeLength} from "./hinge-layout";
import {usesHingeJoint} from "./ae-assembly-policy";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type {CheckView} from "./cabinet-selection-check";

export type TubeChoice=TubeLength|"auto";

export function TubeOptions({value,select,manual}:{value:TubeChoice;select:(v:TubeChoice)=>void;manual:boolean}){
  return <SegmentedControl label="动铰链管长" fullWidth value={String(value)}
    options={[{value:"25",label:"25 mm"},{value:"21.2",label:"21.2 mm"},
      ...(manual?[{value:"auto",label:"恢复标配"}]:[])]}
    onValueChange={v=>select(v==="auto"?"auto":v==="25"?25:21.2)}/>;
}

export function JointPanel({hp,test,value,select}:{hp:HingePlan;test:CheckView;value:TubeChoice;select:(v:TubeChoice)=>void}){
  const joint=hp.joint!,r=joint.rule,axis=hp.axis!;
  const sheet=test.result?.sheet,current=sheet?.hingePlan?.joint;
  const applied=sheet&&usesHingeJoint(sheet.spec,sheet.hingePlan);
  const issues=test.error?[test.error]:test.result?.problems??[];
  return <div className="cpr-panel">
    <header><div><h3>动铰链管</h3><div className="cp-code">每扇 {joint.perLeaf} 套 · 本柜 {hp.count} 套</div></div>
      <span className="cp-status" data-tone={issues.length?"red":!test.ready?"gray":applied?"green":"amber"}>
        {issues.length?"装配受阻":!test.ready?"核对中":applied?"正式装配":"试装待核"}</span></header>
    <section><div className="cpr-heading"><h4>管长</h4><span>标配 {r.defaultLength} mm</span></div>
      <TubeOptions value={value} select={select} manual={joint.manual}/>
      <dl className="cpr-facts">
        <div><dt>壁厚</dt><dd>1.5 mm</dd></div>
        <div><dt>轴耳净距</dt><dd>{r.inside} mm</dd></div>
        <div><dt>上下端间隙</dt><dd>{current&&!test.adjusting?"各 "+current.endGap+" mm":""}</dd></div>
        <div><dt>转轴距侧边 / 前沿</dt><dd>{axis.edge.toFixed(2)} / {axis.front.toFixed(2)} mm</dd></div>
        <div><dt>中心距柜顶 / 柜底</dt><dd>{hp.top} / {hp.bottom} mm</dd></div>
      </dl>
      {!!issues.length&&<div className="cp-warn" role="alert">{issues.map(s=><div key={s}>{s}</div>)}</div>}
    </section>
    <section><div className="cpr-heading"><h4>随静铰链联动</h4><span>每处 1 套</span></div>
      <dl className="cpr-facts">
        <div><dt>动铰链管 / 插销</dt><dd>各 {hp.count} 根</dd></div>
        <div><dt>{applied?"插销规格":"插销试装尺寸"}</dt><dd>Ø{r.pinDiameter} × {r.pinLength} mm</dd></div>
      </dl>
      {test.ready&&!applied&&<small>{r.pending.join("、")}待核</small>}
    </section>
  </div>;
}
