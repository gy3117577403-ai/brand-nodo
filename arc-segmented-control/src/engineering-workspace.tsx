import { ArrowUpRight, Box, ClipboardList, FileSearch, FileText, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Textarea } from "./arc/textarea/textarea";
import { actOnEngineering, engineeringFileUrl, getEngineeringQueue, returnReasons,
  type EngineeringQueue, type EngineeringTask, type ReturnKind } from "./engineering-api";
import { explain } from "./selection-api";
import { DrawingViewer } from "./selection-drawing";
import "./engineering-workspace.css";

const taskStatuses = [
  { value: "pending", label: "待接收" },
  { value: "working", label: "处理中" },
  { value: "supplement", label: "待补资料" },
  { value: "done", label: "已完成" }
];

const statusLabels = { pending: "待接收", working: "处理中", supplement: "待补资料", done: "已完成", superseded: "已换版" };
const eventDate = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Shanghai",
});
type Filing = { task: EngineeringTask; file: string };
type ReviewDialog = { task: EngineeringTask; action: "return" | "complete" };

function taskStatus(task: EngineeringTask) {
  return task.resubmitted ? "补件待复核" : statusLabels[task.state];
}

function Status({ task }: { task: EngineeringTask }) {
  return <span className="eng-review-status" data-state={task.state}>{taskStatus(task)}</span>;
}

function EngineeringDrawing({ opened, onClose }: { opened: Filing; onClose: () => void }) {
  const { task, file } = opened;
  const url = useCallback((id: string) => engineeringFileUrl(task.id, id), [task.id]);
  return <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
    <DialogContent title={task.name + " · " + task.drawingRevision} className="arc-workbench-theme eng-drawing-dialog">
      <DrawingViewer line={{ files: [...task.drawings, ...task.supplements], revisionLabel: task.drawingRevision }}
        fileUrl={url} preferredFile={file} />
    </DialogContent>
  </Dialog>;
}

function TaskDetail({ task, busy, onFile, onEdit, onClaim }: {
  task: EngineeringTask; busy: boolean; onFile: (file: string) => void;
  onEdit: (action: ReviewDialog["action"]) => void; onClaim: () => void;
}) {
  const spec = task.specs;
  const dimensions = spec.width && spec.depth && spec.height && [spec.width, spec.depth, spec.height].join(" × ") + " mm";
  const original = task.supplements.filter(file => file.sha256 === task.original.sha256).at(-1) ?? task.original;
  const partGroups = [
    { title: "附件", items: task.parts.accessory },
    { title: "辅料", items: task.parts.auxiliary },
    { title: "标配与手工选配", items: task.parts.standard },
  ];
  const facts = [
    ["柜体尺寸", dimensions], ["材质与板厚", [spec.material, spec.thickness && spec.thickness + " mm"].filter(Boolean).join(" · ")],
    ["数量", [spec.quantity, spec.unit].filter(Boolean).join(" ")], ["表面处理", [spec.finish, spec.color].filter(Boolean).join(" · ")],
  ].filter(([, value]) => Boolean(value));
  const actionable = task.state === "pending" || (task.state === "working" && task.assignedToMe);
  return <>
    <div className="eng-detail-body">
      <div className="eng-detail-title">
        <div><h3>{task.name}</h3><p>{task.quoteCode} · 明细 {String(task.lineNumber).padStart(2, "0")} · {task.customer}</p></div>
        <Status task={task} />
      </div>
      {task.assignee && <p className="eng-detail-assignee">技术负责人 <strong>{task.assignee}</strong></p>}
      <section className="eng-request">
        <h4>核对要求</h4>
        <p>{task.request}</p>
        {task.due && <small>核对期限 <time dateTime={task.due}>{task.due}</time></small>}
      </section>
      {task.returnNote && <section className="eng-request eng-return-note">
        <h4>退回原因</h4><p>{task.returnNote}</p>
      </section>}
      {task.conclusion && <section className="eng-request eng-review-result">
        <h4>核对结论</h4><p>{task.conclusion}</p>
      </section>}
      <section className="eng-detail-section" aria-label="原图与补件">
        <h4>原图与补件</h4>
        <div className="eng-file-list">
          <button type="button" onClick={() => onFile(original.id)}>
            <FileText size={16} aria-hidden="true" /><span>{original.name}</span><small>主原图 · {task.drawingRevision}</small>
          </button>
          {task.supplements.filter(file => file.id !== original.id).map(file =>
            <button key={file.id} type="button" onClick={() => onFile(file.id)}>
              <FileText size={16} aria-hidden="true" /><span>{file.name}</span><small>补充资料</small>
            </button>
          )}
        </div>
      </section>
      <section className="eng-detail-section">
        <h4>规格与选配</h4>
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
      <details className="eng-detail-section eng-review-disclosure" open={task.state === "done" || undefined}>
        <summary>交接记录 <small>{task.events.length} 条</small></summary>
        <ol className="eng-timeline">
          {[...task.events].reverse().map((event, index) => <li key={index}>
            <strong>{event.action}</strong><small>{event.actor} · {eventDate.format(new Date(event.at))}</small>
            {event.note && <p>{event.note}</p>}
          </li>)}
        </ol>
      </details>
    </div>
    {actionable && <footer className="eng-detail-actions">
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => onEdit("return")}>退回补资料</Button>
      {task.state === "pending"
        ? <Button variant="primary" size="sm" disabled={busy} onClick={onClaim}>接单</Button>
        : <Button variant="primary" size="sm" disabled={busy} onClick={() => onEdit("complete")}>完成核对</Button>}
    </footer>}
  </>;
}

