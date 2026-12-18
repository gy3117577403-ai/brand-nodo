import { ArrowRight, Check, ChevronDown, ListTodo, StickyNote, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { workspaceMotion } from "./workspace-motion";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { SalesHomeMetrics } from "./home-kpis";
import { Button } from "./arc/button/button";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { actionColumnWidth, noteWidths, ownerColumnWidth, todoColumnLayout,
  orderedTasks, taskSortOptions, taskDeadline, type TaskSort } from "./sales-home-presentation";
import "./home-workbench.css";
import "./sales-home-polish.css";

type WorkbenchTask = {
  id: string;
  docCode?: string;
  lineName?: string;
  version?: string;
  title: string;
  context: string;
  customer?: string;
  category: "询价" | "报价" | "审批" | "技术" | "补件" | "客诉" | "订单" | "合同";
  activity?: string;
  approvalStep?: "submit" | "review";
  isExample?: boolean;
  previewOnly?: boolean;
  flow?: { steps: string[]; current: number; completed: number; showAll?: boolean } | null;
  responsibility?: string;
  verificationAction?: boolean;
  label: string;
  tone?: string;
  alert?: { bucket: "near" | "overdue" | null; label: string; priority: number };
  deadlineAt?: number;
  assignee: string;
  owner?: string;
  updated?: string;
  updatedAt?: number;
  date: string;
  next: string;
  stageHref: string;
  salesRecord?: boolean;
};

const completionTiming = { check: 160, hold: 600, collapse: 200 };

const filters = [
  { value: "all", label: "全部" },
  { value: "mine", label: "待我处理" },
  { value: "waiting", label: "等待协作" }
] as const;

type TodoScope = typeof filters[number]["value"];
type TodoSummary = { known: boolean; groups: Record<TodoScope, WorkbenchTask[]> };
const categories: { value: string; label: string; help?: string }[] = [
  { value: "all", label: "全部事项" },
  { value: "alert", label: "预警", help: "各类待办中的临期、逾期和异常" },
  { value: "approval", label: "待审批", help: "待提交审核及待主管审核的单据" },
  { value: "revision", label: "待修改" },
  { value: "followup", label: "待反馈", help: "等待客户反馈的报价和已有的跟进计划" },
  { value: "drawing", label: "待出图", help: "技术交接后待接收或正在处理的出图事项" },
  { value: "production", label: "待生产", help: "技术处理完成，等待排产或生产接收" },
  { value: "quality", label: "待质检" },
  { value: "shipment", label: "待发货" },
  { value: "invoice", label: "待开票" },
  { value: "complaint", label: "客诉处理" }
];
const technicalCategories: typeof categories = [
  categories[0],
  { value: "technical-task", label: "技术任务" },
  { value: "technical-order", label: "技术订单" }
];
const approvalFilters = [
  { value: "all", label: "全部审核事项" },
  { value: "submit", label: "待提交审核" },
  { value: "review", label: "待主管审核" },
] as const;
type ApprovalFilter = typeof approvalFilters[number]["value"];
const shipmentViews = [
  { value: "list", label: "待发货列表" },
  { value: "schedule", label: "发货排期" }
] as const;
type ShipmentView = typeof shipmentViews[number]["value"];
type ShipmentSchedule = (host: HTMLElement, orderIds: string[]) => void;

function matchesTodoCategory(task: WorkbenchTask, category: string, supervisor: boolean) {
  if (category === "all") return true;
  if (category === "alert") return Boolean(task.alert);
  if (category === "followup" && !supervisor && task.activity === "approval") {
    return task.approvalStep === "review";
  }
  return task.activity === category;
}

function matchesApprovalFilter(task: WorkbenchTask, value: ApprovalFilter) {
  return value === "all" || (task.approvalStep ?? "review") === value;
}

function isFinished(task: WorkbenchTask) {
  return !!task.flow && task.flow.completed === task.flow.steps.length;
}

function completionKey(task: WorkbenchTask) {
  return task.id + ":" + (task.version ?? "");
}

function openTaskFromRow(event: MouseEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof Element) || event.defaultPrevented || event.button > 1 || event.altKey ||
      target.closest("a, button, input, select, textarea, summary, [role=separator], [contenteditable=true]") ||
      window.getSelection()?.isCollapsed === false) return;
  const action = target.closest("tbody tr")?.querySelector<HTMLElement>("[data-task-id]");
  if (!action) return;
  if (event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey) {
    if (action instanceof HTMLAnchorElement) {
      event.preventDefault();
      window.open(action.href, "_blank", "noopener");
    }
  } else {
    action.click();
  }
}

