import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, FileDown, FlaskConical, LogOut } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { pendingAccountSwitchDrafts } from "./preview-account-drafts";
import type { TrialContext } from "./trial-route";
import "./flow-trial.css";

const stages = [
  ["销售经办", "用虚构客户发起报价，选型后点「保存并计算」。在「价格调整」页点「技术协同」，选择本人的技术工程师。"],
  ["技术工程师", "在「协同跟进」中打开核算任务，填好后点「完成核算并反馈」。"],
  ["销售经办 → 销售主管", "打开「查看协同反馈」，核对结果，回到「价格调整」生成报价并送审。切到主管，在「审批」中办理。"],
  ["销售经办 → 销售主管", "在「报价跟进」中登记模拟发出和客户确认，生成合同并送审。主管审批后，经办上传模拟签章件，主管核验。"],
  ["销售经办 → 销售主管", "登记模拟到账或申请授信。满足条件后生成销售订单，由主管审核。"],
  ["技术主管 → 技术工程师", "在「待分配」中接收订单，分给本人并指定画图期限。切到工程师，在「待出图」中接单，核对装配和孔位，生成图纸并自检。"],
  ["技术工程师 → 技术主管", "点击左上角订单号返回，提交主管审图。切到主管，审核图纸并登记模拟客户确认。进入「待安排生产计划」即完成，不会实际排产。"],
];

export function trialHome(seat: string) {
  return "/flow-trial/" + seat + "/project-workbench.html?view=dashboard";
}

export function FlowTrial({ trial, destination, navigate }: {
  trial?: TrialContext; destination: string; navigate: (address: string) => void;
}) {
  const [guide, setGuide] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const guideButton = useRef<HTMLButtonElement>(null);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      for (const draft of pendingAccountSwitchDrafts()) {
        if (!await draft.save()) throw new Error();
      }
      location.assign(destination);
    } catch {
      setError("草稿暂存失败，请先在当前页面保存后再切换。");
      setSaving(false);
    }
  }

  const button = (seat: string, label: string) => {
    const current = seat === trial?.seat;
    return <button type="button" key={seat} aria-current={current ? "page" : undefined}
      onClick={() => { if (!current) navigate(trialHome(seat)); }}>
      {current && <Check aria-hidden size={15} strokeWidth={2.2}/>} {label}
    </button>;
  };

  return <>
    {trial && createPortal(<header className="flow-trial" aria-label="全流程测试模式">
      <div className="flow-trial-title">
        <FlaskConical aria-hidden size={17}/><strong>全流程测试</strong>
        <span>数据独立，不下发生产</span>
      </div>
      <nav aria-label="切换测试岗位">{Object.entries(trial.seats).map(([seat, label]) => button(seat, label))}</nav>
      <div className="flow-trial-tools">
        <button type="button" ref={guideButton} onClick={() => setGuide(true)} aria-haspopup="dialog">
          <BookOpen aria-hidden size={15}/>操作指引
        </button>
        <button type="button" onClick={() => navigate("/")}><LogOut aria-hidden size={15}/>退出测试</button>
      </div>
    </header>, document.body)}
    {trial && <Dialog open={guide} onOpenChange={setGuide}>
      <DialogContent className="arc-workbench-theme flow-guide" title="全流程测试指引" closeLabel="关闭操作指引"
        description="在顶部切换岗位。测试记录单独保存，退出后可继续。"
        onCloseAutoFocus={event => { event.preventDefault(); guideButton.current?.focus(); }}>
        <ol>{stages.map(([title, description], index) => <li key={index}>
          <span aria-hidden>{index + 1}</span><div><strong>{title}</strong><p>{description}</p></div>
        </li>)}</ol>
        <div className="flow-samples">
          <a href={trial.prefix + "/api/workspace/trial-documents/drawing"} download="TEST-AE-101.pdf">
            <FileDown size={16} aria-hidden/>示例图纸
          </a>
          <a href={trial.prefix + "/api/workspace/trial-documents/signature"} download="TEST-signature.pdf">
            <FileDown size={16} aria-hidden/>模拟签章件
          </a>
        </div>
        <p className="flow-warning">请用虚构资料。签章、到账和客户确认均为模拟，测试文件仅供内部核对。</p>
      </DialogContent>
    </Dialog>}
    <Dialog open={Boolean(destination)} onOpenChange={open => {
      if (!open && !saving) { setError(""); navigate(""); }
    }}>
      <DialogContent className="arc-workbench-theme flow-guide" title="切换前暂存草稿" closeLabel="取消切换"
        description="当前页面还有未保存的内容。暂存成功后将切换工作台。">
        {error && <p role="alert">{error}</p>}
        <div className="flow-samples">
          <button type="button" disabled={saving} onClick={() => { setError(""); navigate(""); }}>取消</button>
          <button type="button" disabled={saving} onClick={save}>{saving ? "正在暂存…" : "暂存并切换"}</button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

export function useTrialNavigation() {
  const [destination, setDestination] = useState("");
  const navigate = (address: string) => {
    if (!address || pendingAccountSwitchDrafts().length) setDestination(address);
    else location.assign(address);
  };
  return {destination, navigate};
}
