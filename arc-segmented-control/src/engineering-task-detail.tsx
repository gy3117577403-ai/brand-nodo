import {UnitSummary} from "./ae-unit-summary";
import { WorkbenchTable } from "./workbench-table";
import { BomSnapshot } from "./bom-snapshot";
import { ArrowUpRight, ChevronRight, CircleCheck, FileText } from "lucide-react";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { Timeline, type TimelineEvent } from "./arc/timeline/timeline";
import { sheetCategories, type EngineeringSummary, type EngineeringTask } from "./engineering-api";
import type { Original } from "./selection-api";
import { partLabels } from "./part-labels";

const statusLabels = {
  pending: "待接收", working: "处理中", supplement: "待补资料", done: "已完成", superseded: "已换版",
};

export function ReviewStatus({ task }: { task: Pick<EngineeringSummary, "state" | "resubmitted"> }) {
  return <span className="eng-review-status" data-state={task.state} data-resubmitted={task.resubmitted || undefined}>
    {task.resubmitted ? "补件待复核" : statusLabels[task.state]}
  </span>;
}

export function engineeringTaskFiles(task: EngineeringTask): { file: Original; label: "主原图" | "补件" | "随单原图" }[] {
  if (task.restricted) return [];
  const original = task.supplements.find(file => file.id === task.originalFileId) ?? task.original;
  return [
    { file: original, label: "主原图" },
    ...task.supplements.filter(file => file.sha256 !== task.original.sha256).map(file => ({ file, label: "补件" as const })),
    ...task.drawings.filter(file => file.id !== task.original.id).map(file => ({ file, label: "随单原图" as const })),
  ];
}

function drawingLabel(task: EngineeringTask, file: Original, label: string) {
  const extension = file.name.match(/\.([a-z0-9]{1,10})$/i)?.[1];
  const revision = file.revisionLabel || task.drawingRevision;
  if (label === "主原图") return { name: revision + " 主原图", detail: extension?.toUpperCase() };

  const stem = extension ? file.name.slice(0, -extension.length - 1) : file.name;
  let name = stem;
  if (label === "补件") {
    for (const prefix of [task.specs.model, revision]) {
      if (!prefix || !name.startsWith(prefix)) continue;
      const suffix = name.slice(prefix.length);
      if (/^[-_\s]+\S/.test(suffix)) name = suffix.replace(/^[-_\s]+/, "");
    }
    name = name.replace(/^(A[0-6])(?=[\u3400-\u9fff])/i, "$1 ");
  }
  return { name: name || file.name, detail: [label, extension?.toUpperCase()].filter(Boolean).join(" · ") };
}

function reviewSummary(task: EngineeringTask) {
  if (task.conclusion) return {
    title: task.state === "superseded" ? "原核对结论" : "核对结论", text: task.conclusion, tone: "done",
  };
  if (task.state === "supplement") return { title: "等待销售补资料", text: task.returnNote, tone: "waiting" };
  const submitted = task.events.filter(event => event.action === "销售补件重提").at(-1);
  if (submitted && (task.resubmitted || task.state === "working")) {
    return { title: "核对要求", text: task.request, supplement: submitted.note, tone: "review" };
  }
  return { title: "核对要求", text: task.request, tone: "default" };
}