function focusAdjacentTask(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const row = event.currentTarget.closest("tr");
  const adjacent = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
  const action = adjacent?.querySelector<HTMLElement>("[data-task-id]");
  if (!action) return;
  event.preventDefault();
  action.focus();
}

const progressLabels = { done: "已完成", current: "当前环节", next: "待流转" } as const;

function TaskProgressDialog({ task, flow, onClose }: {
  task: WorkbenchTask;
  flow: NonNullable<WorkbenchTask["flow"]>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  return <dialog ref={dialog} className="home-todo-progress-dialog" aria-labelledby="home-todo-progress-title"
    aria-describedby="home-todo-progress-context" onClose={onClose}>
    <header className="form-heading home-todo-progress-heading">
      <div>
        <h2 id="home-todo-progress-title">{task.category === "询价" ? "询价进度" : "报价进度"}</h2>
        <p id="home-todo-progress-context"><span className="tabular">{task.docCode ?? task.id}{task.version && " / " + task.version}</span> · {task.context}</p>
      </div>
      <button className="button ghost icon-button" type="button" autoFocus aria-label="关闭进度"
        onClick={() => dialog.current?.close()}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <div className="home-todo-progress-scroll">
      <ol className="home-todo-timeline" aria-label="流转环节">
        {flow.steps.map((name, index) => {
          const state = index < flow.completed ? "done" : index === flow.current ? "current" : "next";
          const heading = <span className="home-todo-timeline-heading">
            <strong>{name}</strong>
            <span>{progressLabels[state]}</span>
            {state === "current" && task.updated && <time className="tabular" dateTime={task.updated}>{task.date}</time>}
          </span>;
          return <li key={name} data-state={state} data-tone={state === "current" ? task.tone : undefined}
            aria-current={state === "current" ? "step" : undefined}>
            <span className="home-todo-timeline-marker" aria-hidden="true">
              {state === "done" && <Check size={15} strokeWidth={2} />}
            </span>
            {state === "current" ? <details className="home-todo-timeline-entry" open>
              <summary>{heading}<ChevronDown size={15} aria-hidden="true" /></summary>
              {task.owner && <span className="home-todo-timeline-owner">处理人 {task.owner}</span>}
              {task.next && <p>{task.next}</p>}
            </details> : <div className="home-todo-timeline-entry">{heading}</div>}
          </li>;
        })}
      </ol>
    </div>
    {task.salesRecord && !task.previewOnly && task.stageHref && <footer className="home-todo-progress-actions">
      <a className="home-todo-open" data-task-id={task.id} href={task.stageHref}
        onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) dialog.current?.close();
        }}>
        {task.category === "询价" ? "查看原询价" : "查看原报价"}<ArrowRight size={15} aria-hidden="true" />
      </a>
    </footer>}
  </dialog>;
}

