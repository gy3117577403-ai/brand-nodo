import { contractCode } from "./contract-code";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ArrowRight, Check, ChevronDown, Columns3, ListTodo, PanelRightOpen, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { workspaceMotion } from "./workspace-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { SalesHomeMetrics } from "./home-kpis";
import { HomeWarningRules } from "./home-warning-rules";
import { BatchSize, groupProjects, projectCount, projectKey } from "./quote-projects";
import type { QuoteFamily, RelatedQuote } from "./selection-api";
import { HomeQuoteBatch } from "./home-quote-batch";
import { sentQuoteFilterStatuses } from "./quote-flow-api";
import { Button } from "./arc/button/button";
import { Select } from "./arc/select/select";
import { TableColumnFilter } from "./table-column-filter";
import { orderedTableColumnKeys } from "./table-column-settings";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { BusinessSummary, SearchHit, CopyValue, DeskConditions, DeskFeedback, DeskFilters, DeskSearch, DeskUpdated, SalesPreview, SelectionProgress, WaitLabel,
  deskAction, deskRank, matchesDesk, noLimits, officeDay, stageForDesk, stageTone, useDeskPreferences, type DeskLine, type SalesDesk } from "./sales-desk";
import { defaultTodoColumns, businessColumns, clampTodoWidth, loadTodoColumns, relatedSystemColumns, shipmentColumns, systemColumns, TodoColumnSettings, todoWidthLimits,
  type RelatedTodoFields, type TodoColumns } from "./home-todo-columns";
import { actionColumnWidth, noteWidths, ownerColumnWidth, todoColumnLayout,
  parseTodoInstant, taskDeadline, todoWaitingTime } from "./sales-home-presentation";
import "./home-workbench.css";
import "./sales-home-polish.css";

import { candidate, lastProduct } from "./sales-continuation";
import "./sales-desk.css";

export type WorkbenchTask = {
  id: string;
  deskRank?: number;
  deskSubject?: string;
  deskKeywords?: string[];
  quoteFamily?: QuoteFamily;
  relatedQuotes?: RelatedQuote[];
  businessOwner?: string;
  businessOwnerName?: string;
  deskReminder?: boolean;
  relatedDocuments?: { label: string; href: string }[];
  deskLines?: DeskLine[];
  deskSelection?: boolean;
  deskCustomerHref?: string;
  deskRefresh?: boolean;
  emptyQuote?: boolean;
  drawingName?: string;
  deskCreated?: string;
  requestId?: string | null;
  docCode?: string;
  lineName?: string;
  productNames?: string[];
  project?: string;
  amount?: number;
  relatedFields?: RelatedTodoFields;
  version?: string;
  title: string;
  context: string;
  customer?: string;
  category: "询价" | "报价" | "审批" | "技术" | "补件" | "客诉" | "订单" | "合同";
  activity?: string;
  approvalStep?: "submit" | "review";
  quoteEngineeringChange?: boolean;
  isExample?: boolean;
  previewOnly?: boolean;
  flow?: { steps: string[]; current: number; completed: number; showAll?: boolean } | null;
  responsibility?: string;
  verificationAction?: boolean;
  complaintRelated?: boolean;
  label: string;
  tone?: string;
  alert?: { bucket: "near" | "overdue" | null; label: string; priority: number };
  deadlineAt?: number;
  createdAt?: string;
  assignee: string;
  owner?: string;
  updated?: string;
  updatedAt?: number;
  waitingSince?: string | number;
  handledAt?: string | number;
  date: string;
  next: string;
  technicalCostingLabel?: string;
  technicalProgress?: "progress" | "supplement" | "complete" | "engineering-change";
  engineeringStage?: "sales" | "supervisor";
  technicalQuestions?: boolean;
  returnReason?: string;
  revisionHref?: string;
  stageHref: string;
  salesRecord?: boolean;
  quoteSent?: boolean;
  quoteFollowupLocked?: boolean;
  wonStatus?: string;
  followupStatus?: keyof typeof sentQuoteStatuses;
};

const completionTiming = { check: 160, hold: 600, collapse: 200 };

const filters = [
  { value: "all", label: "全部" },
  { value: "mine", label: "待我处理" },
  { value: "waiting", label: "等待协作" }
] as const;

type TodoScope = typeof filters[number]["value"];
type TodoSummary = { desk?: SalesDesk; known: boolean; groups: Record<TodoScope, WorkbenchTask[]>; approvalResults?: WorkbenchTask[]; salesStages?: WorkbenchTask[] };
const categories: { value: string; label: string; help?: string }[] = [
  { value: "all", label: "全部" },
  { value: "alert", label: "逾期预警", help: "显示临期和逾期事项，客诉统一在「质量 → 客诉处理」中查看" },
  { value: "approval", label: "审批" },
  { value: "quote", label: "待报价", help: "按项目汇总待选型、调价、审核和待发出的报价" },
  { value: "followup", label: "已报价", help: "已发出且仍在跟进的报价，包括议价和待签约" },
  { value: "won", label: "赢单", help: "合同下单、订单评审、技术交接和补资料进度" },
  { value: "shipment", label: "待发货" },
  { value: "invoice", label: "待开票" },
  { value: "lost-hold", label: "输单/搁置", help: "已登记输单或暂停跟进的报价" }
];
const approvalBusinessTypes = ["合同", "报价", "订单"] as const;
const businessStatusNames: Readonly<Record<string, string | undefined>> = {
  "待主管审核": "主管审核中",
  "已批准待发出": "待发送给客户",
};
const sentQuoteStatuses = { ...sentQuoteFilterStatuses, signing: "待签约" } as const;
const orderProgressLabels: Record<string, string> = { drawing: "出图", production: "生产", quality: "质检" };
const orderTodoActions: Record<string, readonly [string, string]> = {
  drawing: ["处理技术交接", "查看技术交接"],
  production: ["处理生产任务", "查看生产进度"],
  quality: ["处理质检任务", "查看质检进度"],
  shipment: ["安排发货", "查看发货安排"],
  invoice: ["登记开票", "查看开票订单"],
};

const technicalCategories: typeof categories = [
  { value: "all", label: "全部事项" },
  { value: "technical-task", label: "技术任务" },
  { value: "technical-order", label: "技术订单" }
];
function isOrderApproval(task: WorkbenchTask) {
  return task.category === "订单" && task.activity === "approval" &&
    (task.approvalStep === "submit" || task.approvalStep === "review");
}

function assignedReview(task: WorkbenchTask, supervisor: boolean, currentOwner: string) {
  // Only an authorized handoff produces this task; its first decision belongs to the salesperson.
  const salesConfirmation = task.quoteEngineeringChange ||
    (task.technicalProgress === "engineering-change" && task.engineeringStage === "sales");
  return (supervisor || salesConfirmation) && task.activity === "approval" && task.approvalStep === "review" &&
    task.assignee === currentOwner && !task.previewOnly;
}

function isSalesBusinessTask(task: WorkbenchTask) {
  return !!task.deskReminder || ["shipment", "invoice"].includes(task.activity || "") || task.category === "报价" || task.category === "询价" ||
    (task.category === "订单" && (task.activity === "revision" || !!task.technicalProgress)) || isOrderApproval(task) ||
    (task.category === "合同" && task.activity !== "signing");
}

