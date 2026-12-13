import { ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, History, RotateCcw } from "lucide-react";
import { workspaceMotion } from "./workspace-motion";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Drawer, DrawerContent, useDrawerItem } from "./arc/drawer/drawer";
import { SearchField } from "./arc/search-field/search-field";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, sortDataTableRows, type DataColumn, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import { Textarea } from "./arc/textarea/textarea";
import { actOnEngineering, engineeringFileUrl, engineeringTaskReference, getEngineeringQueue, returnReasons,
  type EngineeringQueue, type EngineeringState, type EngineeringTask, type ReturnKind } from "./engineering-api";
import { quoteTimeInput } from "./quote-flow-api";
import { explain, type Point } from "./selection-api";
import { DrawingViewer } from "./selection-drawing";
import { EngineeringCardArt } from "./engineering-card-art";
import { CabinetEntry, CabinetWorkspace, cabinetHref, canOpenCabinet } from "./engineering-cabinet";
import { EngineeringReminders } from "./engineering-reminders";
import { EngineeringRecentReviews, recentReviews } from "./engineering-recent-reviews";
import { EngineeringModelResources } from "./engineering-model-resources";
import { EngineeringReviewStudio } from "./engineering-review-studio";
import { EngineeringTaskDetail, ReviewStatus, engineeringTaskFiles } from "./engineering-task-detail";
import { EngineeringWorkweek } from "./engineering-workweek";
import "./engineering-theme.css";
import "./engineering-workspace.css";

const taskStatuses = [
  { value: "pending", label: "待接收" },
  { value: "working", label: "处理中" },
  { value: "supplement", label: "待补资料" },
] as const;

const assigneeOptions = [
  { value: "all", label: "全部经办人" },
  { value: "mine", label: "只看我的" },
];

const compactQuery = "(width < 880px)";
type ActiveFilter = typeof taskStatuses[number]["value"];
type TaskFilter = ActiveFilter | "done";
const taskFilter = (state: EngineeringState): TaskFilter => state === "superseded" ? "done" : state;
const resultMessages = { claim: "已接单", return: "已退回，请销售补齐资料", complete: "已完成核对，销售可继续提交核算" };
type Filing = { task: EngineeringTask; file: string; point?: Point };
type ReviewDialog = { task: EngineeringTask; action: "return" | "complete" };
type TaskAction = keyof typeof resultMessages;
type TaskRow = { id: string; due: string; task: EngineeringTask };
type TaskSelection = { id: string; source: "queue" | "recent" | "linked" };

function dueTone(task: EngineeringTask, today: string) {
  if (!task.due || taskFilter(task.state) === "done") return undefined;
  return task.due < today ? "overdue" : task.due === today ? "today" : undefined;
}

function EngineeringDrawing({ opened, onClose, onRestoreFocus }: {
  opened: Filing; onClose: () => void; onRestoreFocus: (event: Event) => void;
}) {
  const { task, file, point } = opened;
  const url = useCallback((id: string) => engineeringFileUrl(task.id, id), [task.id]);
  const files = engineeringTaskFiles(task);
  const fileTabs = files.map(({ file: entry, label }, index) => {
    if (label === "主原图") return { value: entry.id, label: (entry.revisionLabel || task.drawingRevision) + " 主图" };
    const sizeInName = label === "补件" && files.length === 2 ? entry.name.match(/\bA[0-6]\b/i)?.[0].toUpperCase() : "";
    const shortLabel = sizeInName ? sizeInName + " " + label : files.length > 2 ? label + " " + index : label;
    return { value: entry.id, label: shortLabel };
  });
  return <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
    <DialogContent title={task.name + " · " + task.drawingRevision}
      closeLabel="关闭图纸预览"
      description={task.quoteCode + " · 明细 " + String(task.lineNumber).padStart(2, "0")} onCloseAutoFocus={onRestoreFocus}
      className="arc-workbench-theme eng-theme eng-drawing-dialog">
      <DrawingViewer line={{ files: files.map(item => item.file), revisionLabel: task.drawingRevision }}
        fileUrl={url} preferredFile={file} fileTabs={fileTabs}
        locate={point ? { point, label: "补件问题", seq: 0 } : null} />
    </DialogContent>
  </Dialog>;
}

