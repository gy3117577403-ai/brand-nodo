import { ArrowLeft, ArrowRight, ChartColumn, ChevronLeft, ChevronRight, DraftingCompass, History, ListTodo, RotateCcw } from "lucide-react";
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
import { CabinetEntry, CabinetWorkspace, cabinetHref, canOpenCabinet } from "./engineering-cabinet";
import { EngineeringReminders } from "./engineering-reminders";
import { EngineeringRecentReviews, recentReviews } from "./engineering-recent-reviews";
import { EngineeringModelResources } from "./engineering-model-resources";
import { EngineeringReviewStudio } from "./engineering-review-studio";
import { EngineeringTaskDetail, ReviewStatus, engineeringTaskFiles } from "./engineering-task-detail";
import { EngineeringWorkweek } from "./engineering-workweek";
import { EngineeringQuoteCosting } from "./engineering-quote-costing";
import { costingStatus } from "./quote-technical-costing-api";
import "./engineering-theme.css";
import "./engineering-workspace.css";

const todoCategories = [
  { value: "drawing", label: "待出图" },
  { value: "complaint", label: "客诉处理" },
  { value: "collaboration", label: "协同跟进" },
  { value: "assignment", label: "待分配" },
] as const;

const assigneeOptions = [
  { value: "all", label: "全部处理人" },
  { value: "mine", label: "待我处理" },
];

const compactQuery = "(width < 880px)";
type ActiveFilter = typeof todoCategories[number]["value"];
type TaskFilter = ActiveFilter | "done";
type OrderTaskStatus = "pending" | "assignment" | "working" | "supplement" | "review" | "complaint" | "done";

function taskFilter(state: EngineeringState | OrderTaskStatus): TaskFilter {
  if (state === "done" || state === "superseded") return "done";
  if (state === "assignment" || state === "complaint") return state;
  return "drawing";
}

const resultMessages = { claim: "已接单", return: "已退回，请销售补齐资料", complete: "已完成核对，销售可继续提交核算" };

function orderFilter(row: OrderDrawingRow): TaskFilter {
  return row.costing && row.status !== "done" ? "collaboration" : taskFilter(row.status);
}
type Filing = { task: EngineeringTask; file: string; point?: Point };
type ReviewDialog = { task: EngineeringTask; action: "return" | "complete" };
type TaskAction = keyof typeof resultMessages;
type OrderDrawingRow = {
  id: string; name: string; customer: string; reference: string; searchText?: string; relatedOrder?: string;
  status: OrderTaskStatus; phase: string; due: string; assignedToMe: boolean; assignee?: string; open: () => void; costing?: boolean;
};
type OrderDrawingQueue = { rows: OrderDrawingRow[]; supervisor: boolean; failure: string };
type OrderDrawingController = { refresh: () => Promise<boolean>; dispose: () => void };
type TaskRow = { id: string; due: string; task: EngineeringTask } | { id: string; due: string; order: OrderDrawingRow };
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

