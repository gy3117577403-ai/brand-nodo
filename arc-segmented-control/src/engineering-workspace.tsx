import { ArrowUpRight, Box, ClipboardList, FileSearch, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { ResizablePanel, ResizablePanels } from "./arc/resizable-panels/resizable-panels";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Textarea } from "./arc/textarea/textarea";
import { actOnEngineering, engineeringFileUrl, getEngineeringQueue, returnReasons,
  type EngineeringQueue, type EngineeringTask, type ReturnKind } from "./engineering-api";
import { explain } from "./selection-api";
import { DrawingViewer } from "./selection-drawing";
import { EngineeringReminders } from "./engineering-reminders";
import { EngineeringTaskDetail, ReviewStatus } from "./engineering-task-detail";
import "./engineering-workspace.css";

const taskStatuses = [
  { value: "pending", label: "待接收" },
  { value: "working", label: "处理中" },
  { value: "supplement", label: "待补资料" },
  { value: "done", label: "已完成" }
];

const splitQuery = "(min-width: 860px)";
const resultMessages = { claim: "已接单", return: "已退回，请销售补齐资料", complete: "已完成核对，销售可继续提交核算" };
type Filing = { task: EngineeringTask; file: string };
type ReviewDialog = { task: EngineeringTask; action: "return" | "complete" };
type TaskAction = keyof typeof resultMessages;
type TaskRow = { id: string; due: string; task: EngineeringTask };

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

function TaskTable({ rows, currentId, emptyMessage, onSelect }: {
  rows: EngineeringTask[]; currentId: string | undefined;
  emptyMessage: string; onSelect: (value: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = viewport.current;
    const row = list?.querySelector('.eng-task-row[aria-pressed="true"]')?.closest("tr");
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    const frame = list.getBoundingClientRect();
    const selected = row.getBoundingClientRect();
    const above = selected.top - frame.top;
    const below = selected.bottom - frame.top - list.clientHeight;
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += below;
  }, [currentId]);
  const columns: DataColumn<TaskRow>[] = [
    { key: "quoteCode", label: "单号 / 柜型", width: "49%", sortable: false,
      render: (_, { task: row }) => <button type="button" aria-pressed={row.id === currentId} data-task-key={row.id}
        className="eng-task-row">
        <strong>{row.quoteCode}<small>{row.drawingRevision}</small></strong>
        <span>{row.name}</span>
      </button> },
    { key: "state", label: "当前环节", width: "27%", sortable: false, render: (_, row) => <ReviewStatus task={row.task} /> },
    { key: "due", label: "截止日", width: "24%", sortable: true, numeric: true,
      render: (_, row) => row.due ? <time dateTime={row.due}>{row.due}</time> : "—" },
  ];
  function choose(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element) || window.getSelection()?.isCollapsed === false) return;
    const trigger = event.target.closest("tbody tr")?.querySelector<HTMLButtonElement>(".eng-task-row");
    if (!trigger?.dataset.taskKey) return;
    onSelect(trigger.dataset.taskKey);
    trigger.focus({ preventScroll: true });
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element) || !event.target.matches(".eng-task-row")) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const row = event.target.closest("tr");
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
    const trigger = next?.querySelector<HTMLButtonElement>(".eng-task-row");
    if (!trigger?.dataset.taskKey) return;
    event.preventDefault();
    onSelect(trigger.dataset.taskKey);
    trigger.focus();
  }
  return <div className="eng-table" ref={viewport} onClick={choose} onKeyDown={move}>
    <SortableDataTable rows={rows.map(task => ({ id: task.id, due: task.due, task }))}
      columns={columns} rowKey="id" caption="技术任务列表"
      emptyMessage={emptyMessage} />
  </div>;
}

