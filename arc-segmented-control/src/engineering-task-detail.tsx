import { ArrowUpRight, CircleCheck, FileText } from "lucide-react";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { Timeline, type TimelineEvent } from "./arc/timeline/timeline";
import type { EngineeringTask } from "./engineering-api";

const statusLabels = {
  pending: "待接收", working: "处理中", supplement: "待补资料", done: "已完成", superseded: "已换版",
};

export function ReviewStatus({ task }: { task: EngineeringTask }) {
  return <span className="eng-review-status" data-state={task.state} data-resubmitted={task.resubmitted || undefined}>
    {task.resubmitted ? "补件待复核" : statusLabels[task.state]}
  </span>;
}

function reviewSummary(task: EngineeringTask) {
  if (task.conclusion) return {
    title: task.state === "superseded" ? "原核对结论" : "核对结论", text: task.conclusion, tone: "done",
  };
  if (task.state === "supplement") return { title: "等待销售补资料", text: task.returnNote, tone: "waiting" };
  const submitted = task.events.filter(event => event.action === "销售补件重提").at(-1);
  if (submitted && (task.resubmitted || task.state === "working")) {
    return { title: "本次补件", text: submitted.note, tone: "review" };
  }
  return { title: "核对要求", text: task.request, tone: "default" };
}

export function EngineeringTaskDetail({ task, busy, onFile, onEdit, onClaim, onActionError }: {
  task: EngineeringTask; busy: boolean; onFile: (file: string) => void;
  onEdit: (action: "return" | "complete") => void;
  onClaim: () => Promise<void>; onActionError: (error: unknown) => void;
}) {
  const spec = task.specs;
  const dimensions = spec.width && spec.depth && spec.height
    ? [spec.width, spec.depth, spec.height].join(" × ") + " mm" : "";
  const original = task.supplements.filter(file => file.sha256 === task.original.sha256).at(-1) ?? task.original;
  const partGroups = [
    { title: "附件", items: task.parts.accessory },
    { title: "辅料", items: task.parts.auxiliary },
    { title: "标配与手工选配", items: task.parts.standard },
  ];
  const facts = [
    ["柜体尺寸", dimensions],
    ["材质与板厚", [spec.material, spec.thickness && spec.thickness + " mm"].filter(Boolean).join(" · ")],
    ["数量", [spec.quantity, spec.unit].filter(Boolean).join(" ")],
    ["表面处理", [spec.finish, spec.color].filter(Boolean).join(" · ")],
  ].filter(([, value]) => Boolean(value));
  const files = [
    { file: original, label: "主原图" },
    ...task.supplements.filter(file => file.id !== original.id).map(file => ({ file, label: "补充资料" })),
    ...task.drawings.filter(file => file.id !== task.original.id).map(file => ({ file, label: "随单原图" })),
  ];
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
    <div className="eng-detail-body">
      <div className="eng-detail-title">
        <div>
          <div className="eng-document-meta"><strong>{task.quoteCode}</strong><span>{task.drawingRevision}</span><span>明细 {String(task.lineNumber).padStart(2, "0")}</span></div>
          <h2>{task.name}</h2>
          <p>{task.customer}{task.assignee && <> · <span>{task.assignee}</span></>}</p>
        </div>
        <ReviewStatus task={task} />
      </div>
      <section className="eng-request" data-tone={summary.tone} aria-label={summary.title}>
        <h3>{summary.title}</h3>
        <p>{summary.text}</p>
      </section>
      <section className="eng-detail-section" aria-label="原图与补件">
        <h3>原图与补件</h3>
        <div className="eng-file-list">
          {files.map(({ file, label }) => <button key={file.id} type="button" onClick={() => onFile(file.id)}>
            <span className="eng-file-icon"><FileText size={16} aria-hidden="true" /></span>
            <span className="eng-file-text"><strong>{file.name}</strong><small>{label} · {file.revisionLabel || task.drawingRevision}</small></span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>)}
        </div>
      </section>
      <section className="eng-detail-section">
        <h3>规格与选配</h3>
        <dl className="eng-facts">
          {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {spec.requirements && <p className="eng-request-copy">{spec.requirements}</p>}
        {partGroups.filter(group => group.items.length > 0).map(group =>
          <details key={group.title} className="eng-review-disclosure">
            <summary>{group.title} <small>{group.items.length} 项</small></summary>
            <ul>{group.items.map((item, index) =>
              <li key={index}><span>{item.name}{item.specification && " · " + item.specification}</span>
                <span>{item.perUnit} {item.unit || "件"} / {spec.unit || "台"}</span></li>
            )}</ul>
          </details>
        )}
      </section>
      <details className="eng-detail-section eng-review-disclosure eng-history" open={task.state === "done" || undefined}>
        <summary>交接记录 <small>{timeline.length} 条</small></summary>
        <Timeline events={timeline} now={Date.now()} label="任务交接时间线" locale="zh-CN"
          timeZone="Asia/Shanghai" headingLevel={4} scrollToNew={false} />
      </details>
    </div>
    <footer className="eng-detail-actions">
      {task.due && <span className="eng-task-deadline">截止 <time dateTime={task.due}>{task.due}</time></span>}
      {task.state === "done" && <span className="eng-task-done"><CircleCheck size={15} aria-hidden="true" />销售可提交核算</span>}
      {actionable && <div className="eng-action-buttons">
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => onEdit("return")}>退回补资料</Button>
        {task.state === "pending"
          ? <ActionButton className="eng-primary-action" label="接单" pendingLabel="接单中" successLabel="已接单"
              onAction={onClaim} onActionError={onActionError} />
          : <Button variant="primary" size="sm" disabled={busy} onClick={() => onEdit("complete")}>完成核对</Button>}
      </div>}
    </footer>
  </>;
}
