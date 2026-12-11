import { ArrowRight, Check, ChevronDown, Columns2, ListTodo, StickyNote, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./arc/button/button";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import "./home-workbench.css";

type WorkbenchTask = {
  id: string;
  docCode?: string;
  lineName?: string;
  version?: string;
  title: string;
  context: string;
  customer?: string;
  category: "询价" | "报价" | "审批" | "回款" | "技术" | "补件" | "客诉";
  activity?: string;
  isExample?: boolean;
  previewOnly?: boolean;
  flow?: { steps: string[]; current: number; completed: number } | null;
  label: string;
  tone?: string;
  assignee: string;
  owner?: string;
  updated?: string;
  updatedAt: number;
  date: string;
  next: string;
  stageHref: string;
  salesRecord?: boolean;
};

const noteWidths = { minimum: 150, initial: 192, maximum: 300 };
const dateColumnWidth = 126;
const ownerColumnWidth = 112;
const minFlowWidth = 238;
const completionTiming = { check: 160, hold: 600, collapse: 200 };

const filters = [
  { value: "all", label: "全部" },
  { value: "mine", label: "待我处理" },
  { value: "waiting", label: "等待协作" }
] as const;

type TodoScope = typeof filters[number]["value"];
const categories = [
  { value: "all", label: "全部事项" },
  { value: "approval", label: "待审批" },
  { value: "selection", label: "待选型" },
  { value: "revision", label: "待修改" },
  { value: "approved", label: "待发出" },
  { value: "followup", label: "待跟进" },
  { value: "complaint", label: "客诉处理" }
];
const salespersonCategories = categories.filter(option => option.value !== "approval");
const supervisorCategories = categories.filter(option => option.value !== "revision");
const technicalCategories = [
  categories[0],
  { value: "technical-task", label: "技术任务" },
  { value: "technical-order", label: "技术订单" }
];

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
        <p id="home-todo-progress-context"><span className="tabular">{task.docCode ?? task.id}</span> · {task.context}</p>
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
              {task.owner && <span className="home-todo-timeline-owner">{task.owner}</span>}
              {task.next && <p>{task.next}</p>}
            </details> : <div className="home-todo-timeline-entry">{heading}</div>}
          </li>;
        })}
      </ol>
    </div>
  </dialog>;
}

function TaskFlow({ task }: { task: WorkbenchTask }) {
  const reduced = useReducedMotion();
  const { flow } = task;
  if (!flow) return <div className="home-todo-flow">
    <strong className="home-todo-current" data-tone={task.tone}><span className="home-todo-mark" aria-hidden="true" />{task.label}</strong>
    <span className="home-todo-caption">{task.context}</span>
  </div>;

  const start = Math.max(0, flow.current - 1);
  return <div className="home-todo-flow">
    <ol className="home-todo-stages" aria-label="相邻流程节点">
      {flow.steps.slice(start, flow.current + 2).map((name, offset) => {
        const index = start + offset;
        const current = index === flow.current;
        const done = index < flow.completed;
        const state = current ? (done ? "finished" : "current") : (done ? "done" : "next");
        return <motion.li key={name} layout={reduced ? false : "position"} transition={{ duration: .18 }}
          data-state={state} data-tone={current && !done ? task.tone : undefined}
          aria-label={name + (done ? "，已完成" : current ? "，当前" : "，下一步")}
          aria-current={current && !done ? "step" : undefined}>
          <span className="home-todo-mark" aria-hidden="true">{done && <Check size={12} strokeWidth={2.25} />}</span>
          <span>{current ? (task.lineName ? task.label : (done ? "已" : "待") + name) : name}</span>
        </motion.li>;
      })}
    </ol>
    <span className="home-todo-caption tabular">{task.lineName ? <>{task.lineName} · </> : null}第 {flow.current + 1}/{flow.steps.length} 步
      <span className="home-todo-middot" aria-hidden="true">·</span>完成 <b>{Math.round(flow.completed / flow.steps.length * 100)}%</b>
    </span>
  </div>;
}

