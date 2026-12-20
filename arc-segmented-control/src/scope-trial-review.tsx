import {AlertTriangle,CheckCircle2,MoveRight} from "lucide-react";
import type {Trial} from "./mount-trial";
import type {Subject} from "./mount-review";

export function trialFaults(trial?:Trial){
  if(!trial)return [];
  const sheet=trial.sheet, layout=sheet.fixingPlan;
  const issues=[...(sheet.trialIssues??layout?.issues??[])];
  if(!issues.length&&sheet.reviewPlate?.conflicts.length)issues.push("安装孔靠近折边");
  if(!issues.length&&trial.pieces[0]?.issue)issues.push(trial.pieces[0].issue);
  if(!sheet.reviewPlate||trial.pieces[0]?.outfit?.points.length!==4)issues.push("四孔基准不完整");
  return [...new Set(issues)];
}

export function TrialReview({trial,preview,project,subject}:{
  trial?:Trial;preview:boolean;project:boolean;subject:Subject;
}){
  if(!trial)return null;
  const {sheet}=trial,part=trial.pieces[0]?.outfit;
  const issues=trialFaults(trial);
  const kit=sheet.fixingPlan?.outfit?.kits.find(k=>k.name===(part?.kit??"M6 不锈钢螺栓及防水垫圈"));
  const extra=sheet.scopePlan?.changes[0];
  const context=!!sheet.holeFindings?.some(f=>f.face!=="top"||f.code!=="outfit")||!!sheet.fitFindings?.length;
  if(!preview)return null;
  return <section className="mst-review" aria-label="装配核对">
    <div className="mst-line"><strong>装配核对</strong><span data-issue={!!issues.length}>
      {issues.length?<AlertTriangle/>:<CheckCircle2/>}{issues.length?"需调整":"四孔边距通过"}</span></div>
    <div className="mst-line"><span>顶板定位</span><b>{part?.points.length??0} 孔 · {part?.pitchX} × {part?.pitchY} mm</b></div>
    <div className="mst-line"><span>紧固件</span><b>{kit?kit.name+" × "+kit.perUnit:"配套待核对"}</b></div>
    {issues.map(t=><div className="mst-warn" key={t}>{t}</div>)}
    {context&&<div className="mst-warn">本柜另有配合或孔位提示，请在工程内复核。</div>}
    {!issues.length&&<div className="mst-effect"><MoveRight/>{project?"仅写入本柜草稿":
      extra?"同步至"+(subject.item.kind==="accessory"?"自制件库":"采购件库")+" · 保留原柜型":"更新当前柜型规则"}</div>}
    <small>资料待核 · 原总装图与历史流程记录的前后孔距相差 25 mm。加工孔需独立确认。</small>
  </section>;
}