function TaskFlow({ task }: { task: WorkbenchTask }) {
  const reduced = useReducedMotion();
  const { flow } = task;
  const alert = task.alert && <span className="home-todo-alert" data-urgent={task.alert.priority === 0 || undefined}>{task.alert.label}</span>;
  if (!flow) return <div className="home-todo-flow">
    <div className="home-todo-stage-line">
      <strong className="home-todo-current" data-tone={task.tone}><span className="home-todo-mark" aria-hidden="true" />{task.label}</strong>
      {alert}
    </div>
    <span className="home-todo-caption">{task.context}</span>
  </div>;

  const start = flow.showAll ? 0 : Math.max(0, flow.current - 1);
  const end = flow.showAll ? flow.steps.length : flow.current + 2;
  return <div className="home-todo-flow">
    <div className="home-todo-stage-line">
    <ol className="home-todo-stages" aria-label={flow.showAll ? "流程节点" : "相邻流程节点"}>
      {flow.steps.slice(start, end).map((name, offset) => {
        const index = start + offset;
        const current = index === flow.current;
        const done = index < flow.completed;
        const state = current ? (done ? "finished" : "current") : (done ? "done" : "next");
        const label = current ? (flow.showAll || task.lineName || task.approvalStep ? task.label : (done ? "已" : "待") + name) : name;
        return <motion.li key={name} layout={reduced ? false : "position"} transition={{ duration: .18 }}
          data-state={state} data-tone={current && !done ? task.tone : undefined}
          aria-label={label + (done ? "，已完成" : current ? "，当前" : "，待办理")}
          aria-current={current && !done ? "step" : undefined}>
          <span className="home-todo-mark" aria-hidden="true">{done && <Check size={12} strokeWidth={2.25} />}</span>
          <span>{label}</span>
        </motion.li>;
      })}
    </ol>
    {alert}
    </div>
    {flow.showAll ? <span className="home-todo-caption">{task.context}
      {task.responsibility && <> · 验证责任 {task.responsibility} / {task.owner}</>}
    </span> : <span className="home-todo-caption tabular">{task.lineName ? <>{task.lineName} · </> : null}第 {flow.current + 1}/{flow.steps.length} 步
      <span className="home-todo-middot" aria-hidden="true">·</span>完成 <b>{Math.round(flow.completed / flow.steps.length * 100)}%</b>
    </span>}
  </div>;
}