function TaskTable({ rows, currentId, emptyMessage, busy, onSelect, onSort }: {
  rows: TaskRow[]; currentId: string | undefined; onSort: (value: SortState) => void;
  emptyMessage: string; busy: boolean; onSelect: (value: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = viewport.current;
    const row = list?.querySelector('.eng-task-row[aria-expanded="true"]')?.closest("tr");
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    const frame = list.getBoundingClientRect();
    const selected = row.getBoundingClientRect();
    const above = selected.top - frame.top;
    const below = selected.bottom - frame.top - list.clientHeight;
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += below;
  }, [currentId]);
  const now = Date.now();
  const today = quoteTimeInput(now, 10);
  const dueBy = quoteTimeInput(now + 2 * 86_400_000, 10);
  const columns: DataColumn<TaskRow>[] = [
    { key: "model", label: "型号 / 客户", width: "36%", sortable: false,
      render: (_, { task: row }) => <button type="button" aria-expanded={row.id === currentId}
        aria-haspopup="dialog" aria-controls={row.id === currentId ? "engineering-task-detail" : undefined}
        data-task-key={row.id} className="eng-task-row" disabled={busy}>
        <strong>{row.name}</strong>
        {row.customer && <span>{row.customer}</span>}
      </button> },
    { key: "quoteCode", label: "单号 / 图版", width: "17%", sortable: false,
      render: (_, { task: row }) => <span className="eng-table-document">
        <strong>{row.quoteCode}</strong><span className="eng-revision-badge">{row.drawingRevision}</span>
        <small>明细 {String(row.lineNumber).padStart(2, "0")}</small>
      </span> },
    { key: "state", label: "当前环节", width: "27%", sortable: false,
      render: (_, { task: row }) => <span className="eng-task-state">
        <ReviewStatus task={row} />
        {row.state === "working" && row.assignee && <small>{row.assignedToMe ? "我" : row.assignee}</small>}
      </span> },
    { key: "due", label: "截止日", width: "20%", sortable: true, numeric: true,
      render: (_, { task: row }) => {
        if (!row.due) return "—";
        const urgency = dueTone(row, today);
        const approaching = taskFilter(row.state) !== "done" && row.due <= dueBy;
        return <span className="eng-table-deadline" data-urgency={urgency ?? (approaching ? "soon" : undefined)}>
          {urgency && <small>{urgency === "overdue" ? "已逾期" : "今天到期"}</small>}
          <time dateTime={row.due}>{row.due}</time>
        </span>;
      } },
  ];
  function choose(event: MouseEvent<HTMLDivElement>) {
    if (busy || !(event.target instanceof Element) || window.getSelection()?.isCollapsed === false) return;
    const trigger = event.target.closest("tbody tr")?.querySelector<HTMLButtonElement>(".eng-task-row");
    if (!trigger?.dataset.taskKey) return;
    onSelect(trigger.dataset.taskKey);
    trigger.focus({ preventScroll: true });
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (busy || !(event.target instanceof Element) || !event.target.matches(".eng-task-row")) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const row = event.target.closest("tr");
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
    const trigger = next?.querySelector<HTMLButtonElement>(".eng-task-row");
    if (!trigger?.dataset.taskKey) return;
    event.preventDefault();
    if (currentId) onSelect(trigger.dataset.taskKey);
    trigger.focus();
  }
  return <div className="eng-table" ref={viewport} onClick={choose} onKeyDown={move}>
    <SortableDataTable rows={rows} onSortChange={onSort}
      getSortLabel={(column, direction) => "按" + column + "排序" + (direction ? "，当前" + (direction === "asc" ? "升序" : "降序") : "")}
      columns={columns} rowKey="id" caption="技术任务列表"
      emptyMessage={emptyMessage} />
  </div>;
}