function matchesSalesCategory(task: WorkbenchTask, category: string, mayApprove: boolean, currentOwner: string) {
  if (category === "alert") {
    return (task.alert?.bucket === "overdue" || task.alert?.bucket === "near") &&
      task.activity !== "complaint" && task.category !== "客诉" && !task.complaintRelated;
  }
  if (task.technicalProgress === "engineering-change" && category === "approval") {
    return assignedReview(task, mayApprove, currentOwner);
  }
  if (task.technicalProgress) return category === "won" || (category === "all" && task.technicalProgress !== "complete");
  if (task.activity && Object.hasOwn(orderProgressLabels, task.activity)) return false;
  if (category === "all") return true;
  if (task.activity === "revision") {
    if (task.category === "合同" || task.category === "订单") return category === "won";
    return task.category === "报价" && category === "quote";
  }
  const assignedApproval = assignedReview(task, mayApprove, currentOwner);
  if (category === "approval") return assignedApproval;
  // The reviewer sees one action. The submitter follows the same order under 赢单.
  if (isOrderApproval(task)) return category === "won" && !assignedApproval;
  if (category === "quote") return Boolean(task.salesRecord) && !task.quoteSent && !assignedApproval && task.activity !== "followup";
  if (category === "followup") return task.activity === "followup" && task.category === "报价";
  if (category === "lost-hold") return task.activity === "lost" || task.activity === "hold";
  return task.activity === category;
}

function isFinished(task: WorkbenchTask) {
  return !!task.flow && task.flow.completed === task.flow.steps.length;
}

function completionKey(task: WorkbenchTask) {
  return task.id + ":" + (task.version ?? "");
}

function openTaskFromRow(event: MouseEvent<HTMLDivElement>, preview?: (id: string) => void) {
  const target = event.target;
  if (!(target instanceof Element) || event.defaultPrevented || event.button > 1 || event.altKey ||
      target.closest("a, button, input, select, textarea, summary, [role=separator], [contenteditable=true]") ||
      target.closest("td")?.querySelector("input[data-nav=row]") ||
      window.getSelection()?.isCollapsed === false) return;
  const action = target.closest("tbody tr")?.querySelector<HTMLElement>("[data-task-id]");
  if (!action) return;
  if (event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey) {
    if (action instanceof HTMLAnchorElement) {
      event.preventDefault();
      window.open(action.href, "_blank", "noopener");
    }
  } else if (preview && action.dataset.taskId) {
    preview(action.dataset.taskId);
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
        <h2 id="home-todo-progress-title">报价进度</h2>
        <p id="home-todo-progress-context"><span className="tabular">{contractCode(task.docCode ?? task.id)}{task.version && " / " + task.version}</span> · {task.context}</p>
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
        查看原报价<ArrowRight size={15} aria-hidden="true" />
      </a>
    </footer>}
  </dialog>;
}

function currentStageLabel({ flow, label, lineName, approvalStep }: WorkbenchTask) {
  if (!flow || flow.showAll || lineName || approvalStep || !flow.steps[flow.current]) return label;
  return (flow.current < flow.completed ? "已" : "待") + flow.steps[flow.current];
}

const taskCustomer = (task: WorkbenchTask) => task.customer?.trim() || "客户待补录";
const taskResponsibility = (task: WorkbenchTask) => task.responsibility?.trim() || "—";
const taskProducts = (task: WorkbenchTask) => task.productNames?.length ? task.productNames : [task.lineName || "—"];

const defaultColumnFilters = { label: "", customer: "", owner: "", category: "", lineName: "", responsibility: "",
  docCode: "", contractNumber: "", project: "" };
type ColumnFilterKey = keyof typeof defaultColumnFilters;
const columnFilterKeys = Object.keys(defaultColumnFilters) as ColumnFilterKey[];

function filterOptions(values: string[], selected: string, numeric = false) {
  const options = new Set(values);
  if (selected) options.add(selected);
  return [...options].sort((a, b) => a.localeCompare(b, "zh-CN", { numeric }));
}

function timestamp(value: string | number | undefined) {
  const instant = parseTodoInstant(value);
  return Number.isFinite(instant) ? instant : undefined;
}

function TodoColumnResize({ column, width, onPreview, onCommit }: {
  column: DataColumn<WorkbenchTask>;
  width: number;
  onPreview: (width?: number) => void;
  onCommit: (width: number) => void;
}) {
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const { key } = column;
  const { min, max } = todoWidthLimits(key);
  const action = key === "rowAction";
  const label = "调整" + (action ? "操作" : column.label) + "列宽度";
  const dragWidth = (event: PointerEvent, start: NonNullable<typeof drag.current>) =>
    clampTodoWidth(key, start.width + (event.clientX - start.x) * (action ? -1 : 1));
  const cancelDrag = (event: PointerEvent) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    onPreview();
  };

  return <span className="home-todo-column-resizer" role="separator" tabIndex={0}
    aria-label={label} title={label} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, x: event.clientX, width };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.pointer === event.pointerId) onPreview(dragWidth(event, start));
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.pointer !== event.pointerId) return;
      cancelDrag(event);
      const next = dragWidth(event, start);
      if (next !== start.width) onCommit(next);
    }}
    onPointerCancel={cancelDrag}
    onLostPointerCapture={cancelDrag}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const next = clampTodoWidth(key, width + (event.key === "ArrowRight" ? 10 : -10));
      if (next !== width) onCommit(next);
    }} />;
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
        const label = current ? currentStageLabel(task) : name;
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