function TaskTable({ rows, currentId, emptyMessage, busy, onSelect, onSort, drawingDeadline }: {
  rows: TaskRow[]; currentId: string | undefined; onSort: (value: SortState) => void;
  emptyMessage: string; busy: boolean; onSelect: (value: string) => void; drawingDeadline: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = viewport.current;
    const row = list?.querySelector('.eng-task-action[aria-expanded="true"]')?.closest("tr");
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
    { key: "id", label: "单号 / 客户", width: "24%", sortable: false,
      render: (_, entry) => {
        const order = "order" in entry ? entry.order : undefined;
        const kind = order ? order.costing ? "报价" : order.status === "complaint" ? "客诉" : "订单" : "报价";
        const reference = "order" in entry ? entry.order.reference : entry.task.quoteCode;
        const customer = "order" in entry ? entry.order.customer : entry.task.customer;
        const relatedOrder = order?.relatedOrder;
        return <div className="home-todo-item">
          <div className="home-todo-order-line">
            <strong className="home-todo-number">{reference}</strong>
            <span className="home-todo-type" data-type={kind}>{kind}</span>
          </div>
          <span className="home-todo-context">{customer || (relatedOrder && "关联订单 " + relatedOrder) || "—"}</span>
        </div>;
      } },
    { key: "state", label: "当前环节", width: "41%", sortable: false,
      render: (_, entry) => <div className="home-todo-flow">
        {"order" in entry ? <>
          <span className="eng-order-phase" data-stage={entry.order.status}>{entry.order.phase}</span>
          <span className="home-todo-caption">{entry.order.name}</span>
        </> : <>
          <ReviewStatus task={entry.task} />
          <span className="home-todo-caption">{entry.task.name} · {entry.task.drawingRevision}</span>
        </>}
      </div> },
    { key: "assignee", label: "处理人", width: "13%", sortable: false,
      render: (_, entry) => <span className="home-todo-owner">
        {("order" in entry ? entry.order.assignee : entry.task.assignee) || "—"}
      </span> },
    { key: "due", label: drawingDeadline ? "画图截止时间" : "处理截止时间", width: "22%", sortable: true, numeric: true,
      render: (_, entry) => {
        const row = "order" in entry ? entry.order : entry.task;
        const complete = taskFilter("order" in entry ? entry.order.status : entry.task.state) === "done";
        const action = "order" in entry && entry.order.costing ? "查看" : complete ? "查看记录" : "order" in entry && entry.order.status === "complaint" ? "记录客户确认"
          : "order" in entry && entry.order.phase === "待技术主管接收" ? "去接收"
          : "order" in entry && entry.order.status === "assignment" ? "去分配"
          : "order" in entry && entry.order.status === "review" ? "去审核" : "查看任务";
        const dueDate = entry.due.slice(0, 10);
        const overdue = entry.due.includes("T") ? Date.parse(entry.due + "+08:00") < now : dueDate < today;
        const urgency = complete || !dueDate ? undefined : overdue ? "overdue" : dueDate === today ? "today" : undefined;
        return <div className="home-todo-row-end">
          <button type="button" aria-expanded={row.id === currentId} aria-haspopup={"order" in entry && entry.order.costing ? undefined : "dialog"}
            aria-controls={row.id === currentId ? "engineering-task-detail" : undefined}
            aria-label={("order" in entry ? entry.order.reference : entry.task.quoteCode) + "，" + action}
            data-task-key={row.id} className="home-todo-open eng-task-action"
            data-actionable={!complete || undefined} disabled={busy}>
            {action}<ArrowRight size={13} aria-hidden="true" />
          </button>
          {dueDate && <span className="eng-table-deadline" data-urgency={urgency ?? (!complete && dueDate <= dueBy ? "soon" : undefined)}>
            {urgency && <small>{urgency === "overdue" ? "已逾期" : "今天到期"}</small>}
            <time dateTime={entry.due}>{entry.due.replace("T", " ")}</time>
          </span>}
        </div>;
      } },
  ];
  function choose(event: MouseEvent<HTMLDivElement>) {
    if (busy || !(event.target instanceof Element) || window.getSelection()?.isCollapsed === false) return;
    const trigger = event.target.closest("tbody tr")?.querySelector<HTMLButtonElement>(".eng-task-action");
    if (!trigger?.dataset.taskKey) return;
    onSelect(trigger.dataset.taskKey);
    trigger.focus({ preventScroll: true });
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (busy || !(event.target instanceof Element) || !event.target.matches(".eng-task-action")) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const row = event.target.closest("tr");
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
    const trigger = next?.querySelector<HTMLButtonElement>(".eng-task-action");
    if (!trigger?.dataset.taskKey) return;
    event.preventDefault();
    if (currentId) onSelect(trigger.dataset.taskKey);
    trigger.focus();
  }
  return <div className="home-todo-table eng-table" ref={viewport} onClick={choose} onKeyDown={move}>
    <SortableDataTable rows={rows} onSortChange={onSort}
      getSortLabel={(column, direction) => "按" + column + "排序" + (direction ? "，当前" + (direction === "asc" ? "升序" : "降序") : "")}
      columns={columns} rowKey="id" caption="技术任务列表"
      emptyMessage={emptyMessage} />
  </div>;
}