function EngineeringTasks({ active, openCabinet }: { active: boolean; openCabinet: (task: string) => void }) {
  const [status, setStatus] = useState<TaskFilter>(() => {
    const requested = new URLSearchParams(location.search).get("reviewStatus");
    return requested === "done" ? "done" : taskStatuses.find(item => item.value === requested)?.value ?? "pending";
  });
  const [query, setQuery] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [data, setData] = useState<EngineeringQueue | null>(null);
  const [listSort, setListSort] = useState<SortState | null>(null);
  const [compact, setCompact] = useState(() => matchMedia(compactQuery).matches);
  const [selection, setSelection] = useState<TaskSelection | null>(null);
  const [viewer, openFile] = useState<Filing | null>(null);
  const [dialog, setDialog] = useState<ReviewDialog | null>(null);
  const [reason, setReason] = useState<ReturnKind>("details");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const previousFilter = useRef({ status, mineOnly });
  useLayoutEffect(() => {
    const section = layoutRef.current?.querySelector("#engineering-tasks");
    const body = section?.querySelector("tbody");
    if (!section || !body) return;
    workspaceMotion.loading(section, !data && !loadError, body);
    if (previousFilter.current.status !== status || previousFilter.current.mineOnly !== mineOnly) {
      workspaceMotion.change(body, 100);
    }
    previousFilter.current = { status, mineOnly };
  }, [status, mineOnly, data, loadError]);
  const activeFilter = useRef<ActiveFilter>(status === "done" ? "pending" : status);
  const restoreTask = useRef("");
  const detailOpener = useRef<HTMLElement | null>(null);
  const actionOpener = useRef<HTMLElement | null>(null);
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
      return queue;
    } catch (error) {
      if (run === request.current) setLoadError(explain(error));
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void refreshing();
    const screen = matchMedia(compactQuery);
    const onResize = () => setCompact(screen.matches);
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
  const recent = useMemo(() => recentReviews(data?.tasks ?? []), [data]);
  const historyOpen = status === "done";
  const working = status === "working";
  const search = historyOpen ? "" : query.normalize("NFKC").trim().toLowerCase();
  const onlyMine = working && mineOnly;
  const rows = useMemo(() => {
    const terms = search ? search.split(/\s+/) : [];
    return (data?.tasks ?? [])
      .filter(task => taskFilter(task.state) === status && (!onlyMine || task.assignedToMe))
      .filter(task => {
        if (terms.length === 0) return true;
        const fields = [engineeringTaskReference(task), task.name, task.customer].join(" ").normalize("NFKC").toLowerCase();
        return terms.every(term => fields.includes(term));
      })
      .map(task => ({ id: task.id, due: task.due, task }));
  }, [data, status, search, onlyMine]);
  const orderedRows = useMemo(() => sortDataTableRows(rows, listSort), [rows, listSort]);
  const task = tasks.find(item => item.id === selection?.id);
  const shown = useDrawerItem(task);
  const orderedIds = selection?.source === "linked" ? [] :
    selection?.source === "recent" ? recent.map(row => row.task.id) : orderedRows.map(row => row.id);
  const position = orderedIds.indexOf(shown?.id ?? "");
  const previousId = position > 0 ? orderedIds[position - 1] : undefined;
  const nextId = position >= 0 ? orderedIds[position + 1] : undefined;
  const showRecent = !historyOpen && recent.length > 0;
  const queueTitle = historyOpen ? "办理记录" : "技术待办";
  const current = taskStatuses.find(item => item.value === status);
  const noTasks = historyOpen ? "暂无办理记录" : "暂无" + current?.label + "任务";
  const emptyMessage = loadError || (data ? (search || onlyMine ? "没有符合条件的任务" : noTasks) : "正在读取技术待办…");
  const selectStatus = useCallback((value: TaskFilter) => {
    setStatus(value);
    if (value !== "done") activeFilter.current = value;
    const address = new URL(location.href);
    if (value === "pending") address.searchParams.delete("reviewStatus");
    else address.searchParams.set("reviewStatus", value);
    history.replaceState(history.state, "", address);
  }, []);
  useEffect(() => {
    if (!selection || !data) return;
    if (!task) setSelection(null);
    else if (selection.source === "queue" && taskFilter(task.state) !== status) selectStatus(taskFilter(task.state));
  }, [data, selection, selectStatus, status, task]);
  function switchFilter(value: TaskFilter) {
    if (processing.current || status === value) return;
    restoreTask.current = "";
    detailOpener.current = null;
    setSelection(null);
    setNotice("");
    setActionError("");
    selectStatus(value);
  }
  function toggleHistory() {
    switchFilter(historyOpen ? activeFilter.current : "done");
    requestAnimationFrame(() => {
      const target = historyOpen ? ".eng-history-button" : "#engineering-tasks-title";
      layoutRef.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    });
  }
  function selectTask(id: string, source: TaskSelection["source"] = "queue") {
    const target = tasks.find(item => item.id === id);
    if (!target || processing.current) return;
    const filter = taskFilter(target.state);
    if (source === "queue" && filter !== status) selectStatus(filter);
    if (id === selection?.id && source === selection.source) return;
    restoreTask.current = "";
    detailOpener.current = null;
    setSelection({ id, source });
    setNotice("");
    setActionError("");
  }
  function drawerCloseButton() {
    return document.querySelector<HTMLButtonElement>('#engineering-task-detail[data-state="open"] [aria-label="关闭任务详情"]');
  }
  async function openLinkedTask(id: string, opener: HTMLElement) {
    const found = tasks.some(item => item.id === id) || (await refreshing())?.tasks.some(item => item.id === id);
    if (!found || !mounted.current || processing.current) return false;
    detailOpener.current = opener;
    restoreTask.current = "";
    setSelection({ id, source: "linked" });
    setNotice("");
    setActionError("");
    requestAnimationFrame(() => drawerCloseButton()?.focus({ preventScroll: true }));
    return true;
  }
  function closeTask(restoreFocus = true) {
    if (processing.current) return;
    restoreTask.current = restoreFocus ? selection?.id ?? "" : "";
    if (!restoreFocus) detailOpener.current = null;
    setSelection(null);
    setNotice("");
    setActionError("");
  }
  function restoreRowFocus(event: Event) {
    event.preventDefault();
    const id = restoreTask.current;
    restoreTask.current = "";
    const opener = detailOpener.current;
    detailOpener.current = null;
    if (opener?.isConnected) {
      opener.focus({ preventScroll: true });
      return;
    }
    if (!id) return;
    const row = layoutRef.current?.querySelector<HTMLButtonElement>(`[data-task-key="${CSS.escape(id)}"]`);
    (row ?? layoutRef.current?.querySelector<HTMLElement>("#engineering-tasks-title"))?.focus({ preventScroll: true });
  }
  function rememberActionOpener() {
    actionOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  function restoreActionFocus(event: Event) {
    event.preventDefault();
    const opener = actionOpener.current;
    actionOpener.current = null;
    requestAnimationFrame(() => {
      (opener?.isConnected ? opener : drawerCloseButton())?.focus({ preventScroll: true });
    });
  }
  async function apply(target: EngineeringTask, action: TaskAction,
    details: { note: string; reason: ReturnKind; point?: Point } = { note, reason }) {
    if (processing.current) return;
    processing.current = true;
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const updated = await actOnEngineering(target, action, action === "claim" ? "" : details.note, details.reason, details.point);
      if (!mounted.current) return;
      ++request.current;
      // Let the Arc button show the confirmed result before the row changes tabs.
      const delay = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 440;
      completionTimer.current = window.setTimeout(() => {
        completionTimer.current = null;
        setData(queue => queue && { ...queue, tasks: queue.tasks.map(item => item.id === updated.id ? updated : item) });
        setSelection({ id: updated.id, source: "queue" });
        selectStatus(taskFilter(updated.state));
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
  return <>
    <div className="engineering-task-layout arc-workbench-theme eng-theme" ref={layoutRef}>
      <div className="ow-engineering" hidden ref={orderTaskSlot} />
      <section className="engineering-card eng-queue-card" id="engineering-tasks" aria-labelledby="engineering-tasks-title">
        <header className="engineering-card-heading eng-queue-heading">
          <h1 id="engineering-tasks-title" tabIndex={-1}><ClipboardList size={18} aria-hidden="true" />{queueTitle}</h1>
          {!historyOpen && <div className="eng-queue-toolbar">
            <SegmentedControl className="engineering-task-filter" label="技术任务状态"
              options={taskStatuses.map(option => {
                const count = tasks.filter(item => item.state === option.value).length;
                return { ...option, accessory: data && <small aria-hidden="true" data-empty={!count || undefined}>{count}</small> };
              })}
              value={status} onValueChange={value => {
                const filter = taskStatuses.find(item => item.value === value);
                if (filter) switchFilter(filter.value);
              }} />
          </div>}
          <EngineeringCardArt kind="tasks" />
          {!historyOpen && <div className="eng-queue-tools" role="group" aria-label="技术待办筛选">
            <div className="eng-queue-search">
              <SearchField label="搜索技术待办" clearLabel="清除搜索" placeholder="单号、型号、客户、图版"
                value={query} onValueChange={setQuery} disabled={busy} />
            </div>
            {working && <div className="eng-queue-assignee" data-filtered={mineOnly || undefined}>
              <Select id="engineering-task-assignee" label="经办人" options={assigneeOptions}
                value={mineOnly ? "mine" : "all"} onValueChange={value => setMineOnly(value === "mine")} disabled={busy} />
            </div>}
          </div>}
          <div className="eng-queue-actions">
            <EngineeringReminders tasks={data?.tasks} currentId={task?.id} busy={busy}
              loadError={loadError} onSelect={id => {
                selectTask(id);
                requestAnimationFrame(() => drawerCloseButton()?.focus({ preventScroll: true }));
              }} />
            {!showRecent && <Button variant="ghost" size="sm" className="eng-history-button" disabled={busy}
              onClick={toggleHistory}>
              {historyOpen ? <ArrowLeft size={15} aria-hidden="true" /> : <History size={15} aria-hidden="true" />}
              {historyOpen ? "返回待办" : "办理记录"}
            </Button>}
            <Button variant="ghost" size="sm" className="eng-icon-button" aria-label="刷新技术待办" title="刷新技术待办"
              disabled={busy} onClick={() => void refreshing()}>
              <RotateCcw size={15} aria-hidden="true" />
            </Button>
          </div>
        </header>
        <TaskTable rows={rows} currentId={task?.id} busy={busy}
          emptyMessage={emptyMessage}
          onSelect={selectTask} onSort={setListSort} />
        {loadError && rows.length > 0 && <p className="eng-queue-message" role="alert">{loadError}</p>}
      </section>
      {!historyOpen && data && <EngineeringReviewStudio key={data.member} queue={data} busy={busy}
        onOpen={() => { if (selection) closeTask(false); }}
        onReturn={(target, note, point) => apply(target, "return", { note, reason: "details", point })}
        onRefresh={() => void refreshing()} />}
      {!historyOpen && <EngineeringWorkweek tasks={data?.tasks} busy={busy} loadError={loadError}
        onOpen={openLinkedTask} onLocate={(target, point, opener) => {
          if (processing.current) return;
          actionOpener.current = opener;
          openFile({ task: target, file: point.file, point });
        }} />}
      {!historyOpen && <div className="eng-home-extras">
        {showRecent && <EngineeringRecentReviews reviews={recent} currentId={task?.id} busy={busy}
          onSelect={id => selectTask(id, "recent")} onHistory={toggleHistory} />}
        <EngineeringModelResources onOpenTask={openLinkedTask} />
      </div>}
    </div>
    {active && shown && <Drawer open={Boolean(task)} modal={compact} onOpenChange={open => { if (!open) closeTask(); }}>
      <DrawerContent side="right" id="engineering-task-detail" aria-label="任务详情" aria-labelledby={undefined}
        aria-modal={compact || undefined} aria-busy={busy || undefined} closeLabel="关闭任务详情"
        title={shown.name} titleAccessory={<ReviewStatus task={shown} />}
        description={<span className="eng-detail-meta">
          <span className="eng-detail-topline">
            <span className="eng-detail-reference">
              {engineeringTaskReference(shown)}
            </span>
            <span className="eng-detail-navigation" role="group" aria-label="切换任务">
              <Button variant="ghost" size="sm" aria-label="上一条" title="上一条" disabled={busy || !previousId}
                onClick={() => { if (previousId) selectTask(previousId, selection?.source); }}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="sm" aria-label="下一条" title="下一条" disabled={busy || !nextId}
                onClick={() => { if (nextId) selectTask(nextId, selection?.source); }}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </span>
          </span>
          {(shown.customer || shown.assignee || shown.due) && <span className="eng-detail-context">
            {(shown.customer || shown.assignee) && <span className="eng-detail-customer">
              {[shown.customer, shown.assignee].filter(Boolean).join(" · ")}
            </span>}
            {shown.due && <span className="eng-task-deadline" data-urgency={dueTone(shown, quoteTimeInput(Date.now(), 10))}>
              截止 <time dateTime={shown.due}>{shown.due}</time>
            </span>}
          </span>}
        </span>}
        className="arc-workbench-theme eng-theme eng-detail-drawer" onCloseAutoFocus={restoreRowFocus}
        onInteractOutside={event => { if (!compact || processing.current) event.preventDefault(); }}
        onEscapeKeyDown={event => { if (processing.current) event.preventDefault(); }}>
        <div className="eng-detail-selection">
          <EngineeringTaskDetail task={shown} busy={busy} feedback={dialog ? "" : actionError || notice}
            feedbackError={Boolean(actionError)}
            onCabinet={canOpenCabinet(shown) ? () => openCabinet(shown.id) : undefined}
            onClaim={() => apply(shown, "claim")} onActionError={showActionError}
            onFile={(file, opener) => { actionOpener.current = opener; openFile({ task: shown, file }); }} onEdit={action => {
              rememberActionOpener(); setActionError(""); setReason("details"); setNote(""); setDialog({ task: shown, action });
            }} />
        </div>
      </DrawerContent>
    </Drawer>}
    {active && viewer && <EngineeringDrawing opened={viewer} onClose={() => openFile(null)} onRestoreFocus={restoreActionFocus} />}
    {active && dialog && <Dialog open onOpenChange={open => { if (!open && !busy) { setDialog(null); setActionError(""); } }}>
      <DialogContent title={dialog.action === "return" ? "退回补资料" : "完成核对"}
        closeLabel="关闭办理窗口"
        className="arc-workbench-theme eng-theme sel-dialog eng-action-dialog" onCloseAutoFocus={restoreActionFocus}>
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

function EngineeringWorkspace({ view, catalogHref, taskId, host, taskScroll, navigate }: {
  view: "tasks" | "models"; catalogHref: string; taskId: string | null; host: HTMLElement;
  taskScroll: number; navigate: (href: string, replace?: boolean) => boolean;
}) {
  const active = view === "tasks";
  const [visitedTasks, setVisitedTasks] = useState(active);
  const [specTab, setSpecTab] = useState("spec");
  const [drawing, setDrawing] = useState<Filing | null>(null);
  const drawingOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (active) setVisitedTasks(true); }, [active]);
  useLayoutEffect(() => { host.scrollTop = active ? taskScroll : 0; }, [active, host, taskId, taskScroll]);
  return <>
    {(active || visitedTasks) && <div hidden={!active}>
      <EngineeringTasks active={active} openCabinet={task => { navigate(cabinetHref(task)); }} />
    </div>}
    {!active && (taskId ? <CabinetWorkspace key={taskId} taskId={taskId} navigate={navigate}
      specTab={specTab} onSpecTab={setSpecTab} onDrawing={(task, opener) => {
      drawingOpener.current = opener;
      setDrawing({ task, file: task.originalFileId });
    }} /> : <CabinetEntry catalogHref={catalogHref} navigate={navigate} />)}
    {!active && drawing && drawing.task.id === taskId && <EngineeringDrawing opened={drawing}
      onClose={() => setDrawing(null)} onRestoreFocus={event => {
        event.preventDefault();
        drawingOpener.current?.focus({ preventScroll: true });
      }} />}
  </>;
}

export function mountEngineeringWorkspace(host: HTMLElement, catalogHref: string, navigate: (href: string, replace?: boolean) => boolean) {
  const root = createRoot(host);
  let previousView: "tasks" | "models" | null = null;
  let taskScroll = 0;
  return (view: "tasks" | "models" | null, taskId: string | null = null) => {
    if (previousView === "tasks" && view === "models") taskScroll = host.scrollTop;
    previousView = view;
    root.render(view && <EngineeringWorkspace view={view} catalogHref={catalogHref} host={host}
      taskId={taskId} taskScroll={taskScroll} navigate={navigate} />);
  };
}

function orderTaskSlot(node: HTMLDivElement | null) {
  if (!node) return;
  return (window as Window & { NodoOrders?: {
    engineering: (host: HTMLElement) => (() => void) | undefined
  }}).NodoOrders?.engineering(node);
}