function EngineeringTasks() {
  const [status, setStatus] = useState(() => {
    const requested = new URLSearchParams(location.search).get("reviewStatus");
    return taskStatuses.find(item => item.value === requested)?.value ?? "pending";
  });
  const [data, setData] = useState<EngineeringQueue | null>(null);
  const [wide, setWide] = useState(() => matchMedia(splitQuery).matches);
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
  const processing = useRef(false);
  const mounted = useRef(true);
  const completionTimer = useRef<number | null>(null);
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
    mounted.current = true;
    void refreshing();
    const screen = matchMedia(splitQuery);
    const onResize = () => setWide(screen.matches);
    const onFocus = () => { if (!processing.current) void refreshing(); };
    screen.addEventListener("change", onResize);
    window.addEventListener("focus", onFocus);
    return () => {
      mounted.current = false;
      ++request.current;
      if (completionTimer.current !== null) window.clearTimeout(completionTimer.current);
      screen.removeEventListener("change", onResize);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshing]);
  const tasks = data?.tasks ?? [];
  const matches = (task: EngineeringTask, filter: string) =>
    task.state === filter || (filter === "done" && task.state === "superseded");
  const rows = tasks.filter(task => matches(task, status));
  const task = rows.find(item => item.id === selectedId) ?? rows[0];
  const currentId = task?.id;
  useEffect(() => {
    if (currentId && currentId !== selectedId) setSelectedId(currentId);
  }, [currentId, selectedId]);
  const current = taskStatuses.find(item => item.value === status) ?? taskStatuses[0];
  function selectStatus(value: string) {
    setStatus(value);
    const address = new URL(location.href);
    if (value === "pending") address.searchParams.delete("reviewStatus");
    else address.searchParams.set("reviewStatus", value);
    history.replaceState(history.state, "", address);
  }
  function selectReminder(id: string) {
    const target = tasks.find(item => item.id === id);
    if (!target || processing.current) return;
    if (!matches(target, status)) selectStatus(target.state);
    setSelectedId(target.id);
    setNotice("");
    setActionError("");
  }
  async function apply(target: EngineeringTask, action: TaskAction) {
    if (processing.current) return;
    processing.current = true;
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const updated = await actOnEngineering(target, action, action === "claim" ? "" : note, reason);
      if (!mounted.current) return;
      ++request.current;
      // Let the Arc button show the confirmed result before the row changes tabs.
      const delay = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 440;
      completionTimer.current = window.setTimeout(() => {
        completionTimer.current = null;
        setData(queue => queue && { ...queue, tasks: queue.tasks.map(item => item.id === updated.id ? updated : item) });
        setSelectedId(updated.id);
        selectStatus(updated.state);
        setDialog(null);
        setNotice(resultMessages[action]);
        processing.current = false;
        setBusy(false);
        void refreshing();
      }, delay);
    } catch (error) {
      processing.current = false;
      setBusy(false);
      throw error;
    }
  }
  function showActionError(error: unknown) {
    setActionError(explain(error));
    void refreshing();
  }
  const queue = <section className="engineering-card eng-queue-card" id="engineering-tasks" aria-labelledby="engineering-tasks-title">
      <header className="engineering-card-heading eng-queue-heading">
        <h1 id="engineering-tasks-title" tabIndex={-1}><ClipboardList size={18} aria-hidden="true" />技术待办</h1>
        <Button variant="ghost" size="sm" aria-label="刷新技术待办" title="刷新技术待办"
          disabled={busy} onClick={() => void refreshing()}>
          <RotateCcw size={15} aria-hidden="true" />
        </Button>
      </header>
      <div className="eng-queue-toolbar">
        <div className="eng-queue-controls">
          <SegmentedControl className="engineering-task-filter" label="技术任务状态"
            options={taskStatuses.map(option => {
              const count = tasks.filter(task => matches(task, option.value)).length;
              return { ...option, accessory: data && <small aria-hidden="true" data-empty={!count || undefined}>{count}</small> };
            })}
            value={status} onValueChange={value => { if (!busy) { selectStatus(value); setNotice(""); setActionError(""); } }} />
        </div>
      </div>
      <TaskTable rows={rows} currentId={currentId}
        emptyMessage={loadError || (data ? "暂无" + current.label + "任务" : "正在读取技术待办…")}
        onSelect={id => { if (!busy) setSelectedId(id); }} />
      {(data || actionError || notice) && <div className="eng-queue-footer">
        {data && <span>技术岗 <strong>{data.member}</strong></span>}
        <span role={actionError || loadError ? "alert" : "status"}>{!dialog && (actionError || (rows.length > 0 && loadError) || notice)}</span>
      </div>}
    </section>;
  const queueRail = <div className="eng-queue-rail">
    {queue}
    <EngineeringReminders tasks={data?.tasks} currentId={currentId} busy={busy}
      loadError={loadError} onSelect={selectReminder} />
  </div>;
  const detail = <aside className="engineering-card engineering-task-detail" id="engineering-task-detail" aria-label="任务详情">
      {task ? <div className="eng-detail-selection" key={task.id}>
        <EngineeringTaskDetail task={task} busy={busy} onClaim={() => apply(task, "claim")} onActionError={showActionError}
        onFile={file => openFile({ task, file })} onEdit={action => {
          setActionError(""); setReason("details"); setNote(""); setDialog({ task, action });
        }} />
      </div> : <div className="engineering-empty">
        <FileSearch size={22} aria-hidden="true" />
        <p>选择任务后查看原图、规格和待核对项。</p>
      </div>}
    </aside>;
  return <>
    <div className="engineering-task-layout" data-split={wide || undefined}>
      {wide
        ? <ResizablePanels label="调整待办和详情宽度">
          <ResizablePanel id="engineering-queue-pane" label="技术待办" defaultSize={55} minSize={320}>
            <div className="eng-pane eng-queue-pane">{queueRail}</div>
          </ResizablePanel>
          <ResizablePanel id="engineering-detail-pane" label="任务详情" defaultSize={45} minSize={350}>
            <div className="eng-pane eng-detail-pane">{detail}</div>
          </ResizablePanel>
        </ResizablePanels>
        : <>{queueRail}{detail}</>}
    </div>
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
          <ActionButton className="eng-primary-action" disabled={!note.trim()}
            label={dialog.action === "return" ? "确认退回" : "保存结论"}
            pendingLabel={dialog.action === "return" ? "退回中" : "保存中"}
            successLabel={dialog.action === "return" ? "已退回" : "已保存"}
            onAction={() => apply(dialog.task, dialog.action)} onActionError={showActionError} />
        </div>
      </DialogContent>
    </Dialog>}
  </>;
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