function EngineeringTasks() {
  const [status, setStatus] = useState(() => {
    const requested = new URLSearchParams(location.search).get("reviewStatus");
    return taskStatuses.find(item => item.value === requested)?.value ?? "pending";
  });
  const [data, setData] = useState<EngineeringQueue | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [viewer, openFile] = useState<Filing | null>(null);
  const [dialog, setDialog] = useState<ReviewDialog | null>(null);
  const [reason, setReason] = useState<ReturnKind>("details");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const refreshing = useCallback(async () => {
    const run = ++request.current;
    try {
      const queue = await getEngineeringQueue();
      if (run !== request.current) return;
      setData(queue);
      setLoadError("");
    } catch (error) {
      if (run === request.current) setLoadError(explain(error));
    }
  }, []);
  useEffect(() => {
    void refreshing();
    const onFocus = () => { void refreshing(); };
    window.addEventListener("focus", onFocus);
    return () => {
      ++request.current;
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshing]);
  const tasks = data?.tasks ?? [];
  const matches = (task: EngineeringTask, filter: string) =>
    task.state === filter || (filter === "done" && task.state === "superseded");
  const rows = tasks.filter(task => matches(task, status));
  const task = rows.find(item => item.id === selectedId) ?? rows[0];
  const current = taskStatuses.find(item => item.value === status) ?? taskStatuses[0];
  function selectStatus(value: string) {
    setStatus(value);
    const address = new URL(location.href);
    if (value === "pending") address.searchParams.delete("reviewStatus");
    else address.searchParams.set("reviewStatus", value);
    history.replaceState(history.state, "", address);
  }
  async function apply(target: EngineeringTask, action: "claim" | "return" | "complete") {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const updated = await actOnEngineering(target, action, action === "claim" ? "" : note, reason);
      ++request.current;
      setData(queue => queue && { ...queue, tasks: queue.tasks.map(item => item.id === updated.id ? updated : item) });
      setSelectedId(updated.id);
      selectStatus(updated.state);
      setDialog(null);
      setNotice({ claim: "已接单", return: "已退回，请销售补齐资料", complete: "已完成核对，销售可继续提交核算" }[action]);
      void refreshing();
    } catch (error) {
      setActionError(explain(error));
      void refreshing();
    } finally {
      setBusy(false);
    }
  }
  return <div className="engineering-task-layout">
    <section className="engineering-card" id="engineering-tasks" aria-labelledby="engineering-tasks-title">
      <header className="engineering-card-heading">
        <h1 id="engineering-tasks-title" tabIndex={-1}><ClipboardList size={18} aria-hidden="true" />技术待办</h1>
        <div className="eng-queue-controls">
          <SegmentedControl className="engineering-task-filter" label="技术任务状态"
            options={taskStatuses.map(option => ({
              ...option, accessory: tasks.some(task => matches(task, option.value))
                ? <small aria-hidden="true">{tasks.filter(task => matches(task, option.value)).length}</small> : undefined,
            }))}
            value={status} onValueChange={value => { selectStatus(value); setNotice(""); setActionError(""); }} />
          <Button variant="ghost" size="sm" aria-label="刷新技术待办" title="刷新技术待办" onClick={() => void refreshing()}>
            <RotateCcw size={15} aria-hidden="true" />
          </Button>
        </div>
      </header>
      <table className="engineering-task-table">
        <caption className="sr-only">技术任务列表</caption>
        <thead><tr>
          <th scope="col">单号 / 柜型</th>
          <th scope="col">当前环节</th>
          <th scope="col">截止时间</th>
        </tr></thead>
        <tbody>
          {rows.map(row => <tr key={row.id} data-selected={row.id === task?.id} onClick={() => setSelectedId(row.id)}>
            <td><button type="button" aria-pressed={row.id === task?.id} className="eng-task-row"
              onClick={() => setSelectedId(row.id)}><strong>{row.quoteCode} <span>{row.drawingRevision}</span></strong><span>{row.name}</span></button></td>
            <td><Status task={row} /></td><td>{row.due || "—"}</td>
          </tr>)}
          {rows.length === 0 && <tr><td colSpan={3}>
            <div className="engineering-empty" role={loadError ? "alert" : "status"}>
              <strong>{loadError || (data ? "暂无" + current.label + "任务" : "正在读取技术待办…")}</strong>
            </div>
          </td></tr>}
        </tbody>
      </table>
      {(data || actionError || notice) && <div className="eng-queue-footer">
        {data && <span>当前经办人 <strong>{data.member}</strong></span>}
        <span role={actionError || loadError ? "alert" : "status"}>{!dialog && (actionError || (rows.length > 0 && loadError) || notice)}</span>
      </div>}
    </section>
    <aside className="engineering-card engineering-task-detail" aria-labelledby="engineering-detail-title">
      <header className="engineering-card-heading"><h2 id="engineering-detail-title">任务详情</h2></header>
      {task ? <TaskDetail task={task} busy={busy} onClaim={() => void apply(task, "claim")}
        onFile={file => openFile({ task, file })} onEdit={action => {
          setActionError(""); setReason("details"); setNote(""); setDialog({ task, action });
        }} /> : <div className="engineering-empty">
        <FileSearch size={22} aria-hidden="true" />
        <p>选择任务后查看原图、规格和待核对项。</p>
      </div>}
    </aside>
    {viewer && <EngineeringDrawing opened={viewer} onClose={() => openFile(null)} />}
    {dialog && <Dialog open onOpenChange={open => { if (!open && !busy) { setDialog(null); setActionError(""); } }}>
      <DialogContent title={dialog.action === "return" ? "退回补资料" : "完成核对"}
        className="arc-workbench-theme sel-dialog eng-action-dialog">
        <p>{dialog.task.quoteCode} · {dialog.task.name} · {dialog.task.drawingRevision}</p>
        {dialog.action === "return" && <Select label="退回类别" options={[...returnReasons]} value={reason}
          onValueChange={value => setReason(value as ReturnKind)} disabled={busy} />}
        <Textarea label={dialog.action === "return" ? "需要补充的资料" : "核对结论"}
          value={note} onChange={event => setNote(event.target.value)} rows={3} maxLength={1600} disabled={busy} />
        {actionError && <p role="alert">{actionError}</p>}
        <div className="sel-dialog-actions">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => { setDialog(null); setActionError(""); }}>取消</Button>
          <Button variant="primary" size="sm" loading={busy} disabled={busy || !note.trim()}
            onClick={() => void apply(dialog.task, dialog.action)}>{dialog.action === "return" ? "确认退回" : "保存结论"}</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </div>;
}