function HomeWorkbench({ tasks, examples, currentOwner, visible, activeTaskId, scope, category, supervisor, technical, technicalStatus,
  complaintsAvailable, setScope, setCategory, onLayout }: {
  tasks: WorkbenchTask[];
  examples: WorkbenchTask[];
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
  const [notesOpen, setNotesOpen] = useState(false);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [progressId, setProgressId] = useState<string | null>(null);
  const progressTask = tasks.find(task => task.id === progressId);
  const [noteWidth, setNoteWidth] = useState(noteWidths.initial);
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

  useLayoutEffect(() => {
    const frame = tableFrame.current;
    if (!frame) return;
    const measure = () => setTableWidth(frame.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const titleWidth = Math.min(244, Math.max(164, Math.round(tableWidth * .27)));
  const extraSpace = tableWidth - titleWidth - minFlowWidth - dateColumnWidth;
  const showOwnerColumn = extraSpace >= ownerColumnWidth + (notesOpen ? noteWidths.minimum : 0);
  const trailingColumnsWidth = dateColumnWidth + (showOwnerColumn ? ownerColumnWidth : 0);
  const maximumNoteWidth = Math.min(noteWidths.maximum, tableWidth - titleWidth - minFlowWidth - trailingColumnsWidth);
  const showNoteColumn = notesOpen && tableWidth > 620 && maximumNoteWidth >= noteWidths.minimum;
  const visibleNoteWidth = Math.min(noteWidth, maximumNoteWidth);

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
  const groups = {
    all: listedTasks,
    mine: listedTasks.filter(task => task.assignee === currentOwner),
    waiting: listedTasks.filter(task => task.assignee !== currentOwner)
  };

  const availableCategories = technical ? technicalCategories : supervisor ? supervisorCategories : salespersonCategories;
  const activeCategory = availableCategories.some(option => option.value === category) ? category : "all";
  const activeScope = technical && !supervisor ? "all" : scope;
  const tasksForCategory = (value: string) => value === "all" ? groups[activeScope] : groups[activeScope].filter(task => task.activity === value);
  const visibleTasks = tasksForCategory(activeCategory);
  const visibleExampleCount = visibleTasks.filter(task => examples.includes(task)).length;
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
          ?? frame.closest("section")?.querySelector<HTMLButtonElement>(".home-todo-notes-toggle"))?.focus({ preventScroll: true });
      }
      dismiss();
    }, completionTiming.hold + (reduced ? 0 : completionTiming.check));
    return () => {
      active = false;
      window.clearTimeout(timer);
      animations.forEach(animation => animation.cancel());
    };
  }, [visible, finishedKey, finished, scope, category, reduced]);

  function toggleNotes() {
    setNotesOpen(open => !open);
    setActiveNote(null);
  }

  function showTaskNote(id: string) {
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
      key: "id", label: "单号 / 客户", width: titleWidth,
      render: (_, task) => (
        <div className="home-todo-item">
          <div className="home-todo-item-heading">
            <div className="home-todo-identity">
              <span className="home-todo-order-line">
                <span className="home-todo-number">{task.docCode ?? task.id}</span>
                {task.version && <span className="home-todo-version tabular">{task.version}</span>}
                <span className="home-todo-type" data-type={task.category}>{technical
                  ? (task.activity === "technical-task" ? "任务" : "订单") : task.category}</span>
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
              aria-label={"查看" + task.title + "的备注"}
              title="查看备注"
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
      key: "label", label: "当前环节", width: Math.max(minFlowWidth, tableWidth - titleWidth - trailingColumnsWidth - (showNoteColumn ? visibleNoteWidth : 0)), sortable: false,
      render: (_, task) => <TaskFlow task={task} />
    },
    {
      key: "updatedAt", label: technical ? "记录时间" : "最近更新", width: dateColumnWidth,
      render: (_, task) => {
        const finished = isFinished(task);
        const actionable = task.assignee === currentOwner && !finished && !task.previewOnly;
        const complaint = task.activity === "complaint";
        const opensQuote = task.salesRecord && (task.activity === "revision" || task.isExample);
        const action = technical ? (task.activity === "technical-task" ? "查看任务" : "查看订单")
          : complaint ? "查看客诉" : finished ? "查看回执" : actionable ? "去办理" : opensQuote ? "查看报价" : "看进度";
        const preview = !finished && !actionable && !opensQuote && task.salesRecord && task.flow;
        const itemLabel = task.lineName ?? task.version;
        const actionLabel = (task.docCode ?? task.id) + "，" + (itemLabel ? itemLabel + "，" : "") + action + "，" + task.label;
        return <div className="home-todo-row-end">
          {preview ? <button type="button" className="home-todo-open" data-task-id={task.id}
            aria-label={actionLabel} aria-haspopup="dialog" onKeyDown={focusAdjacentTask}
            onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              setProgressId(task.id);
            }}>
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </button> : <a
            className="home-todo-open" href={task.stageHref} data-task-id={task.id}
            data-finished={finished || undefined} data-actionable={actionable || undefined}
            aria-controls={technical || task.salesRecord || complaint ? undefined : "home-task-panel"} aria-current={task.id === activeTaskId ? "true" : undefined}
            aria-label={actionLabel}
            title={task.label + " · " + task.context}
            onKeyDown={focusAdjacentTask}
          >
            {action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" />
          </a>}
          <time className="home-todo-date tabular" dateTime={task.updated}>{task.date}</time>
        </div>;
      }
    }
  ];
  if (showOwnerColumn) {
    columns.splice(2, 0, {
      key: "owner", label: "处理人", width: ownerColumnWidth, sortable: false,
      render: (_, task) => <span className="home-todo-owner">{task.owner || "—"}</span>
    });
  }
  if (showNoteColumn) {
    columns.splice(1, 0, { key: "next", label: "备注", width: visibleNoteWidth, sortable: false, render: (_, task) => note(task) });
  }
  const cells = columns.map(column => ({
    ...column,
    render: (value: unknown, task: WorkbenchTask) => <div className="home-todo-cell">{column.render!(value, task)}</div>
  }));

  return (
    <section className="home-todo-panel arc-workbench-theme" aria-labelledby="home-todo-title">
      <header className="home-todo-heading">
        <h2 id="home-todo-title" tabIndex={-1}><span className="home-todo-heading-icon" aria-hidden="true"><ListTodo size={18} strokeWidth={1.8} /></span>我的待办</h2>
        <div className="home-todo-category-bar">
          <SegmentedControl variant="workbench" label="待办分类"
            options={availableCategories.map(option => {
              const count = tasksForCategory(option.value).filter(task => !isFinished(task)).length;
              const unavailable = option.value === "complaint" && !complaintsAvailable
                ? "客诉数据待接入" : option.value === "technical-order" ? technicalStatus : "";
              return {
                ...option,
                title: unavailable || undefined,
                accessory: <span className="nodo-segment-count tabular">{unavailable && !count ? "—" : count}</span>
              };
            })}
            value={activeCategory} onValueChange={value => {
              setCategory(value);
              setActiveNote(null);
            }}
          />
        </div>
        <div className="home-todo-controls">
          {visibleExampleCount > 0 && <span className="queue-count">状态示例 {visibleExampleCount} 条</span>}
          {(!technical || supervisor) && <Select className="home-todo-scope" label="待办范围" hideLabel value={scope}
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
          <Button
            className="home-todo-notes-toggle"
            variant="secondary"
            size="sm"
            type="button"
            aria-expanded={notesOpen}
            aria-controls="home-todo-table"
            onClick={toggleNotes}
          >
            <Columns2 size={14} aria-hidden="true" />
            <span>{notesOpen ? "收起备注" : "展开备注"}</span>
          </Button>
        </div>
      </header>
      <div className="home-todo-table" id="home-todo-table" ref={tableFrame} onClick={openTaskFromRow} onAuxClick={openTaskFromRow}>
        <SortableDataTable
          rows={visibleTasks}
          rowKey="id"
          columns={cells}
          caption="待办事项"
          emptyMessage={activeCategory === "technical-task" ? "暂无待处理技术任务" :
            technicalStatus || (activeCategory === "complaint" ? (complaintsAvailable ? "暂无待处理客诉" : "客诉数据待接入") : "暂无待办")}
          defaultSort={{ key: "updatedAt", direction: "desc" }}
        />
        {showNoteColumn && (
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
      </div>
      {progressTask?.flow && <TaskProgressDialog task={progressTask} flow={progressTask.flow} onClose={closeProgress} />}
      <p className="sr-only" role="status">{announcement}</p>
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string,
  setScope: (value: TodoScope) => void, setCategory: (value: string) => void, onLayout: () => void,
  supervisor = true, technical = false) {
  const root = createRoot(host);
  const render = (items: WorkbenchTask[], visible: boolean, activeTaskId: string | null = null, scope: TodoScope = "all",
    category = "all", complaintsAvailable = false, technicalStatus = "", examples: WorkbenchTask[] = []) =>
    root.render(<HomeWorkbench tasks={items} examples={examples} currentOwner={currentOwner} visible={visible} activeTaskId={activeTaskId}
      scope={scope} category={category} supervisor={supervisor} technical={technical} technicalStatus={technicalStatus}
      complaintsAvailable={complaintsAvailable}
      setScope={setScope} setCategory={setCategory} onLayout={onLayout} />);
  render(tasks, false);
  return render;
}