function HomeWorkbench({ tasks, examples, summary, cardHost, headingHost, currentOwner, visible, activeTaskId, scope, category, supervisor, technical, technicalStatus,
  complaintsAvailable, setScope, setCategory, onLayout }: {
  tasks: WorkbenchTask[];
  examples: WorkbenchTask[];
  summary?: TodoSummary;
  cardHost?: HTMLElement;
  headingHost?: HTMLElement | null;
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
}) {
  const columnStorageKey = "nodo:sales-todo-columns:" + currentOwner;
  const shipment = !technical && category === "shipment";
  const shipmentStorageKey = columnStorageKey + ":shipment";
  const [standardConfig, setStandardConfig] = useState(() => loadTodoColumns(columnStorageKey));
  const [shipmentConfig, setShipmentConfig] = useState(() => loadTodoColumns(shipmentStorageKey, true));
  const columnConfig = shipment ? shipmentConfig : standardConfig;
  const [columnSettingsOpen, setColumnSettingsOpen] = useState(false);
  const [columnPreview, setColumnPreview] = useState<{ key: string; width: number }>();

  function saveColumns(next: TodoColumns) {
    try {
      localStorage.setItem(shipment ? shipmentStorageKey : columnStorageKey, JSON.stringify(shipment ? next : { ...next, deskSchema: 1 }));
    } catch { /* The current tab can still use these settings. */ }
    (shipment ? setShipmentConfig : setStandardConfig)(next);
  }

  const { state: preferences, update: updateDesk, reset: resetPreferences } = useDeskPreferences(currentOwner, !technical);
  const [query, setQuery] = useState("");
  const [previewId, setPreviewId] = useState("");
  const projectMemory = "nodo:desk:projects:" + currentOwner;
  const [openProjects, setOpenProjects] = useState<Set<string>>(() => {
    if (!technical) try {
      const saved = JSON.parse(sessionStorage.getItem(projectMemory) || "[]");
      if (Array.isArray(saved)) return new Set(saved.filter(item => typeof item === "string"));
    } catch { /* Per-tab memory is optional. */ }
    return new Set();
  });
  function toggleProject(id: string) {
    const next = new Set(openProjects);
    if (next.has(id)) next.delete(id); else next.add(id);
    setOpenProjects(next);
    try { sessionStorage.setItem(projectMemory, JSON.stringify(Array.from(next).slice(-100))); } catch { /* Memory only. */ }
  }
  // Record the displayed order without making a second full render on every search.
  const listedKeys = useRef<string[]>([]);
  const [rowOrder, setRowOrder] = useState<string[]>([]);
  const [preset, setPreset] = useState(0);
  const [progressId, setProgressId] = useState<string | null>(null);
  const progressTask = tasks.find(task => task.id === progressId);
  const [sort, setSort] = useState<SortState>({ key: "updatedAt", direction: "desc" });
  const [shipmentSort, setShipmentSort] = useState<SortState>({ key: "deliveryDue", direction: "asc" });
  // Preserve each queue while moving between tabs, without writing customer or product names to storage.
  const [filtersByTab, setFiltersByTab] = useState<Record<string, typeof defaultColumnFilters>>({});
  const [warningDialog, setWarningDialog] = useState({ open: false, session: 0 });
  const warningTrigger = useRef<HTMLButtonElement>(null);
  const [tableWidth, setTableWidth] = useState(0);
  const [now, setNow] = useState(Date.now);
  const tableFrame = useRef<HTMLDivElement>(null);
  const seenPending = useRef(new Set<string>());
  const [acknowledged, setAcknowledged] = useState(() => new Set<string>());
  const reduced = useReducedMotion();

  useEffect(() => {
    if (technical || !visible) return;
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 15_000);
    return () => window.clearInterval(timer);
  }, [technical, visible]);

  useLayoutEffect(() => {
    if (progressId && !progressTask?.flow) setProgressId(null);
  }, [progressId, progressTask]);

  const hasAssignees = [...tasks, ...examples].some(task => !isFinished(task) && task.assignee);
  const { dateColumnWidth, titleWidth, flowWidth, showOwnerColumn } =
    todoColumnLayout({ tableWidth, technical, hasCollaborator: hasAssignees, notesOpen: false, noteWidth: noteWidths.initial });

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

  const availableCategories = technical ? technicalCategories : categories;
  const complaintQueue = !technical && category === "complaint";
  const orderQueue = !technical && ["shipment", "invoice"].includes(category);
  const businessQueue = !technical && !complaintQueue && !orderQueue;
  const showApproval = supervisor || groups.mine.some(task => assignedReview(task, false, currentOwner));
  const activeCategory = category === "approval" && !showApproval ? "all"
    : complaintQueue || availableCategories.some(option => option.value === category) ? category : "all";
  const showQuoteReason = businessQueue && activeCategory === "lost-hold";
  const activeScope = technical && supervisor ? scope : "all";
  const matchesCategory = (task: WorkbenchTask, value: string) =>
    technical ? value === "all" || task.activity === value
      : (!businessQueue || isSalesBusinessTask(task)) && matchesSalesCategory(task, value, supervisor, currentOwner);
  const tasksForCategory = (value: string) => {
    const allBusiness = value === "all" && businessQueue;
    const source = summary && (value === "quote" || allBusiness)
      ? [...groups[activeScope], ...listedTasks.filter(task =>
        !isFinished(task) && (task.activity === "selection" || task.activity === "costing"))]
      : groups[activeScope];
    const matching = source.filter(task => matchesCategory(task, value));
    if (value === "approval") return matching;
    if (allBusiness || value === "won") {
      // An actionable contract review takes precedence over the same contract's status row.
      const contractsWithTasks = new Set(matching.filter(task => task.category === "合同").map(task => task.docCode));
      const stages = (summary?.salesStages ?? []).filter(task => matchesCategory(task, value) &&
        (task.category !== "合同" || !contractsWithTasks.has(task.docCode)));
      return [...matching, ...stages];
    }
    if (["alert", "followup", "lost-hold"].includes(value)) {
      return [...matching, ...(summary?.salesStages ?? []).filter(task => matchesCategory(task, value))];
    }
    return matching;
  };
  const categoryTasks = tasksForCategory(activeCategory);
  function setTableFilters({ tab, ...filters }: typeof defaultColumnFilters & { tab: string }) {
    setFiltersByTab(old => ({ ...old, [tab]: filters }));
  }
  function selectedFilters(shown: TodoColumns["shown"]) {
    const selection = { ...defaultColumnFilters };
    const saved = filtersByTab[activeCategory];
    if (!technical && saved) {
      for (const key of columnFilterKeys) {
        if (businessQueue ? ["label", "category", "owner"].includes(key) : shown.includes(key)) selection[key] = saved[key];
      }
    }
    return selection;
  }
  const columnFilters = selectedFilters(columnConfig.shown);
  // Without a visible column Arc reads a raw field. Sort by duration, not start date.
  const hiddenWait = businessQueue && !columnConfig.shown.includes("waitingSince");
  const deskSort = hiddenWait && preferences.sort.key === "waitingSince"
    ? { ...preferences.sort, key: "waitDuration" } : preferences.sort;
  const filterCount = Object.values(columnFilters).filter(Boolean).length +
    Number(preferences.hours > 0) + Number(preferences.period !== "all");
  const narrowed = businessQueue && !!(filterCount || query.trim() || preferences.scope !== "all" || preferences.warnings);
  function clearFields() {
    setTableFilters({ tab: activeCategory, ...defaultColumnFilters });
    updateDesk(noLimits);
    setPreset(old => old + 1);
  }
  function clearFilters() {
    clearFields();
    setQuery("");
    updateDesk({ scope: "all", warnings: false });
  }
  function resetLayout() {
    clearFilters();
    setFiltersByTab({});
    resetPreferences();
    saveColumns({ ...defaultTodoColumns, custom: columnConfig.custom, values: columnConfig.values });
  }
  useLayoutEffect(() => {
    if (!businessQueue || !visible) setPreviewId("");
  }, [businessQueue, visible, activeCategory]);
  const { label: stage, customer, owner, category: businessType, lineName: product, responsibility: department } = columnFilters;
  const taskOwner = (task: WorkbenchTask) => task.owner?.trim() ||
    (task.assignee === currentOwner ? "本人" : isOrderApproval(task) && task.approvalStep === "review" ? "销售主管" : "—");
  const optionTasks = technical ? [] : categoryTasks;
  const shownStage = (task: WorkbenchTask) => {
    if (task.technicalProgress === "engineering-change") return task.label;
    if (businessQueue && task.activity === "revision") return task.category + "退回（需修改）";
    if (businessQueue && isOrderApproval(task) && task.approvalStep === "review") {
      const change = task.title.includes("变更") || task.label.includes("变更");
      return assignedReview(task, supervisor, currentOwner) ? change ? "订单变更审批" : "订单评审"
        : change ? "变更待主管审核" : "待主管审核";
    }
    if (businessQueue) {
      const status = stageForDesk(task);
      if (status) return status;
    }
    if (businessQueue && task.wonStatus) return task.wonStatus;
    if (businessQueue && task.followupStatus) return sentQuoteStatuses[task.followupStatus];
    if (businessQueue && task.activity === "lost") return "输单";
    if (businessQueue && task.activity === "hold") return "搁置";
    return (businessQueue ? businessStatusNames[task.label] : undefined) ?? currentStageLabel(task);
  };
  const stages = filterOptions(optionTasks.filter(task => businessQueue || !isFinished(task)).map(shownStage).filter(Boolean), stage);
  const customers = businessQueue ? [] : filterOptions(optionTasks.map(taskCustomer), customer, true);
  const owners = filterOptions(optionTasks.map(taskOwner), owner);
  const businessTypes = activeCategory === "approval" ? approvalBusinessTypes
    : filterOptions(optionTasks.map(task => task.category), businessType);
  const products = businessQueue ? [] : filterOptions(optionTasks.flatMap(taskProducts), product, true);
  const departments = filterOptions(optionTasks.map(taskResponsibility), department);
  const shipmentFilterFields = {
    docCode: (task: WorkbenchTask) => contractCode(task.docCode || task.id),
    contractNumber: (task: WorkbenchTask) => contractCode(String(task.relatedFields?.contractNumber || "—")),
    project: (task: WorkbenchTask) => task.project || "—",
  };
  const shipmentFilterKeys = ["docCode", "contractNumber", "project"] as const;
  // One scoped search per task across the tabs, their counters and the current table.
  const matches = new Map<WorkbenchTask, boolean>();
  const matchesSearch = (task: WorkbenchTask) => {
    if (!matches.has(task)) {
      const { actionable, finished } = rowAction(task);
      const waiting = !finished && !actionable && !task.deskReminder && task.technicalProgress !== "complete" &&
        !["won", "lost", "hold", "approval-passed"].includes(task.activity ?? "");
      matches.set(task, matchesDesk(task, currentOwner, preferences, query, actionable, waiting, officeDay(now),
        preferences.hours ? waitingTime(task).durationMs : undefined));
    }
    return matches.get(task);
  };
  const matchesFilters = (task: WorkbenchTask) =>
    (!businessQueue || matchesSearch(task)) &&
    (showQuoteReason || !stage || shownStage(task) === stage) && (!customer || taskCustomer(task) === customer) &&
    (!owner || taskOwner(task) === owner) && (!businessType || task.category === businessType) &&
    (!product || taskProducts(task).includes(product)) && (!department || taskResponsibility(task) === department) &&
    (!shipment || shipmentFilterKeys.every(key => !columnFilters[key] || shipmentFilterFields[key](task) === columnFilters[key]));
  const filteredTasks = categoryTasks.filter(matchesFilters);
  const projectView = businessQueue && ["all", "quote"].includes(activeCategory) && filteredTasks.some(projectKey);
  const mixedTypes = businessQueue && filteredTasks.some(task => task.category !== "报价");
  const warningCount = businessQueue ? filteredTasks.reduce((total, task) =>
    total + Number(!!task.alert?.bucket && !isFinished(task)), 0) : 0;
  const quickFilters: [ColumnFilterKey, string, string[]][] = [
    ["label", "状态", stages], ["owner", "处理人", owners], ["category", "业务类型", [...businessTypes]],
  ];
  function changeTableFilter(field: ColumnFilterKey, value: string) {
    setTableFilters({ tab: activeCategory, ...columnFilters, [field]: value });
  }
  // Keep the existing short completion animation without adding finished rows to any counter.
  const finishing = summary ? pending.filter(task => isFinished(task) &&
    (activeScope === "all" || (task.assignee === currentOwner) === (activeScope === "mine")) &&
    matchesCategory(task, activeCategory) && matchesFilters(task)) : [];
  const visibleTasks = technical ? categoryTasks : [...filteredTasks, ...finishing].map(task =>
    businessQueue ? { ...task, docCode: task.docCode ?? task.id, deskRank: deskRank(task, currentOwner),
        waitDuration: hiddenWait ? waitingTime(task).durationMs : undefined }
      : task.updatedAt && task.docCode ? task : { ...task, docCode: task.docCode ?? task.id, updatedAt: task.updatedAt || undefined });
  const [checked, setChecked] = useState<string[]>([]);
  useLayoutEffect(() => { setChecked([]); }, [activeCategory, activeScope, currentOwner, visible]);
  const syncSelection = useCallback((keys: string[]) => {
    listedKeys.current = keys;
    if (previewId) setRowOrder(keys);
    setChecked(previous => {
      if (!previous.length) return previous;
      const selected = new Set(previous);
      return keys.filter(key => selected.has(key));
    });
  }, [previewId]);
  function openPreview(id: string) {
    setRowOrder(listedKeys.current);
    setPreviewId(id);
  }
  const byId = new Map(visibleTasks.map(task => [task.id, task]));
  const previewTask = visible && businessQueue ? byId.get(previewId) : undefined;
  const previewIndex = rowOrder.indexOf(previewId);
  function previewButton(id: string) {
    return tableFrame.current?.querySelector<HTMLButtonElement>('[data-desk-preview="' + CSS.escape(id) + '"]');
  }
  function closePreview() {
    if (document.activeElement === document.body || document.activeElement?.closest(".desk-drawer")) {
      previewButton(previewId)?.focus({ preventScroll: true });
    }
    setPreviewId("");
  }
  const previewRequest = useRef("");
  useLayoutEffect(() => {
    if (previewTask || !previewId) {
      previewRequest.current = previewTask?.deskSelection && previewTask.requestId || "";
      return;
    }
    // The grouped task disappears when it has only one outstanding product.
    if (visible) {
      const next = visibleTasks.filter(row => row.deskSelection && row.requestId === previewRequest.current);
      if (next.length === 1) openPreview(next[0].id);
      else setPreviewId("");
    }
  }, [visible, previewId, previewTask, visibleTasks]);
  const selectedTasks = checked.flatMap(key => {
    const task = byId.get(key);
    if (!task) return [];
    const quoteId = task.category === "报价" && task.salesRecord && !task.isExample && !task.previewOnly
      && task.requestId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(task.requestId) ? task.requestId : null;
    return [{
      id: quoteId ?? key, code: contractCode(task.docCode ?? task.id), customer: task.customer ?? "",
      reason: quoteId ? undefined : "仅可回收本人的报价草稿"
    }];
  });
  useLayoutEffect(() => {
    const frame = tableFrame.current;
    if (!frame) return;
    const scroller = frame.querySelector("table")?.parentElement;
    const measure = () => {
      // Reserve only the actual scrollbar. Round down at fractional Windows scaling.
      const gutter = scroller ? scroller.offsetWidth - scroller.clientWidth : 0;
      const width = Math.floor(frame.getBoundingClientRect().width);
      if (width > 0) setTableWidth(width - gutter);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [shipment, businessQueue, hiddenWait, preset]);
  const firstFilter = useRef(true);
  useLayoutEffect(() => {
    const table = tableFrame.current?.querySelector("table");
    if (table?.parentElement && !technical) table.parentElement.scrollTop = 0;
    if (!firstFilter.current && !reduced && visible && !businessQueue) workspaceMotion.change(table?.tBodies[0] ?? tableFrame.current, 100);
    firstFilter.current = false;
  }, [scope, activeCategory, stage, customer, owner, businessType, product, department, sort, technical,
    query, preferences.scope, preferences.hours, preferences.period, preferences.from, preferences.through, preferences.warnings, preferences.sort, columnFilters.docCode, columnFilters.project]);
  useLayoutEffect(() => {
    if (visible) onLayout();
  });
  const emptyMessage = customer || owner || businessType || product || department ? "没有符合筛选条件的待办" : stage ? "没有符合所选状态的待办"
    : activeCategory === "technical-task" ? "暂无待处理技术任务" :
    technicalStatus || (activeCategory === "complaint" ? (complaintsAvailable ? "暂无待处理客诉" : "客诉数据待接入") : "暂无待办");
  const visibleExampleCount = filteredTasks.filter(task => examples.includes(task)).length;
  const showScope = technical && supervisor;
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

  function closeProgress() {
    setProgressId(null);
    const frame = tableFrame.current;
    if (!progressId || !frame || frame.closest("[hidden]")) return;
    const trigger = frame.querySelector<HTMLElement>('[data-task-id="' + CSS.escape(progressId) + '"]');
    (trigger ?? frame.closest("section")?.querySelector<HTMLElement>('[aria-pressed="true"]'))?.focus({ preventScroll: true });
  }

  function waitingTime(task: WorkbenchTask) {
    const handledAt = task.handledAt ?? (isFinished(task) ? task.updated : undefined);
    return todoWaitingTime(task.waitingSince, handledAt, now);
  }

  // Both entry points delegate to the original, permission-checked row control.
  function rowAction(task: WorkbenchTask) {
    const finished = isFinished(task);
    const historical = ["approval-passed", "won", "lost"].includes(task.activity ?? "");
    const actionable = task.assignee === currentOwner && !finished && !task.previewOnly && !historical &&
      !task.deskReminder &&
      (task.approvalStep !== "review" || assignedReview(task, supervisor, currentOwner));
    const complaint = task.activity === "complaint";
    const opensQuote = task.salesRecord && (task.activity === "revision" || task.isExample || task.quoteFollowupLocked);
    const verify = task.verificationAction && actionable;
    const submit = actionable && task.approvalStep === "submit";
    const orderAction = task.technicalProgress
      ? task.technicalProgress === "engineering-change" && actionable ? (task.engineeringStage === "supervisor" ? "复核变更" : "确认变更")
        : task.technicalProgress === "supplement" && actionable ? "补资料" : task.technicalQuestions ? "查看疑问" : "看进度"
      : task.category === "订单" && (task.label === "订单交付" ? "查看交付安排"
      : orderTodoActions[task.activity ?? ""]?.[actionable ? 0 : 1]);
    const revisionHref = actionable && task.activity === "revision" ? task.revisionHref : undefined;
    const action = task.deskReminder ? "查看应收" : verify ? "去验证" : task.activity === "technical-costing" ? (actionable ? "查看协同反馈" : "查看技术协同")
      : technical ? (task.activity === "technical-task" ? "查看任务" : "查看订单")
      : submit ? "提交审核"
      : revisionHref ? (businessQueue && task.category === "报价" ? "修改报价" : "去修改")
      : historical ? "查看原单"
      : task.activity === "hold" ? "查看跟进"
      : actionable && task.activity === "signing" ? "去确认签订"
      : actionable && task.activity === "convert" ? "去转单"
      : actionable && task.quoteEngineeringChange ? "审批变更"
      : actionable && task.approvalStep === "review" ? orderAction || "去审批"
      : actionable && task.activity === "approved" && task.salesRecord && !task.handledAt ? "发出报价"
      : task.activity === "followup" && task.quoteFollowupLocked ? "查看报价"
      : actionable && task.activity === "followup" ? "登记跟进"
      : complaint ? (actionable ? "处理客诉" : "查看客诉")
      : finished ? "查看回执" : orderAction || (actionable ? (businessQueue ? deskAction(task) : "去办理") : opensQuote ? "查看报价" : "看进度");
    const preview = !finished && !actionable && !opensQuote && task.approvalStep !== "review" && task.salesRecord && task.flow;
    return { finished, actionable, complaint, verify, submit, revisionHref, action, preview };
  }

  // Keep the existing row link, history origin and permission gates for all navigation.
  function lineAddress(task: WorkbenchTask, item: DeskLine, scene = false) {
    if (!task.deskSelection || !task.requestId || !item.key || !rowAction(task).actionable ||
        !task.deskLines?.includes(item) || task.emptyQuote) return;
    const url = new URL(task.stageHref, location.href);
    const params = url.searchParams;
    if (url.origin !== location.origin || params.get("rid") !== task.requestId || params.has("version") ||
        params.has("quoteHistory") || params.get("role") !== "sales" || !params.has("quote")) return;
    params.set("line", item.key);
    params.set("deskLine", item.key);
    if (item.revision !== undefined) params.set("deskRev", String(item.revision));
    if (scene && item.ae) params.set("deskScene", "1");
    params.set("quoteStep", "configuration");
    return url.href;
  }
  function resumeAddress(task: WorkbenchTask) {
    if (!businessQueue || !task.deskSelection || !task.requestId || task.label === "待调价") return;
    const last = lastProduct(currentOwner, task.requestId, task.version);
    const row = candidate(task.deskLines || [], last);
    return row && lineAddress(task, row);
  }
  function handlePreview(item?: DeskLine, scene?: boolean) {
    if (!previewTask) return;
    const action = previewButton(previewId)?.closest("tr")?.querySelector<HTMLElement>("[data-task-id]");
    if (!action) return;
    const href = item && lineAddress(previewTask, item, scene);
    if (item && (!href || !(action instanceof HTMLAnchorElement))) return;
    if (action instanceof HTMLAnchorElement) {
      const original = action.href;
      action.dataset.deskReturn = "preview";
      if (href) action.href = href;
      try { action.click(); }
      finally { action.href = original; delete action.dataset.deskReturn; }
    } else action.click();
    setPreviewId("");
  }
  const columns: DataColumn<WorkbenchTask>[] = [
    {
      key: "docCode", label: technical ? "单号 / 客户" : "单号", width: technical ? titleWidth : businessQueue ? 170 : 182,
      disableNameFilter: businessQueue,
      filterValue: task => technical ? [contractCode(task.docCode ?? task.id), task.customer] : contractCode(task.docCode ?? task.id),
      render: (_, task) => (
        <div className="home-todo-item" data-batch={projectView && !!projectKey(task) || undefined}>
          <div className="home-todo-item-heading">
            <div className="home-todo-identity">
              <span className="home-todo-order-line">
                {businessQueue ? <CopyValue label="单号" text={contractCode(task.docCode ?? task.id)}>
                  <b className="home-todo-number"><SearchHit value={contractCode(task.docCode ?? task.id)} query={query}/></b>
                </CopyValue> : <span className="home-todo-number">{contractCode(task.docCode ?? task.id)}</span>}
                {task.version && <span className="home-todo-version tabular">{task.version}</span>}
                {businessQueue && task.quoteFamily && <span className="home-todo-version tabular"
                  title={"原询价 " + task.quoteFamily.code}>第{task.quoteFamily.number}批</span>}
                {(!businessQueue || (!columnConfig.shown.includes("category") && mixedTypes)) &&
                  <span className="home-todo-type" data-type={task.category}>
                    {technical ? (task.activity === "technical-task" ? "任务" : "订单") : task.category}
                  </span>}
              </span>
              {businessQueue && task.quoteFamily && <BatchSize task={task} grouped={projectView}/>}
              {businessQueue && <DeskUpdated updated={task.updated || task.updatedAt}
                created={task.deskCreated || task.createdAt} today={officeDay(now)} />}
              {(technical || task.quoteEngineeringChange) && <span className="home-todo-context">
                {technical ? task.customer || task.title : task.lineName}</span>}
            </div>
          </div>
        </div>
      )
    },
    {
      key: "label", label: technical ? "当前环节" : showQuoteReason ? "原因" : "状态",
      width: technical ? flowWidth : showQuoteReason ? 224 : businessQueue ? 130 : undefined, sortable: false,
      header: technical || showQuoteReason ? undefined : <TableColumnFilter label="状态" allLabel="全部状态"
        options={stages} value={stage} onChange={value => changeTableFilter("label", value)} />,
      render: (_, task) => {
        if (showQuoteReason) {
          const reasonLabel = task.activity === "lost" ? "输单原因" : "搁置原因";
          return <span className="home-todo-note">{reasonLabel + "：" + (task.next?.trim() || "未记录")}</span>;
        }
        if (businessQueue) {
          const status = shownStage(task);
          const tone = stageTone(task, status);
          return <div className="desk-stage">
            <span className="home-todo-status" data-tone={tone} title={task.technicalProgress ? task.next : undefined}>{status}</span>
            {status === "选型中" && <SelectionProgress items={task.deskLines} />}
          </div>;
        }
        if (technical) return <TaskFlow task={task} />;
        return <>
          {activeCategory === "alert" && <span className="home-todo-row-category">{
            orderProgressLabels[task.activity ?? ""] ?? availableCategories.find(({ value }) =>
              value !== "all" && value !== "alert" && matchesCategory(task, value))?.label ?? task.category
          }</span>}
          <TaskFlow task={task} />
          {task.technicalCostingLabel && <span className="home-todo-context">{task.technicalCostingLabel}</span>}
          {activeCategory === "revision" && task.activity === "revision" && <div className="home-todo-return-reason">
            <strong>退回原因</strong><span>{task.returnReason?.trim() || "未记录退回原因"}</span>
          </div>}
          {task.deadlineAt && <time className="home-todo-deadline" dateTime={new Date(task.deadlineAt).toISOString()}>
            {task.category === "报价" ? taskDeadline(task.deadlineAt) : taskDeadline(task.deadlineAt).split(" ")[0]}
          </time>}
        </>;
      }
    },
    {
      key: technical ? "updatedAt" : "rowAction", label: technical ? "记录时间" : "列设置",
      width: technical ? dateColumnWidth : businessQueue ? 158 : Math.max(actionColumnWidth, 130), sortable: technical,
      header: technical ? undefined : businessQueue ? <span>操作</span> : <DialogTrigger asChild>
        <Button size="sm" type="button" variant="ghost" className="home-todo-column-trigger" aria-label="列设置" title="列设置">
          <Columns3 size={16} aria-hidden="true" />
        </Button>
      </DialogTrigger>,
      render: (_, task) => {
        const { finished, actionable, complaint, verify, submit, revisionHref, action, preview } = rowAction(task);
        const itemLabel = task.lineName ?? task.version;
        // Order tasks include the year. Keep the full Beijing timestamp in the tooltip.
        const updatedLabel = task.category === "订单" ? task.date.replace(/^\d{4}\/(\d{2})\/(\d{2})/, "$1-$2") : task.date;
        const actionLabel = contractCode(task.docCode ?? task.id) + "，" + (itemLabel ? itemLabel + "，" : "") + action + "，" + (businessQueue ? shownStage(task) : task.label);
        const rowState = finished ? "finished" : task.alert?.bucket ?? undefined;
        return <div className="home-todo-row-end" data-row-state={rowState}>
          {businessQueue && <button type="button" className="desk-peek" data-desk-preview={task.id}
            data-desk-request={task.salesRecord && !task.approvalStep && !task.quoteEngineeringChange ? task.requestId : undefined}
            aria-label={"预览 " + contractCode(task.docCode ?? task.id)} title="快速预览" aria-haspopup="dialog"
            aria-expanded={task.id === previewId} onClick={() => task.id === previewId ? closePreview() : openPreview(task.id)}>
            <PanelRightOpen size={16} />
          </button>}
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
            className="home-todo-open" href={revisionHref ?? resumeAddress(task) ?? task.stageHref} data-task-id={task.id}
            data-actionable={actionable || undefined}
            data-todo-workflow={submit || task.activity === "convert" || undefined}
            aria-controls={technical || task.salesRecord || complaint || task.category === "订单" || task.category === "合同" ? undefined : "home-task-panel"} aria-current={task.id === activeTaskId ? "true" : undefined}
            aria-label={actionLabel}
            title={action + " · " + task.label + " · " + task.context}
            onKeyDown={focusAdjacentTask}
          >
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </a>}
          {technical && <time className="home-todo-date tabular" dateTime={task.updated} title={task.date}>{updatedLabel}</time>}
        </div>;
      }
    }
  ];
  const dateTime = (value?: string | number) => {
    const date = timestamp(value);
    return date === undefined ? "—" : new Date(date).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
  };
  const fields: Record<string, DataColumn<WorkbenchTask>> = {
    docCode: columns[0]!,
    label: columns[1]!,
    deskSummary: { key: "deskSummary", label: "项目 / 产品", width: 248, sortable: false, disableNameFilter: true,
      render: (_, task) => <BusinessSummary task={task} query={query} expanded={previewId === task.id} preview={() => openPreview(task.id)} /> },
    customer: { key: "customer", label: "客户", width: businessQueue ? 202 : 135, sortable: false,
      disableNameFilter: businessQueue, header: businessQueue ? undefined : <TableColumnFilter label="客户" allLabel="全部客户"
        options={customers} value={customer} onChange={value => changeTableFilter("customer", value)} />,
      render: (_, task) => businessQueue ? <CopyValue text={taskCustomer(task)} label="客户">
        {task.isExample && "本地演示 · "}<SearchHit value={taskCustomer(task)} query={query}/></CopyValue> :
        <span className="home-todo-context">{task.isExample && "本地演示 · "}{taskCustomer(task)}</span> },
    next: { key: "next", label: "备注", width: 174, sortable: false,
      render: (_, task) => <div className="home-todo-note">{task.next || "—"}</div> },
    waitingSince: { key: "waitingSince", label: businessQueue ? "等待时长" : "停滞时间", width: businessQueue ? 140 : 108, numeric: false, showSortDirections: true,
      sortValue: task => waitingTime(task).durationMs,
      render: (_, task) => {
        const { label, title } = waitingTime(task);
        if (businessQueue) return <WaitLabel task={task} label={label} title={title} stage={shownStage(task)} owner={currentOwner} />;
        return <span className="home-todo-wait tabular" title={title}>{label}</span>;
      } },
    owner: { key: "owner", label: "处理人", width: businessQueue ? 110 : ownerColumnWidth, sortable: false,
      header: technical ? undefined : <TableColumnFilter label="处理人" allLabel="全部处理人"
        options={owners} value={owner} onChange={value => changeTableFilter("owner", value)} />,
      render: (_, task) => <span className="home-todo-owner">{taskOwner(task)}</span> },
    updatedAt: { key: "updatedAt", label: "最近更新", width: dateColumnWidth,
      render: (_, task) => <time className="home-todo-date tabular" dateTime={task.updated} title={task.date}>
        {task.category === "订单" ? task.date.replace(/^\d{4}\/(\d{2})\/(\d{2})/, "$1-$2") : task.date}
      </time> },
    category: { key: "category", label: "业务类型", width: 145, sortable: false,
      header: <TableColumnFilter label="业务类型" allLabel="全部业务类型"
        options={businessTypes} value={businessType} onChange={value => changeTableFilter("category", value)} />,
      render: (_, task) => task.category },
    lineName: { key: "lineName", label: "产品名称", width: 145, sortable: false,
      disableNameFilter: businessQueue, header: businessQueue ? undefined : <TableColumnFilter label="产品名称" allLabel="全部产品名称"
        options={products.map(value => value === "—" ? { value, label: "未填写产品名称" } : value)}
        value={product} onChange={value => changeTableFilter("lineName", value)} />,
      render: (_, task) => task.lineName || "—" },
    responsibility: { key: "responsibility", label: "责任部门", width: 145, sortable: false,
      header: <TableColumnFilter label="责任部门" allLabel="全部责任部门"
        options={departments.map(value => value === "—" ? { value, label: "未填写责任部门" } : value)}
        value={department} onChange={value => changeTableFilter("responsibility", value)} />,
      render: (_, task) => taskResponsibility(task) },
    amount: { key: "amount", label: "单据金额", width: 130,
      render: (_, task) => Number.isFinite(task.amount)
        ? task.amount!.toLocaleString("zh-CN", { style: "currency", currency: "CNY" }) : "—" },
    deadlineAt: { key: "deadlineAt", label: "截止时间", width: 154, numeric: false, showSortDirections: true,
      sortValue: task => timestamp(task.deadlineAt), render: (_, task) => dateTime(task.deadlineAt) },
    createdAt: { key: "createdAt", label: "待办产生时间", width: 154, numeric: false, showSortDirections: true,
      sortValue: task => timestamp(task.waitingSince), render: (_, task) => dateTime(task.waitingSince) },
    handledAt: { key: "handledAt", label: "办理完成时间", width: 154, numeric: false, showSortDirections: true,
      sortValue: task => timestamp(task.handledAt), render: (_, task) => dateTime(task.handledAt) },
  };
  if (businessQueue) fields.project = { key: "project", label: "项目", width: 180, sortable: false,
    disableNameFilter: true,
    render: (_, task) => task.project || "—" };
  for (const [key, label] of systemColumns) {
    fields[key] ??= { key, label, width: 145, sortable: false, render: (_, task) => task[key] || "—" };
  }
  for (const [key, label] of relatedSystemColumns) {
    fields[key] = { key, label, sortable: false, disableNameFilter: businessQueue, render: (_, task) => {
      const value = task.relatedFields?.[key];
      if (key === "contractNumber" && typeof value === "string") return contractCode(value) || "—";
      return typeof value === "number" && Number.isFinite(value)
        ? value.toLocaleString("zh-CN", { style: "currency", currency: "CNY" })
        : typeof value === "string" && value ? value : "—";
    } };
  }
  if (shipment) {
    for (const [key, label] of shipmentColumns) {
      const valueAt = (task: WorkbenchTask) => task.relatedFields?.[key];
      const dateColumn = key === "deliveryDue" || key === "productOrderRegisteredAt" || key === "qualityCompletedAt";
      fields[key] = { key, label, width: dateColumn ? 154 : 132, sortable: dateColumn,
        showSortDirections: dateColumn, sortValue: dateColumn ? task => timestamp(valueAt(task)) : undefined,
        render: (_, task) => key === "deliveryDue" ? valueAt(task) || "—"
          : dateColumn ? dateTime(valueAt(task)) : valueAt(task) ?? "—" };
    }
    for (const key of shipmentFilterKeys) {
      const field = fields[key]!;
      const selection = columnFilters[key];
      fields[key] = { ...field, sortable: false,
        header: <TableColumnFilter label={field.label} allLabel={"全部" + field.label}
          options={filterOptions(optionTasks.map(shipmentFilterFields[key]), selection, true)}
          value={selection} onChange={value => changeTableFilter(key, value)} /> };
    }
  }
  if (technical && showOwnerColumn) columns.splice(2, 0, fields.owner!);
  const customColumns: DataColumn<WorkbenchTask>[] = columnConfig.custom.map(column => ({
    key: column.id, label: column.label, width: 150, sortable: false, disableNameFilter: businessQueue && !!column.source,
    render: (_, task) => {
      if (column.source) {
        // Keep the data binding even when its original system column is hidden.
        if (column.source === "label") return shownStage(task);
        const field = fields[column.source];
        return field?.render?.(undefined, task) ?? "—";
      }
      const cell = column.id + ":" + task.id;
      const stored = columnConfig.values[cell] ?? "";
      const selected = column.options.includes(stored) ? stored : "";
      return <select className="home-todo-custom-value" value={selected}
        aria-label={contractCode(task.docCode ?? task.id) + " " + column.label}
        onChange={event => {
          const values = { ...columnConfig.values };
          if (event.target.value) values[cell] = event.target.value;
          else delete values[cell];
          saveColumns({ ...columnConfig, values });
        }}>
        <option value="">请选择</option>
        {column.options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>;
    }
  }));
  const dataColumns = [
    ...(businessQueue ? businessColumns : systemColumns).flatMap(([key]) => columnConfig.shown.includes(key) ? [fields[key]!] : []),
    ...(shipment ? shipmentColumns.flatMap(([key]) => columnConfig.shown.includes(key) ? [fields[key]!] : []) : []),
    ...customColumns.filter(column => columnConfig.shown.includes(column.key)),
  ];
  const columnsByKey = new Map(dataColumns.map(column => [column.key, column]));
  const arrangedColumns = businessQueue
    ? orderedTableColumnKeys([...columnsByKey.keys()], columnConfig.order).map(key => columnsByKey.get(key)!)
    : dataColumns;
  const displayed = technical ? columns : [...arrangedColumns, columns[2]!];
  const customWidth = (key: string) => columnPreview?.key === key ? columnPreview.width : columnConfig.widths[key];
  const defaultWidths = displayed.map(column => typeof column.width === "number" ? column.width : 224);
  const columnWidths = displayed.map(({ key }, index) => customWidth(key) ?? defaultWidths[index]!);
  const stretchColumn = displayed.find(column => column.key === "label") ?? displayed[0];
  const stretchable = displayed.filter(({ key }) => key !== "rowAction" && customWidth(key) === undefined);
  const descriptive = stretchable.filter(({ key }) => ["customer", "project", "deskSummary", "lineName"].includes(key));
  const flexibleColumns = new Set(businessQueue ? (descriptive.length ? descriptive : stretchable) : [stretchColumn]);
  const widthsForFill = businessQueue ? columnWidths : defaultWidths;
  const selectionWidth = businessQueue ? 44 : 0;
  const remainingWidth = Math.max(0, tableWidth - selectionWidth - widthsForFill.reduce((sum, width) => sum + width, 0));
  const extraWidth = remainingWidth / Math.max(1, flexibleColumns.size);
  const cells = displayed.map((column, index) => {
    const render = (value: unknown, task: WorkbenchTask) => <div className="home-todo-cell">{column.render!(value, task)}</div>;
    if (technical) return { ...column, render };
    const key = column.key;
    const width = customWidth(key) ?? clampTodoWidth(key, columnWidths[index]! + (flexibleColumns.has(column) ? extraWidth : 0));
    return { ...column, width, render, headerEnd: <TodoColumnResize column={column} width={width}
      onPreview={next => setColumnPreview(next === undefined ? undefined : { key, width: next })}
      onCommit={next => saveColumns({ ...columnConfig, widths: { ...columnConfig.widths, [key]: next } })} /> };
  });
  const configuredTableWidth = cells.reduce((total, column) => total + Number(column.width), selectionWidth);

  // Use one set of categories, counts and selection state for the cards and tabs.
  const options = availableCategories.filter(option => technical || (option.value === "approval" ? showApproval
    : !["alert", "shipment", "invoice"].includes(option.value) || activeCategory === option.value))
    .map(({ help, ...option }) => {
    const matches = (option.value === activeCategory ? (businessQueue ? filteredTasks : categoryTasks) : tasksForCategory(option.value)).filter(task => !isFinished(task) &&
      (!businessQueue || matchesSearch(task)));
    const count = businessQueue && ["all", "quote"].includes(option.value) ? projectCount(matches) : matches.length;
    const unavailable = option.value === "technical-order" ? technicalStatus : "";
    return { ...option, title: unavailable || (option.value === "alert"
      ? help + "。双击打开预警规则（键盘 Shift+Enter）。" : help),
      count: (unavailable || summary?.known === false) && !count ? "—" : String(count) };
  });
  function selectCategory(value: string) {
    setCategory(value);
    if (value !== activeCategory) setPreviewId("");
  }

  function openWarningRules(event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) {
    if (technical || !(event.target instanceof Element)) return;
    const trigger = event.target.closest<HTMLButtonElement>('button[data-value="alert"]');
    if (!trigger) return;
    event.preventDefault();
    warningTrigger.current = trigger;
    if (activeCategory !== "alert") selectCategory("alert");
    setWarningDialog(previous => ({ open: true, session: previous.session + 1 }));
  }

  const heading = (
      <div className="home-todo-heading">
        <h2 id="home-todo-title" className={technical || complaintQueue ? undefined : "sr-only"} tabIndex={-1}>
          {technical && <span className="home-todo-heading-icon" aria-hidden="true"><ListTodo size={18} strokeWidth={1.8} /></span>}{complaintQueue ? "客诉处理" : "我的待办"}
        </h2>
        {!complaintQueue && !orderQueue && <div className="home-todo-category-bar"
          onDoubleClick={event => { if (event.button === 0) openWarningRules(event); }}
          onKeyDown={event => { if (event.shiftKey && event.key === "Enter") openWarningRules(event); }}>
          <SegmentedControl variant="workbench" label="待办分类"
            options={options.map(({ count, ...option }) => ({
              ...option, accessory: technical || count === "—" ? <span className="nodo-segment-count tabular">{count}</span>
                : count === "0" ? <span className="sr-only"> 0 项</span>
                : <span className="home-todo-count"
                  data-urgent={option.value === "alert" || option.value === "approval" || undefined}>{count}</span>
            }))}
            value={activeCategory} onValueChange={selectCategory}
          />
        </div>}
        <div className="home-todo-controls">
          {businessQueue && <>
            <DeskFilters count={filteredTasks.length} active={filterCount} warnings={warningCount} state={preferences} clear={clearFields}
              update={changes => {
                if (changes.sort) setPreset(old => old + 1);
                updateDesk(changes);
              }}
              fields={quickFilters.filter(([key]) => !(key === "label" && showQuoteReason))
                .map(([key, name, values]) => ({ name, options: values, value: columnFilters[key],
                  change: value => changeTableFilter(key, value) }))} />
            <DialogTrigger asChild>
              <button type="button" className="desk-tool" data-icon-only="" aria-label="列设置" title="列设置"><Columns3 size={16} /></button>
            </DialogTrigger>
            {visible && <HomeQuoteBatch key={currentOwner} owner={currentOwner} selected={selectedTasks}
              clear={() => setChecked([])} compact={preferences.compact} density={() => updateDesk({ compact: !preferences.compact })}
              reset={resetLayout} warnings={() => {
                warningTrigger.current = tableFrame.current?.closest("section")?.querySelector<HTMLButtonElement>('[aria-label="更多操作"]') ?? null;
                setWarningDialog(old => ({ open: true, session: old.session + 1 }));
              }} />}
          </>}
          {visibleExampleCount > 0 && <span className="queue-count">状态示例 {visibleExampleCount} 条</span>}
          {showScope && <Select className="home-todo-scope" label="待办范围" hideLabel value={scope}
            onValueChange={value => {
              setScope(value as TodoScope);
            }}
            options={filters.map(filter => ({
              value: filter.value,
              label: filter.value === "all" ? "全部处理人"
                : (technical && filter.value === "waiting" ? "其他负责人" : filter.label) +
                  " · " + groups[filter.value].filter(task => !isFinished(task)).length
            }))} />}
        </div>
      </div>
  );
  return (
    <section className="home-todo-panel arc-workbench-theme" aria-labelledby="home-todo-title"
      data-sales-desk={businessQueue ? (preferences.compact ? "compact" : "regular") : undefined}
      data-desk-batch={businessQueue && selectedTasks.length > 0 || undefined}>
      {cardHost && createPortal(<SalesHomeMetrics options={options.filter(option => !["all", "alert"].includes(option.value))}
        selected={activeCategory} onSelect={selectCategory} />, cardHost)}
      {businessQueue && headingHost && createPortal(<DeskSearch desk={summary?.desk} value={query} onChange={setQuery} />, headingHost)}
      <Dialog open={columnSettingsOpen} onOpenChange={setColumnSettingsOpen}>
        {headingHost && !businessQueue ? createPortal(heading, headingHost) : heading}
        {businessQueue && filterCount>0 && <DeskConditions state={preferences} update={updateDesk}
          fields={quickFilters.map(([key,name])=>({name,value:columnFilters[key],remove:()=>changeTableFilter(key,"")}))}
          count={projectView ? projectCount(filteredTasks) : filteredTasks.length} clear={clearFields}/>}
        {businessQueue && summary?.desk && visible && <DeskFeedback desk={summary.desk} hasRows={visibleTasks.length > 0}
          filtered={narrowed && !filterCount && !visibleTasks.length} clear={clearFilters} />}
        <Tooltip.Provider>
        <div className="home-todo-table" id="home-todo-table" ref={tableFrame}
          onClick={event => openTaskFromRow(event, previewTask ? setPreviewId : undefined)}
          onAuxClick={openTaskFromRow} data-todo-columns={!technical || undefined} data-todo-category={activeCategory}
          style={!technical ? { "--todo-table-width": configuredTableWidth + "px",
            "--desk-project-width": tableWidth ? tableWidth + "px" : undefined } as CSSProperties : undefined}>
          <SortableDataTable<WorkbenchTask>
            key={shipment ? "shipment" : businessQueue ? "desk-" + preset + (hiddenWait ? "-hidden" : "") : "todo"}
            rows={visibleTasks}
            groupRows={projectView ? rows => groupProjects(rows, openProjects, toggleProject, task =>
              task.deskSelection && rowAction(task).actionable ? resumeAddress(task) ?? task.stageHref : undefined,
              activeCategory === "all" && !filterCount && preferences.scope === "all" && !preferences.warnings) : undefined}
            rowKey="id"
            selectable={businessQueue}
            selectedKeys={checked}
            onSelectionChange={setChecked}
            selectionToolbar={businessQueue ? {
              allLabel: projectView ? "全选已展开的业务和单据" : "全选当前筛选结果", rowLabel: task => "选择 " + contractCode(task.docCode ?? task.id),
              onVisibleKeys: syncSelection
            } : undefined}
            columns={cells}
            caption={complaintQueue ? "客诉记录" : orderQueue ? category === "shipment" ? "待发货订单" : "待开票订单" : "待办事项"}
            emptyMessage={businessQueue && narrowed ? "未找到匹配的业务" : businessQueue && summary?.desk?.loading ? "" :
              emptyMessage !== "暂无待办" ? emptyMessage : activeCategory !== "all" ? "此分类暂无待办" : "当前范围暂无待办"}
            defaultSort={technical ? undefined : shipment ? shipmentSort : businessQueue ? deskSort : sort}
            onSortChange={technical ? undefined : shipment ? setShipmentSort : businessQueue ? value => updateDesk({ sort: value }) : setSort}
            getSortLabel={(label, direction) => label + (direction === "asc" ? "，当前升序" : direction === "desc" ? "，当前降序" : "，点击排序")}
          />
        </div>
        </Tooltip.Provider>
        {!technical && <DialogContent className="arc-workbench-theme home-todo-column-dialog" title="列设置" closeLabel="关闭">
          <TodoColumnSettings key={activeCategory} config={columnConfig} shipment={shipment} businessQueue={businessQueue}
            showQuoteReason={showQuoteReason} onCancel={() => setColumnSettingsOpen(false)}
            onApply={next => {
              saveColumns(next);
              setTableFilters({ tab: activeCategory, ...selectedFilters(next.shown) });
              setColumnSettingsOpen(false);
            }} />
        </DialogContent>}
      </Dialog>
      <Dialog open={warningDialog.open} onOpenChange={open => setWarningDialog(previous => ({ ...previous, open }))}>
        <HomeWarningRules key={warningDialog.session} onClose={() => setWarningDialog(previous => ({ ...previous, open: false }))}
          returnFocus={() => warningTrigger.current?.focus({ preventScroll: true })} />
      </Dialog>
      {previewTask && previewIndex >= 0 && <SalesPreview task={previewTask} index={previewIndex} total={rowOrder.length}
        move={step => setPreviewId(rowOrder[previewIndex + step] ?? previewId)} stage={shownStage(previewTask)}
        action={rowAction(previewTask).action} close={closePreview} width={preferences.width}
        owner={currentOwner} assignee={taskOwner(previewTask)} compact={preferences.compact}
        actionable={rowAction(previewTask).actionable} refresh={summary?.desk?.refreshQuote}
        saveWidth={width => updateDesk({ width })} handle={handlePreview} />}
      {progressTask?.flow && <TaskProgressDialog task={progressTask} flow={progressTask.flow} onClose={closeProgress} />}
      <p className="sr-only" role="status">{announcement}</p>
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string,
  setScope: (value: TodoScope) => void, setCategory: (value: string) => void, onLayout: () => void,
  supervisor = true, technical = false, cardHost?: HTMLElement) {
  const root = createRoot(host);
  const render = (items: WorkbenchTask[], visible: boolean, activeTaskId: string | null = null, scope: TodoScope = "all",
    category = "all", complaintsAvailable = false, technicalStatus = "", examples: WorkbenchTask[] = [],
    summary?: TodoSummary, headingHost?: HTMLElement | null) =>
    root.render(<HomeWorkbench key={currentOwner} tasks={items} examples={examples} summary={summary} cardHost={cardHost} headingHost={headingHost} currentOwner={currentOwner}
      visible={visible} activeTaskId={activeTaskId} scope={scope} category={category}
      supervisor={supervisor} technical={technical} technicalStatus={technicalStatus}
      complaintsAvailable={complaintsAvailable}
      setScope={setScope} setCategory={setCategory} onLayout={onLayout} />);
  render(tasks, false);
  return render;
}
