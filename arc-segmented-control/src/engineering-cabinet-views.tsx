import { ArrowRight, Box, ClipboardCheck, DraftingCompass, LoaderCircle, ScanLine } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";

import {useWork} from "./ae-workflow";
const views = {
  cabinet: { label: "三维装配", icon: Box },
  holes: { label: "板面开孔", icon: ScanLine },
  drawings: { label: "工程出图", icon: DraftingCompass },
  audit: { label: "整柜检查", icon: ClipboardCheck },
};
export type CabinetView = keyof typeof views;
export type GeneratedView = "holes" | "drawings";

export function CabinetViews({ active, pending, onSelect }: {
  active?: CabinetView;
  pending?: GeneratedView;
  onSelect: (view: CabinetView) => void;
}) {
  const rows=useWork()?.issues??[];
  return <div className="eng-cabinet-views" role="group" aria-label="工程视图">
    {(Object.keys(views) as CabinetView[]).map(key => {
      const { label, icon: Icon } = views[key];
      const count=rows.filter(p=>!p.fit?.decision&&!p.finding?.ignored&&p.level!=="提醒").filter(p=>key==="audit"||key==="holes"&&p.go==="board"||key==="cabinet"&&p.go!=="board"&&p.go!=="retry"||key==="drawings"&&p.go==="retry").length;
      return <button key={key} type="button" aria-pressed={active === key} data-view={key}
        aria-haspopup={key === "audit" ? "dialog" : undefined}
        aria-busy={pending === key || undefined} onClick={() => onSelect(key)}>
        {pending === key ? <LoaderCircle aria-hidden="true" /> : <Icon aria-hidden="true" />}
        {label}{count>0&&<span className="ae-count" aria-hidden="true">{count}</span>}
      </button>;
    })}
  </div>;
}

export function GenerateDialog({ target, spec, explanation, issue, blocked, submitting, onClose, onPlates, onGenerate }: {
  target?: GeneratedView;
  spec: string;
  explanation: string;
  issue: string;
  blocked: boolean;
  submitting: boolean;
  onClose: () => void;
  onPlates?:()=>void;
  onGenerate: () => void;
}) {
  const { label, icon: Icon } = views[target ?? "holes"];
  return <Dialog open={!!target} onOpenChange={open => { if (!open && !submitting) onClose(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog eng-generate-dialog"
      title="先生成三维" closeLabel="关闭生成提示" description={spec}>
      <div className="eng-generate-route" aria-hidden="true">
        <span><Box />生成三维</span><ArrowRight /><span><Icon />{label}</span>
      </div>
      {!blocked && <p>{explanation}完成后自动进入{label}。</p>}
      {issue && <p className="eng-config-error" role="alert">{issue}</p>}
      <div className="eng-config-dialog-actions">
        <Button type="button" size="sm" variant="secondary" disabled={submitting} onClick={onClose}>
          {blocked ? "返回" : "取消"}
        </Button>
        {onPlates&&<Button type="button" size="sm" variant="secondary" disabled={blocked||submitting} onClick={onPlates}>仅预览板面</Button>}
        <Button type="button" size="sm" variant="primary" className="eng-primary-action"
          loading={submitting} disabled={blocked || submitting} onClick={onGenerate}>一键生成三维</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