function EngineeringModels({ catalogHref }: { catalogHref: string }) {
  return <div className="engineering-model-layout">
    <section className="engineering-card" aria-labelledby="engineering-config-title">
      <header className="engineering-card-heading"><h1 id="engineering-config-title">工程配置</h1></header>
      <div className="engineering-empty">
        <strong>暂无工程配置</strong>
        <p>接入工程后可按版维护规格、材料、孔位和装配。</p>
      </div>
    </section>
    <section className="engineering-card engineering-model-card" aria-labelledby="engineering-viewport-title">
      <header className="engineering-card-heading"><h2 id="engineering-viewport-title">三维视口</h2></header>
      <div className="engineering-empty engineering-viewport">
        <Box size={34} aria-hidden="true" />
        <strong>暂无关联模型</strong>
        <a className="button secondary engineering-catalog-link" href={catalogHref}>
          查看价格库模型<ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
    </section>
  </div>;
}

function EngineeringWorkspace({ view, catalogHref }: { view: "tasks" | "models"; catalogHref: string }) {
  return view === "models"
    ? <EngineeringModels catalogHref={catalogHref} />
    : <EngineeringTasks />;
}

export function mountEngineeringWorkspace(host: HTMLElement, catalogHref: string) {
  const root = createRoot(host);
  return (view: "tasks" | "models") => root.render(<EngineeringWorkspace view={view} catalogHref={catalogHref} />);
}