function HomeWorkbench({ tasks, examples, summary, cardHost, currentOwner, visible, activeTaskId, scope, category, supervisor, technical, technicalStatus,
  complaintsAvailable, setScope, setCategory, onLayout, shipmentSchedule }: {
  tasks: WorkbenchTask[];
  examples: WorkbenchTask[];
  summary?: TodoSummary;
  cardHost?: HTMLElement;
  currentOwner: string;
  visible: boolean;
  activeTaskId: string | null;
  scope: TodoScope;
  category: string;
  supervisor: boolean;
  technical: boolean;
  technicalStatus: string;
  complaintsAvailable: boolean;
  setScope: (value: TodoScope) => void;
  setCategory: (value: string) => void;
  onLayout: () => void;
  shipmentSchedule?: ShipmentSchedule;
}) {
  const [notesOpen, setNotesOpen] = useState(false);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [approvalFilter, setApprovalFilter] = useState<ApprovalFilter>("all");
  const [shipmentView, setShipmentView] = useState<ShipmentView>("list");
  const shipmentCalendar = useRef<HTMLDivElement>(null);
  const [progressId, setProgressId] = useState<string | null>(null);
  const progressTask = tasks.find(task => task.id === progressId);
  const [noteWidth, setNoteWidth] = useState(noteWidths.initial);
  const [order, setOrder] = useState<TaskSort | "priority">(technical ? "recent" : "priority");
  // A new preset resets Arc's initial sort. Header clicks stay native and keep keyboard focus.
  const [presetKey, setPresetKey] = useState(0);
  const [numberSort, setNumberSort] = useState<"asc" | "desc" | null>(null);
  const [tableWidth, setTableWidth] = useState(0);
  const tableFrame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; width: number } | null>(null);
  const seenPending = useRef(new Set<string>());
  const [acknowledged, setAcknowledged] = useState(() => new Set<string>());
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    if (visible) onLayout();
  });

  useLayoutEffect(() => {
    if (progressId && !progressTask?.flow) setProgressId(null);
  }, [progressId, progressTask]);

  const hasAssignees = [...tasks, ...examples].some(task => !isFinished(task) && task.assignee);
  const { dateColumnWidth, titleWidth, flowWidth, showOwnerColumn, maximumNoteWidth, showNoteColumn, visibleNoteWidth } =
    todoColumnLayout({ tableWidth, technical, hasCollaborator: hasAssignees, notesOpen, noteWidth });

  useLayoutEffect(() => {
    for (const task of tasks) {
      if (!isFinished(task)) seenPending.current.add(completionKey(task));
    }
  }, [tasks]);

  const pending = tasks.filter(task => {
    if (!isFinished(task)) return true;
    // Animate only the transition from a pending version observed by this workbench.
    const key = completionKey(task);
    return seenPending.current.has(key) && !acknowledged.has(key);
  });
  const listedTasks = [...pending, ...examples];
  const groups = summary?.groups ?? {
    all: listedTasks,
    mine: listedTasks.filter(task => task.assignee === currentOwner),
    waiting: listedTasks.filter(task => task.assignee !== currentOwner)
  };

  const availableCategories = technical ? technicalCategories
    : categories.filter(option => supervisor || option.value !== "approval");
  const activeCategory = availableCategories.some(option => option.value === category) ? category : "all";
  const showShipmentViews = activeCategory === "shipment" && Boolean(shipmentSchedule);
  const scheduleOpen = showShipmentViews && shipmentView === "schedule";
  const activeScope = technical && !supervisor ? "all" : scope;
  const tasksForCategory = (value: string) => groups[activeScope].filter(task => matchesTodoCategory(task, value, supervisor));
  const categoryTasks = tasksForCategory(activeCategory);
  const showApprovalFilter = activeCategory === "approval" && !supervisor;
  const selected = showApprovalFilter
    ? categoryTasks.filter(task => matchesApprovalFilter(task, approvalFilter)) : categoryTasks;
  useLayoutEffect(() => {
    if (scheduleOpen && shipmentCalendar.current) {
      shipmentSchedule?.(shipmentCalendar.current, categoryTasks.map(task => task.docCode ?? task.id));
    }
  });
  // Keep the existing short completion animation without adding finished rows to any counter.
  const finishing = summary ? pending.filter(task => isFinished(task) &&
    (activeScope === "all" || (task.assignee === currentOwner) === (activeScope === "mine")) &&
    matchesTodoCategory(task, activeCategory, supervisor) &&
    (!showApprovalFilter || matchesApprovalFilter(task, approvalFilter))) : [];
  const sorted = orderedTasks([...selected, ...finishing], order === "priority" ? "recent" : order, currentOwner);
  if (order === "priority") sorted.sort((a, b) => (a.alert?.priority ?? 3) - (b.alert?.priority ?? 3)
    || (a.alert && b.alert ? (a.deadlineAt ?? Infinity) - (b.deadlineAt ?? Infinity) : 0));
  const visibleTasks = technical ? selected : sorted.map(task =>
    task.updatedAt && task.docCode ? task : { ...task, docCode: task.docCode ?? task.id, updatedAt: task.updatedAt || undefined });
  const hasRows = technical || visibleTasks.length > 0;
  useLayoutEffect(() => {
    const frame = tableFrame.current;
    if (!frame) return;
    const scroller = frame.querySelector("table")?.parentElement;
    const measure = () => {
      // Reserve only the actual scrollbar. Round down at fractional Windows scaling.
      const gutter = scroller ? scroller.offsetWidth - scroller.clientWidth : 0;
      setTableWidth(Math.floor(frame.getBoundingClientRect().width) - gutter);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [hasRows, presetKey, scheduleOpen]);
  const firstFilter = useRef(true);
  useLayoutEffect(() => {
    const table = tableFrame.current?.querySelector("table");
    if (table?.parentElement && !technical) table.parentElement.scrollTop = 0;
    if (!firstFilter.current) workspaceMotion.change(table?.tBodies[0] ?? tableFrame.current, 100);
    firstFilter.current = false;
  }, [scope, activeCategory, approvalFilter, order, numberSort, technical]);
  const emptyMessage = activeCategory === "technical-task" ? "暂无待处理技术任务" :
    technicalStatus || (activeCategory === "complaint" ? (complaintsAvailable ? "暂无待处理客诉" : "客诉数据待接入") : "暂无待办");
  const visibleExampleCount = selected.filter(task => examples.includes(task)).length;
  const showScope = technical ? supervisor : scope !== "all" || hasAssignees;
  const finished = pending.find(task => task.id !== activeTaskId && isFinished(task));
  const finishedKey = finished && completionKey(finished);
  const [announcement, setAnnouncement] = useState("");
  useLayoutEffect(() => {
    const frame = tableFrame.current;
    if (!visible || !finished || !finishedKey || !frame) return;
    const row = frame.querySelector('[data-task-id="' + CSS.escape(finished.id) + '"]')?.closest("tr");
    const dismiss = () => setAcknowledged(previous => new Set([...previous, finishedKey]));
    if (!row) { dismiss(); return; }
    setAnnouncement(finished.id + " 已发出");
    let active = true;
    const animations: Animation[] = [];
    const timer = window.setTimeout(async () => {
      if (!reduced) {
        for (const cell of row.querySelectorAll<HTMLElement>(".home-todo-cell")) {
          animations.push(cell.animate([{ height: cell.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0 }],
            { duration: completionTiming.collapse, easing: "cubic-bezier(.32,0,.2,1)", fill: "both" }));
        }
        await Promise.allSettled(animations.map(animation => animation.finished));
      }
      if (!active) return;
      if (row.contains(document.activeElement)) {
        const neighbor = row.nextElementSibling ?? row.previousElementSibling;
        (neighbor?.querySelector<HTMLElement>("[data-task-id]")
          ?? frame.closest("section")?.querySelector<HTMLElement>("#home-todo-title"))?.focus({ preventScroll: true });
      }
      dismiss();
    }, completionTiming.hold + (reduced ? 0 : completionTiming.check));
    return () => {
      active = false;
      window.clearTimeout(timer);
      animations.forEach(animation => animation.cancel());
    };
  }, [visible, finishedKey, finished, scope, category, reduced]);

  function showTaskNote(id: string) {
    if (notesOpen && activeNote === id) {
      setActiveNote(null);
      setNotesOpen(false);
      return;
    }
    setActiveNote(id);
    setNotesOpen(true);
  }

  function closeProgress() {
    setProgressId(null);
    const frame = tableFrame.current;
    if (!progressId || !frame || frame.closest("[hidden]")) return;
    const trigger = frame.querySelector<HTMLElement>('[data-task-id="' + CSS.escape(progressId) + '"]');
    (trigger ?? frame.closest("section")?.querySelector<HTMLElement>('[aria-pressed="true"]'))?.focus({ preventScroll: true });
  }

  function resizeNote(width: number) {
    setNoteWidth(Math.max(noteWidths.minimum, Math.min(maximumNoteWidth, Math.round(width))));
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    drag.current = { id: event.pointerId, startX: event.clientX, width: visibleNoteWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveResize(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.id === event.pointerId) resizeNote(start.width + event.clientX - start.startX);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 32 : 12;
    const widths: Record<string, number> = {
      ArrowLeft: visibleNoteWidth - step,
      ArrowRight: visibleNoteWidth + step,
      Home: noteWidths.minimum,
      End: maximumNoteWidth
    };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resizeNote(widths[event.key]!);
  }

  function note(task: WorkbenchTask, inline = false) {
    return (
      <div id={"home-todo-note-" + task.id} className={inline ? "home-todo-note home-todo-note-inline" : "home-todo-note"}>
        {task.next || "—"}
      </div>
    );
  }

  const columns: DataColumn<WorkbenchTask>[] = [
    {
      key: technical ? "id" : "docCode", label: "单号 / 客户", width: titleWidth,
      render: (_, task) => (
        <div className="home-todo-item">
          <div className="home-todo-item-heading">
            <div className="home-todo-identity">
              <span className="home-todo-order-line">
                <span className="home-todo-number">{task.docCode ?? task.id}</span>
                {task.version && <span className="home-todo-version tabular">{task.version}</span>}
                <span className="home-todo-type" data-type={task.category}>
                  {technical ? (task.activity === "technical-task" ? "任务" : "订单") : task.category}
                </span>
              </span>
              <span className="home-todo-context">{task.isExample && "本地演示 · "}
                {task.customer || (technical && task.activity === "technical-task" ? task.title : "客户待补录")}
              </span>
            </div>
            <Button
              className="home-todo-note-trigger"
              variant="ghost"
              size="sm"
              type="button"
              aria-label={(notesOpen && activeNote === task.id ? "收起" : "查看") + task.title + "的备注"}
              title={notesOpen && activeNote === task.id ? "收起备注" : "查看备注"}
              aria-expanded={notesOpen}
              aria-controls={notesOpen ? "home-todo-note-" + task.id : undefined}
              data-active={activeNote === task.id || undefined}
              onClick={() => showTaskNote(task.id)}
            >
              <StickyNote size={14} aria-hidden="true" />
            </Button>
          </div>
          {notesOpen && !showNoteColumn && note(task, true)}
        </div>
      )
    },
    {
      key: "label", label: "当前环节", width: technical ? flowWidth : flowWidth + actionColumnWidth, sortable: false,
      render: (_, task) => technical ? <TaskFlow task={task} /> :
        <>
          {activeCategory === "alert" && <span className="home-todo-row-category">{availableCategories.find(({ value }) =>
            value !== "all" && value !== "alert" && matchesTodoCategory(task, value, supervisor))?.label ?? task.category}</span>}
          {activeCategory === "followup" && !supervisor && <span className="home-todo-row-category">
            {task.activity === "approval" ? "主管审核反馈" : "客户反馈"}
          </span>}
          <TaskFlow task={task} />
          {task.deadlineAt && <time className="home-todo-deadline" dateTime={new Date(task.deadlineAt).toISOString()}>
            {task.category === "报价" ? taskDeadline(task.deadlineAt) : taskDeadline(task.deadlineAt).split(" ")[0]}
          </time>}
          {!showOwnerColumn && task.assignee !== currentOwner && (
            <span className="home-todo-owner home-todo-owner-inline">{task.owner ? "处理人 " + task.owner : "等待协作"}</span>
          )}
        </>
    },
    {
      key: "updatedAt", label: technical ? "记录时间" : "最近更新", width: dateColumnWidth,
      render: (_, task) => {
        const finished = isFinished(task);
        const actionable = task.assignee === currentOwner && !finished && !task.previewOnly;
        const complaint = task.activity === "complaint";
        const opensQuote = task.salesRecord && (task.activity === "revision" || task.isExample);
        const verify = task.verificationAction && actionable;
        const submit = actionable && task.approvalStep === "submit";
        const action = verify ? "去验证" : technical ? (task.activity === "technical-task" ? "查看任务" : "查看订单")
          : submit ? "去提交"
          : actionable && task.activity === "convert" ? "去转单"
          : actionable && task.approvalStep === "review" ? "去审批"
          : complaint ? "查看客诉" : finished ? "查看回执" : actionable ? "去办理" : opensQuote ? "查看报价" : "看进度";
        const preview = !finished && !actionable && !opensQuote && task.approvalStep !== "review" && task.salesRecord && task.flow;
        const itemLabel = task.lineName ?? task.version;
        // Order tasks include the year. Keep the full Beijing timestamp in the tooltip.
        const updatedLabel = task.category === "订单" ? task.date.replace(/^\d{4}\/(\d{2})\/(\d{2})/, "$1-$2") : task.date;
        const actionLabel = (task.docCode ?? task.id) + "，" + (itemLabel ? itemLabel + "，" : "") + action + "，" + task.label;
        const rowState = finished ? "finished" : task.alert?.bucket === "overdue" ? "overdue" : undefined;
        return <div className="home-todo-row-end" data-row-state={rowState}>
          {verify ? <button type="button" className="home-todo-open" data-task-id={task.id} data-actionable="true"
            data-complaint-verify={task.docCode} aria-label={actionLabel} aria-haspopup="dialog" onKeyDown={focusAdjacentTask}>
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </button> : preview ? <button type="button" className="home-todo-open" data-task-id={task.id}
            aria-label={actionLabel} aria-haspopup="dialog" onKeyDown={focusAdjacentTask}
            onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              setProgressId(task.id);
            }}>
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </button> : <a
            className="home-todo-open" href={task.stageHref} data-task-id={task.id}
            data-actionable={actionable || undefined}
            data-todo-workflow={submit || task.activity === "convert" || undefined}
            aria-controls={technical || task.salesRecord || complaint || task.category === "订单" || task.category === "合同" ? undefined : "home-task-panel"} aria-current={task.id === activeTaskId ? "true" : undefined}
            aria-label={actionLabel}
            title={task.label + " · " + task.context}
            onKeyDown={focusAdjacentTask}
          >
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </a>}
          <time className="home-todo-date tabular" dateTime={task.updated} title={task.date}>{updatedLabel}</time>
        </div>;
      }
    }
  ];
  if (showOwnerColumn) {
    columns.splice(2, 0, {
      key: "owner", label: "处理人", width: ownerColumnWidth, sortable: false,
      render: (_, task) => <span className="home-todo-owner">{task.owner || (task.assignee === currentOwner ? "本人" : "—")}</span>
    });
  }
  if (showNoteColumn) {
    columns.splice(1, 0, { key: "next", label: "备注", width: visibleNoteWidth, sortable: false, render: (_, task) => note(task) });
  }
  const cells = columns.map(column => ({
    ...column,
    render: (value: unknown, task: WorkbenchTask) => <div className="home-todo-cell">{column.render!(value, task)}</div>
  }));

  // Use one set of categories, counts and selection state for the cards and tabs.
  const options = availableCategories.map(({ help, ...option }) => {
    const count = tasksForCategory(option.value).filter(task => !isFinished(task)).length;
    const unavailable = option.value === "complaint" && !complaintsAvailable
      ? "客诉数据待接入" : option.value === "technical-order" ? technicalStatus : "";
    const description = option.value === "followup" && !supervisor ? "客户反馈及等待主管审核结果的单据" : help;
    return { ...option, title: unavailable || description,
      count: (unavailable || summary?.known === false) && !count ? "—" : String(count) };
  });
  function selectCategory(value: string) {
    setCategory(value);
    setActiveNote(null);
    if (value !== activeCategory) setApprovalFilter("all");
    if (value === "alert" && activeCategory !== "alert") {
      setOrder("priority");
      setNumberSort(null);
      setPresetKey(key => key + 1);
    }
  }

  return (
    <section className="home-todo-panel arc-workbench-theme" aria-labelledby="home-todo-title">
      {cardHost && createPortal(<SalesHomeMetrics options={options.filter(option => !["all", "alert", "complaint"].includes(option.value))}
        selected={activeCategory} onSelect={selectCategory} />, cardHost)}
      <header className="home-todo-heading">
        <h2 id="home-todo-title" tabIndex={-1}><span className="home-todo-heading-icon" aria-hidden="true"><ListTodo size={18} strokeWidth={1.8} /></span>我的待办</h2>
        <div className="home-todo-category-bar">
          <SegmentedControl variant="workbench" label="待办分类"
            options={options.map(({ count, ...option }) => ({
              ...option, accessory: <span className="nodo-segment-count tabular">{count}</span>
            }))}
            value={activeCategory} onValueChange={selectCategory}
          />
        </div>
        <div className="home-todo-controls">
          {visibleExampleCount > 0 && <span className="queue-count">状态示例 {visibleExampleCount} 条</span>}
          {showScope && <Select className="home-todo-scope" label="待办范围" hideLabel value={scope}
            onValueChange={value => {
              setScope(value as TodoScope);
              setActiveNote(null);
            }}
            options={filters.map(filter => ({
              value: filter.value,
              label: filter.value === "all" ? "全部处理人"
                : (technical && filter.value === "waiting" ? "其他负责人" : filter.label) +
                  " · " + groups[filter.value].filter(task => !isFinished(task)).length
            }))} />}
          {!technical && !scheduleOpen && (listedTasks.length > 0 || order !== "recent" || numberSort) &&
            <Select className="home-todo-scope home-todo-sort" label="待办排序" hideLabel
              value={numberSort ? "number" : order}
              onValueChange={value => {
                if (value === "number") return;
                setNumberSort(null);
                setOrder(value as TaskSort | "priority");
                setPresetKey(key => key + 1);
              }}
              options={[{ value: "priority", label: "紧急优先" }, ...taskSortOptions, ...(numberSort ? [{ value: "number", label: numberSort === "asc" ? "单号升序" : "单号降序" }] : [])]} />}
        </div>
      </header>
      {showApprovalFilter &&
        <div className="home-todo-review-filter">
          <SegmentedControl variant="workbench" label="审核状态" value={approvalFilter}
            options={approvalFilters.map(option => ({ ...option, accessory: <span className="nodo-segment-count tabular">
              {categoryTasks.filter(task => !isFinished(task) && matchesApprovalFilter(task, option.value)).length}
            </span> }))}
            onValueChange={value => { setApprovalFilter(value as ApprovalFilter); setActiveNote(null); }} />
        </div>}
      {showShipmentViews && <div className="home-todo-review-filter">
        <SegmentedControl variant="workbench" label="待发货视图" value={shipmentView}
          options={shipmentViews.map(option => ({ ...option }))}
          onValueChange={value => setShipmentView(value as ShipmentView)} />
      </div>}
      {shipmentSchedule && <div id="home-shipment-schedule" className="home-todo-shipment-schedule"
        ref={shipmentCalendar} hidden={!scheduleOpen} />}
      {!technical && !scheduleOpen && order === "due" && !numberSort &&
        <p className="home-todo-sorting-note" role="status">按办理期限从早到晚排列，未设时间的事项排在最后。</p>}
      {!scheduleOpen && <div className="home-todo-table" id="home-todo-table" ref={tableFrame} onClick={openTaskFromRow} onAuxClick={openTaskFromRow}>
        {!technical && visibleTasks.length === 0 && (
          <p className="sales-home-status home-todo-empty" role="status">
            {emptyMessage !== "暂无待办" ? emptyMessage : activeCategory !== "all" ? "此分类暂无待办" : "当前范围暂无待办"}
          </p>
        )}
        {hasRows && <SortableDataTable<WorkbenchTask> key={presetKey}
          rows={visibleTasks}
          rowKey="id"
          columns={cells}
          caption="待办事项"
          emptyMessage={emptyMessage}
          defaultSort={numberSort ? { key: "docCode", direction: numberSort } :
            order === "priority" || order === "mine" || order === "due" ? undefined : { key: "updatedAt", direction: order === "recent" ? "desc" : "asc" }}
          onSortChange={technical ? undefined : sort => {
            setNumberSort(sort.key === "docCode" ? sort.direction : null);
            if (sort.key === "updatedAt") setOrder(sort.direction === "asc" ? "oldest" : "recent");
          }}
        />}
        {showNoteColumn && maximumNoteWidth > noteWidths.minimum && visibleTasks.length > 0 && (
          <div
            className="home-todo-note-resizer"
            role="separator"
            tabIndex={0}
            aria-label="备注列宽度"
            aria-orientation="vertical"
            aria-valuemin={noteWidths.minimum}
            aria-valuemax={maximumNoteWidth}
            aria-valuenow={visibleNoteWidth}
            aria-valuetext={visibleNoteWidth + " 像素"}
            aria-controls="home-todo-table"
            title="拖动调宽，也可用左右方向键"
            style={{ insetInlineStart: titleWidth + visibleNoteWidth }}
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onLostPointerCapture={event => {
              if (drag.current?.id === event.pointerId) drag.current = null;
            }}
            onKeyDown={resizeWithKeyboard}
          />
        )}
      </div>}
      {progressTask?.flow && <TaskProgressDialog task={progressTask} flow={progressTask.flow} onClose={closeProgress} />}
      <p className="sr-only" role="status">{announcement}</p>
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string,
  setScope: (value: TodoScope) => void, setCategory: (value: string) => void, onLayout: () => void,
  supervisor = true, technical = false, cardHost?: HTMLElement, shipmentSchedule?: ShipmentSchedule) {
  const root = createRoot(host);
  const render = (items: WorkbenchTask[], visible: boolean, activeTaskId: string | null = null, scope: TodoScope = "all",
    category = "all", complaintsAvailable = false, technicalStatus = "", examples: WorkbenchTask[] = [],
    summary?: TodoSummary) =>
    root.render(<HomeWorkbench tasks={items} examples={examples} summary={summary} cardHost={cardHost} currentOwner={currentOwner}
      visible={visible} activeTaskId={activeTaskId} scope={scope} category={category}
      supervisor={supervisor} technical={technical} technicalStatus={technicalStatus}
      complaintsAvailable={complaintsAvailable}
      setScope={setScope} setCategory={setCategory} onLayout={onLayout} shipmentSchedule={shipmentSchedule} />);
  render(tasks, false);
  return render;
}