function EngineeringTasks({ active, openCabinet, openCosting }: {
  active: boolean; openCabinet: (task: string) => void; openCosting: (task: string, status: TaskFilter) => void;
}) {
  const [status, setStatus] = useState<TaskFilter>(() => {
    const requested = new URLSearchParams(location.search).get("reviewStatus");
    return requested === "done" ? "done" : todoCategories.find(item => item.value === requested)?.value ?? "drawing";
  });
  const [query, setQuery] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [data, setData] = useState<EngineeringQueue | null>(null);
  const [orderQueue, setOrderQueue] = useState<OrderDrawingQueue>({rows: [], supervisor: false, failure: ""});
  const layoutRef = useRef<HTMLDivElement>(null);
  const orderController = useRef<OrderDrawingController | undefined>(undefined);
  useEffect(() => {
    if (!layoutRef.current) return;
    const api = (window as Window & { NodoOrders?: {
      engineering: (host: HTMLElement, update: (queue: OrderDrawingQueue) => void) => OrderDrawingController | undefined
    }}).NodoOrders;
    orderController.current = api?.engineering(layoutRef.current, setOrderQueue);
    return () => {
      orderController.current?.dispose();
      orderController.current = undefined;
    };
  }, []);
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
  const activeFilter = useRef<ActiveFilter>(status === "done" ? "drawing" : status);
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
  useEffect(() => { if (active) void refreshing(); }, [active, refreshing]);
  useEffect(() => {
    mounted.current = true;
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
  const supervisor = orderQueue.supervisor || Boolean(data?.costingRequests?.some(task => task.canAssign));
  const tasks = useMemo(() => (data?.tasks ?? []).filter(task=>orderQueue.supervisor || !task.restricted),
    [data, orderQueue.supervisor]);
  const costingRows = useMemo<OrderDrawingRow[]>(() => (data?.costingRequests ?? []).filter(task => task.state !== "superseded").map(task => ({
    id: task.id, reference: task.code, customer: task.customer, name: "报价技术核算", costing: true,
    status: task.state === "done" ? "done" : task.state === "pending" ? "assignment" : "working",
    phase: costingStatus[task.state], due: "", assignedToMe: task.assignedToMe || task.canAssign,
    assignee: task.assignee || (task.canAssign ? "技术主管" : ""), open: () => openCosting(task.id, task.state === "done" ? "done" : "collaboration"),
  })), [data, openCosting]);
  const recent = useMemo(() => recentReviews(tasks), [tasks]);
  const historyOpen = status === "done";
  const search = historyOpen ? "" : query.normalize("NFKC").trim().toLowerCase();
  const filterByAssignee = !historyOpen && supervisor;
  const onlyMine = filterByAssignee && mineOnly;
  const selectedCategory = status === "assignment" && !supervisor ? "drawing" : status;
  const scopedTasks = useMemo(() => onlyMine ? tasks.filter(task => task.assignedToMe) : tasks, [tasks, onlyMine]);
  const scopedOrders = useMemo(() => [...orderQueue.rows, ...costingRows].filter(order =>
    (supervisor || order.status !== "assignment" && order.status !== "review") && (!onlyMine || order.assignedToMe)),
    [orderQueue.rows, costingRows, supervisor, onlyMine]);
  const counts: Record<ActiveFilter, number> = { drawing: 0, complaint: 0, collaboration: 0, assignment: 0 };
  for (const entry of [...scopedTasks, ...scopedOrders]) {
    const category = "status" in entry ? orderFilter(entry) : taskFilter(entry.state);
    if (category !== "done") counts[category]++;
  }
  const options = todoCategories.filter(item => item.value !== "assignment" || supervisor);
  const rows = useMemo<TaskRow[]>(() => {
    const terms = search ? search.split(/\s+/) : [];
    const visible = (category: TaskFilter, fields: string[]) => category === selectedCategory &&
      terms.every(term => fields.join(" ").normalize("NFKC").toLowerCase().includes(term));
    const quotes = scopedTasks
      .filter(task => visible(taskFilter(task.state), [engineeringTaskReference(task), task.name, task.customer]))
      .map(task => ({ id: task.id, due: task.due, task }));
    const orders = scopedOrders
      .filter(order => visible(orderFilter(order), [order.reference, order.name, order.customer, order.searchText || "", order.relatedOrder || ""]))
      .map(order => ({ id: order.id, due: order.due, order }));
    return [...orders, ...quotes].sort((a, b) =>
      Number(!a.due) - Number(!b.due) || a.due.localeCompare(b.due));
  }, [scopedTasks, scopedOrders, selectedCategory, search]);
  const orderedRows = useMemo(() => sortDataTableRows(rows, listSort), [rows, listSort]);
  const task = tasks.find(item => item.id === selection?.id);
  const shown = useDrawerItem(task);
  const orderedIds = selection?.source === "linked" ? [] :
    selection?.source === "recent" ? recent.map(row => row.task.id) : orderedRows.filter(row=>"task" in row).map(row => row.id);
  const position = orderedIds.indexOf(shown?.id ?? "");
  const previousId = position > 0 ? orderedIds[position - 1] : undefined;
  const nextId = position >= 0 ? orderedIds[position + 1] : undefined;
  const showRecent = !historyOpen && recent.length > 0;
  const queueTitle = historyOpen ? "办理记录" : "我的待办";
  const noTasks = historyOpen ? "暂无办理记录" : "此分类暂无待办";
  const emptyMessage = loadError || (data ? (search || onlyMine ? "没有符合条件的任务" : noTasks) : "正在读取技术待办…");
  const selectStatus = useCallback((value: TaskFilter) => {
    setStatus(value);
    if (value !== "done") activeFilter.current = value;
    const address = new URL(location.href);
    if (value === "drawing") address.searchParams.delete("reviewStatus");
    else address.searchParams.set("reviewStatus", value);
    history.replaceState(history.state, "", address);
  }, []);
  useEffect(() => {
    if (!selection || !data) return;
    if (!task) setSelection(null);
    else if (selection.source === "queue" && taskFilter(task.state) !== selectedCategory) selectStatus(taskFilter(task.state));
  }, [data, selection, selectStatus, selectedCategory, task]);
  const focusedOrderLink = useRef("");
  useEffect(() => {
    if (!active || focusedOrderLink.current === location.href) return;
    const params = new URLSearchParams(location.search);
    const taskId = params.get("workTask");
    const orderId = params.get("workItem");
    const row = orderQueue.rows.find(item=>item.id===taskId && item.reference===orderId);
    if (!row) return;
    selectStatus(orderFilter(row));
    focusedOrderLink.current = location.href;
    const frame = requestAnimationFrame(() => {
      const target = layoutRef.current?.querySelector<HTMLButtonElement>(`[data-task-key="${CSS.escape(row.id)}"]`);
      target?.scrollIntoView({block:"nearest"});
      target?.focus({preventScroll:true});
    });
    return () => cancelAnimationFrame(frame);
  }, [active, orderQueue.rows, selectStatus]);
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
    if (source === "queue" && filter !== selectedCategory) selectStatus(filter);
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
      {!historyOpen && <div className="eng-workbench-metrics" role="group" aria-label="技术待办概况">
        {options.map(item=><button type="button" key={item.value}
          className="engineering-card eng-workbench-metric" aria-pressed={selectedCategory===item.value}
          onClick={()=>switchFilter(item.value)}>
          <span>{item.label}</span><strong>{counts[item.value]}</strong><small>项</small>
        </button>)}
      </div>}
      <section className="home-todo-panel arc-workbench-theme eng-queue-card" id="engineering-tasks" aria-labelledby="engineering-tasks-title">
        <header className="home-todo-heading">
          <h2 id="engineering-tasks-title" tabIndex={-1}>
            <span className="home-todo-heading-icon" aria-hidden="true"><ListTodo size={18} strokeWidth={1.8} /></span>{queueTitle}
          </h2>
          {!historyOpen && <div className="home-todo-category-bar">
            <SegmentedControl variant="workbench" className="engineering-task-filter" label="待办分类"
              options={options.map(option => ({ ...option,
                accessory: <span className="nodo-segment-count tabular">{counts[option.value]}</span>
              }))}
              value={selectedCategory} onValueChange={value => {
                const category = options.find(item => item.value === value);
                if (category) switchFilter(category.value);
              }} />
          </div>}
          {!historyOpen && <div className="home-todo-controls" role="group" aria-label="技术待办筛选">
            <div className="eng-queue-search">
              <SearchField label="搜索技术待办" clearLabel="清除搜索" placeholder="单号、型号、客户、图版"
                value={query} onValueChange={setQuery} disabled={busy} />
            </div>
            {filterByAssignee && <div className="eng-queue-assignee" data-filtered={mineOnly || undefined}>
              <Select id="engineering-task-assignee" className="home-todo-scope" label="待办范围" hideLabel options={assigneeOptions}
                value={mineOnly ? "mine" : "all"} onValueChange={value => setMineOnly(value === "mine")} disabled={busy} />
            </div>}
          </div>}
          <div className="eng-queue-actions">
            <EngineeringReminders tasks={data ? tasks : undefined} currentId={task?.id} busy={busy}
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
              disabled={busy} onClick={() => { void refreshing(); void orderController.current?.refresh(); }}>
              <RotateCcw size={15} aria-hidden="true" />
            </Button>
          </div>
        </header>
        <TaskTable rows={rows} currentId={task?.id} busy={busy} drawingDeadline={selectedCategory === "drawing" || selectedCategory === "assignment"}
          emptyMessage={emptyMessage}
          onSelect={id=>{
            const order = scopedOrders.find(item=>item.id===id);
            if (order) { closeTask(false); order.open(); }
            else selectTask(id);
          }} onSort={setListSort} />
        {(orderQueue.failure || loadError && rows.length > 0) &&
          <p className="eng-queue-message" role="alert">{[rows.length ? loadError : "",orderQueue.failure].filter(Boolean).join(" ")}</p>}
      </section>
      {!historyOpen && <section className="engineering-card eng-workbench-shortcuts" aria-labelledby="eng-shortcuts-title">
        <header className="engineering-card-heading"><h2 id="eng-shortcuts-title">快捷入口</h2></header>
        <nav aria-label="技术工作台快捷入口">
          <a href="?view=reports"><span aria-hidden="true"><ChartColumn /></span>数据报表</a>
          <a href="?view=models"><span aria-hidden="true"><DraftingCompass /></span>3D 模型配置</a>
        </nav>
      </section>}
      {!historyOpen && data && <EngineeringReviewStudio key={data.member} queue={{...data,tasks}} busy={busy}
        onOpen={() => { if (selection) closeTask(false); }}
        onReturn={(target, note, point) => apply(target, "return", { note, reason: "details", point })}
        onRefresh={() => void refreshing()} />}
      {!historyOpen && <EngineeringWorkweek tasks={data ? tasks : undefined} busy={busy} loadError={loadError}
        onOpen={openLinkedTask} />}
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
  view: "tasks" | "models" | "costing"; catalogHref: string; taskId: string | null; host: HTMLElement;
  taskScroll: number; navigate: (href: string, replace?: boolean) => boolean;
}) {
  const active = view === "tasks";
  const [visitedTasks, setVisitedTasks] = useState(active);
  const [specTab, setSpecTab] = useState("spec");
  const [drawing, setDrawing] = useState<Filing | null>(null);
  const drawingOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (active) setVisitedTasks(true); }, [active]);
  useLayoutEffect(() => { host.scrollTop = active ? taskScroll : 0; }, [active, host, taskId, taskScroll]);
  const openCosting = useCallback((id: string, status: TaskFilter) => {
    const current = new URL(location.href);
    const url = new URL(location.pathname, location.origin);
    const workspace = current.searchParams.get("workspace");
    if (workspace) url.searchParams.set("workspace", workspace);
    url.searchParams.set("view", "dashboard");
    url.searchParams.set("reviewStatus", status);
    url.searchParams.set("technicalCosting", id);
    navigate(url.href);
  }, [navigate]);
  const back = new URL(location.href);
  back.searchParams.delete("technicalCosting");
  back.searchParams.set("view", "dashboard");
  if (back.searchParams.get("reviewStatus") !== "done") back.searchParams.set("reviewStatus", "collaboration");
  back.hash = "engineering-tasks";
  return <>
    {(active || visitedTasks) && <div hidden={!active}>
      <EngineeringTasks active={active} openCabinet={task => { navigate(cabinetHref(task)); }} openCosting={openCosting} />
    </div>}
    {view === "costing" && taskId && <EngineeringQuoteCosting key={taskId} taskId={taskId} back={back.href} />}
    {view === "models" && (taskId ? <CabinetWorkspace key={taskId} taskId={taskId} navigate={navigate}
      specTab={specTab} onSpecTab={setSpecTab} onDrawing={(task, opener) => {
      drawingOpener.current = opener;
      setDrawing({ task, file: task.originalFileId });
    }} /> : <CabinetEntry catalogHref={catalogHref} navigate={navigate} />)}
    {view === "models" && drawing && drawing.task.id === taskId && <EngineeringDrawing opened={drawing}
      onClose={() => setDrawing(null)} onRestoreFocus={event => {
        event.preventDefault();
        drawingOpener.current?.focus({ preventScroll: true });
      }} />}
  </>;
}

export function mountEngineeringWorkspace(host: HTMLElement, catalogHref: string, navigate: (href: string, replace?: boolean) => boolean) {
  const root = createRoot(host);
  let previousView: "tasks" | "models" | "costing" | null = null;
  let taskScroll = 0;
  return (view: "tasks" | "models" | "costing" | null, taskId: string | null = null) => {
    if (previousView === "tasks" && view && view !== "tasks") taskScroll = host.scrollTop;
    previousView = view;
    root.render(view && <EngineeringWorkspace view={view} catalogHref={catalogHref} host={host}
      taskId={taskId} taskScroll={taskScroll} navigate={navigate} />);
  };
}