export function EngineeringTaskDetail({
  task, busy, feedback, feedbackError, onFile, onEdit, onClaim, onActionError, onCabinet,
}: {
  task: EngineeringTask; busy: boolean; onFile: (file: string, opener: HTMLButtonElement) => void;
  feedback: string; feedbackError: boolean;
  onEdit: (action: "return" | "complete") => void;
  onClaim: () => Promise<void>; onActionError: (error: unknown) => void;
  onCabinet?: () => void;
}) {
  if (task.restricted) {
    return <div className="eng-detail-body">
      <h3>{task.state === "supplement" ? "待销售补资料" : "技术核对中"}</h3>
      {task.assignee && <p>经办人 {task.assignee}</p>}
      <p>详细资料由当前经办人查看。</p>
    </div>;
  }
  const spec = task.specs;
  const dimensions = spec.width && spec.depth && spec.height
    ? [spec.width, spec.depth, spec.height].join(" × ") + " mm" : "";
  const partGroups = task.materialBom?[]:[
    { title: partLabels.accessory, items: task.parts.accessory },
    { title: partLabels.auxiliary, items: task.parts.auxiliary },
    { title: "标配与手工选配", items: task.parts.standard },
  ].filter(group => group.items.length > 0);
  const partCount = partGroups.reduce((total, group) => total + group.items.length, 0);
  const productUnit = spec.unit || "台";
  const cabinet = spec.cabinetMaterial && sheetCategories[spec.cabinetMaterial];
  const material = cabinet && spec.material && spec.material !== cabinet
    ? cabinet + " · " + spec.material : cabinet || spec.material;
  const facts = [
    ["柜体尺寸", dimensions],
    [cabinet || spec.mountMaterial ? "柜体材质" : "材质", material || (spec.mountMaterial ? "待定" : "")],
    [cabinet || spec.mountMaterial ? "柜体料厚" : "板厚", spec.thickness && spec.thickness + " mm"],
    ["安装板材质", spec.mountMaterial && sheetCategories[spec.mountMaterial]],
    ["数量", [spec.quantity, spec.unit].filter(Boolean).join(" ")],
  ].filter(([, value]) => Boolean(value));
  const finish = [spec.finish, spec.color].filter(Boolean).join(" · ");
  const hasMoreSpecs = Boolean(finish || spec.requirements || partCount);
  const files = engineeringTaskFiles(task);
  const summary = reviewSummary(task);
  // Timeline sorts by time. Reverse the server's workflow order so equal timestamps still show newest first.
  const timeline = task.events.map<TimelineEvent>((event, index) => ({
    id: task.id + "-" + index,
    at: event.at,
    actor: event.actor,
    title: event.action,
    tone: event.action === "技术退回" ? "danger" : event.action === "完成核对" ? "success" : "neutral",
    detail: event.note ? <p className="eng-event-note">{event.note}</p> : undefined,
  })).reverse();
  const actionable = task.state === "pending" || (task.state === "working" && task.assignedToMe);

  return <>
    <div className="eng-detail-body" key={task.id}>
      <section className="eng-request" data-tone={summary.tone} aria-label={summary.title}>
        <h3>{summary.title}</h3>
        <p>{summary.text}</p>
        {summary.supplement && summary.supplement !== summary.text && <div className="eng-request-context">
          <span>本次补件</span>
          <p>{summary.supplement}</p>
        </div>}
      </section>
      <section className="eng-detail-section" aria-label="图纸">
        <h3>图纸</h3>
        <div className="eng-file-list">
          {files.map(({ file, label }) => {
            const display = drawingLabel(task, file, label);
            return <button key={file.id} type="button" title={file.name} aria-description={file.name}
              onClick={event => onFile(file.id, event.currentTarget)}>
              <span className="eng-file-icon"><FileText size={16} aria-hidden="true" /></span>
              <span className="eng-file-text">
                <strong>{display.name}</strong>
                {display.detail && <small>{display.detail}</small>}
              </span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>;
          })}
        </div>
      </section>
      {facts.length > 0 && <section className="eng-detail-section">
        <h3>关键规格</h3>
        <dl className="eng-facts">
          {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>}
      <UnitSummary sheet={task.materialBom}/>
      {task.materialBom&&<div className="bound-bom-summary"><BomSnapshot sheet={task.materialBom}/></div>}
      {hasMoreSpecs && <details className="eng-detail-section eng-review-disclosure">
        <summary><ChevronRight size={14} aria-hidden="true" />工艺与选配
          {partCount > 0 && <small>{partCount} 项</small>}
        </summary>
        {(finish || spec.requirements) && <div className="eng-process">
          {finish && <p><span>表面处理</span>{finish}</p>}
          {spec.requirements && <p><span>工艺备注</span>{spec.requirements}</p>}
        </div>}
        {partGroups.map(group => {
          const firstUnit = group.items[0].unit || "件";
          const sharedUnit = group.items.every(item => (item.unit || "件") === firstUnit);
          return <WorkbenchTable className="eng-parts-group" aria-label={group.title} key={group.title}>
            <thead><tr>
              <th scope="col">{group.title}</th>
              <th scope="col">{sharedUnit ? "数量（" + firstUnit + "/" + productUnit + "）" : "数量"}</th>
            </tr></thead>
            <tbody>{group.items.map((item, index) => <tr key={index}>
              <th scope="row">{item.name}{item.specification && <small>{item.specification}</small>}</th>
              <td>{item.perUnit}{!sharedUnit && <small>{(item.unit || "件") + "/" + productUnit}</small>}</td>
            </tr>)}</tbody>
          </WorkbenchTable>;
        })}
      </details>}
      <details className="eng-detail-section eng-review-disclosure eng-history">
        <summary><ChevronRight size={14} aria-hidden="true" />交接记录 <small>{timeline.length} 条</small></summary>
        <Timeline events={timeline} now={Date.now()} label="任务交接时间线" locale="zh-CN"
          timeZone="Asia/Shanghai" headingLevel={4} scrollToNew={false} />
      </details>
    </div>
    {(actionable || task.state === "done" || feedback || onCabinet) && <footer className="eng-detail-actions">
      {feedback && <p className="eng-task-feedback" role={feedbackError ? "alert" : "status"}>{feedback}</p>}
      {task.state === "done" && <span className="eng-task-done"><CircleCheck size={15} aria-hidden="true" />销售可提交核算</span>}
      {onCabinet && <Button variant="secondary" size="sm" disabled={busy} onClick={onCabinet}>
        {task.state === "working" ? "打开工程配置" : "查看工程配置"}
      </Button>}
      {actionable && <div className="eng-action-buttons" key={task.id}>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => onEdit("return")}>退回补资料</Button>
        {task.state === "pending"
          ? <ActionButton className="eng-primary-action" label="接单" pendingLabel="接单中" successLabel="已接单"
              onAction={onClaim} onActionError={onActionError} />
          : <Button variant="primary" size="sm" className="eng-primary-action" disabled={busy}
              onClick={() => onEdit("complete")}>完成核对</Button>}
      </div>}
    </footer>}
  </>;
}
