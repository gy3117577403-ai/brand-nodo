import { ArrowUpRight, ChevronLeft, ChevronRight, CircleCheck, FileText } from "lucide-react";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { Timeline, type TimelineEvent } from "./arc/timeline/timeline";
import type { EngineeringTask } from "./engineering-api";
import type { Original } from "./selection-api";

const statusLabels = {
  pending: "待接收", working: "处理中", supplement: "待补资料", done: "已完成", superseded: "已换版",
};

export function ReviewStatus({ task }: { task: EngineeringTask }) {
  return <span className="eng-review-status" data-state={task.state} data-resubmitted={task.resubmitted || undefined}>
    {task.resubmitted ? "补件待复核" : statusLabels[task.state]}
  </span>;
}

export function engineeringTaskFiles(task: EngineeringTask): { file: Original; label: "主原图" | "补件" | "随单原图" }[] {
  const original = task.supplements.find(file => file.id === task.originalFileId) ?? task.original;
  return [
    { file: original, label: "主原图" },
    ...task.supplements.filter(file => file.sha256 !== task.original.sha256).map(file => ({ file, label: "补件" as const })),
    ...task.drawings.filter(file => file.id !== task.original.id).map(file => ({ file, label: "随单原图" as const })),
  ];
}

function reviewSummary(task: EngineeringTask) {
  if (task.conclusion) return {
    title: task.state === "superseded" ? "原核对结论" : "核对结论", text: task.conclusion, tone: "done",
  };
  if (task.state === "supplement") return { title: "等待销售补资料", text: task.returnNote, tone: "waiting" };
  const submitted = task.events.filter(event => event.action === "销售补件重提").at(-1);
  if (submitted && (task.resubmitted || task.state === "working")) {
    return { title: "本次补件", text: submitted.note, requirement: task.request, tone: "review" };
  }
  return { title: "核对要求", text: task.request, tone: "default" };
}

export function EngineeringTaskDetail({
  task, busy, feedback, feedbackError, previousId, nextId, onTask, onFile, onEdit, onClaim, onActionError,
}: {
  task: EngineeringTask; busy: boolean; onFile: (file: string, opener: HTMLButtonElement) => void;
  previousId?: string; nextId?: string; onTask: (id: string) => void;
  feedback: string; feedbackError: boolean;
  onEdit: (action: "return" | "complete") => void;
  onClaim: () => Promise<void>; onActionError: (error: unknown) => void;
}) {
  const spec = task.specs;
  const dimensions = spec.width && spec.depth && spec.height
    ? [spec.width, spec.depth, spec.height].join(" × ") + " mm" : "";
  const partGroups = [
    { title: "附件", items: task.parts.accessory },
    { title: "辅料", items: task.parts.auxiliary },
    { title: "标配与手工选配", items: task.parts.standard },
  ].filter(group => group.items.length > 0);
  const facts = [
    ["柜体尺寸", dimensions],
    ["材质", spec.material],
    ["板厚", spec.thickness && spec.thickness + " mm"],
    ["数量", [spec.quantity, spec.unit].filter(Boolean).join(" ")],
  ].filter(([, value]) => Boolean(value));
  const finish = [spec.finish, spec.color].filter(Boolean).join(" · ");
  const hasMoreSpecs = Boolean(finish || spec.requirements || partGroups.length);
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
        {summary.requirement && summary.requirement !== summary.text && <div className="eng-request-requirement">
          <span>核对要求</span>
          <p>{summary.requirement}</p>
        </div>}
      </section>
      <section className="eng-detail-section" aria-label="原图与补件">
        <h3>原图与补件</h3>
        <div className="eng-file-list">
          {files.map(({ file, label }) => <button key={file.id} type="button"
            aria-label={[file.name, label, file.revisionLabel || task.drawingRevision].join(" · ")}
            onClick={event => onFile(file.id, event.currentTarget)}>
            <span className="eng-file-icon"><FileText size={16} aria-hidden="true" /></span>
            <strong className="eng-file-name" title={file.name}>{file.name}</strong>
            <small className="eng-file-role" data-primary={label === "主原图" || undefined}>{label}</small>
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>)}
        </div>
      </section>
      {(facts.length > 0 || hasMoreSpecs) && <section className="eng-detail-section">
        <h3>关键规格</h3>
        {facts.length > 0 && <dl className="eng-facts">
          {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>}
        {hasMoreSpecs && <details className="eng-review-disclosure">
          <summary>工艺与选配</summary>
          {finish && <p className="eng-request-copy">表面处理 · {finish}</p>}
          {spec.requirements && <p className="eng-request-copy">{spec.requirements}</p>}
          {partGroups.map(group => <div className="eng-parts-group" key={group.title}>
            <h4>{group.title}</h4>
            <ul>{group.items.map((item, index) =>
              <li key={index}><span>{item.name}{item.specification && " · " + item.specification}</span>
                <span>{item.perUnit} {item.unit || "件"} / {spec.unit || "台"}</span></li>
            )}</ul>
          </div>)}
        </details>}
      </section>}
      <details className="eng-detail-section eng-review-disclosure eng-history">
        <summary>交接记录 <small>{timeline.length} 条</small></summary>
        <Timeline events={timeline} now={Date.now()} label="任务交接时间线" locale="zh-CN"
          timeZone="Asia/Shanghai" headingLevel={4} scrollToNew={false} />
      </details>
    </div>
    <footer className="eng-detail-actions">
      {feedback && <p className="eng-task-feedback" role={feedbackError ? "alert" : "status"}>{feedback}</p>}
      <div className="eng-detail-navigation" role="group" aria-label="切换任务">
        <Button variant="ghost" size="sm" disabled={busy || !previousId} onClick={() => { if (previousId) onTask(previousId); }}>
          <ChevronLeft size={15} aria-hidden="true" />上一条
        </Button>
        <Button variant="ghost" size="sm" disabled={busy || !nextId} onClick={() => { if (nextId) onTask(nextId); }}>
          下一条<ChevronRight size={15} aria-hidden="true" />
        </Button>
      </div>
      {task.state === "done" && <span className="eng-task-done"><CircleCheck size={15} aria-hidden="true" />销售可提交核算</span>}
      {actionable && <div className="eng-action-buttons" key={task.id}>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => onEdit("return")}>退回补资料</Button>
        {task.state === "pending"
          ? <ActionButton className="eng-primary-action" label="接单" pendingLabel="接单中" successLabel="已接单"
              onAction={onClaim} onActionError={onActionError} />
          : <Button variant="primary" size="sm" className="eng-primary-action" disabled={busy}
              onClick={() => onEdit("complete")}>完成核对</Button>}
      </div>}
    </footer>
  </>;
}
