import { ArrowRight, Check, ChevronDown, Columns2, ListTodo, StickyNote, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import "./home-workbench.css";

type ProgressStep = {
  name: string;
  state: "done" | "current" | "next";
  status?: string;
  date?: string;
  updated?: string;
  note?: string;
  stages?: string[];
};

type WorkbenchTask = {
  id: string;
  title: string;
  context: string;
  customer?: string;
  category: "报价" | "审批" | "回款" | "技术" | "补件" | "订单";
  todoKinds: Exclude<TodoScope, "all">[];
  flow?: { steps: string[]; current: number; completed: number } | null;
  label: string;
  assignee: string;
  owner?: string;
  updated: string;
  updatedAt: number;
  date: string;
  next: string;
  progress: ProgressStep[];
  stageHref: string;
  actionHref: string;
};

const noteWidths = { minimum: 150, initial: 192, maximum: 300 };
const dateColumnWidth = 126;
const ownerColumnWidth = 112;
const minFlowWidth = 238;
const completionTiming = { check: 160, hold: 600, collapse: 200 };

const filters = [
  { value: "all", label: "全部", empty: "暂无待办" },
  { value: "followup", label: "待跟进", empty: "暂无需要跟进的流转异常或超时未回复报价" },
  { value: "approval", label: "待审批", empty: "暂无待销售主管审核的报价" },
  { value: "delivery", label: "待交付", empty: "暂无逾期且仍在内部流转的订单" },
  { value: "invoice", label: "待开票", empty: "暂无已签收、已履约且待开票的订单" },
  { value: "after-sales", label: "售后处理", empty: "暂无记录中的待处理产品问题" }
] as const;

type TodoScope = typeof filters[number]["value"];

function isFinished(task: WorkbenchTask) {
  return !!task.flow && task.flow.completed === task.flow.steps.length;
}

function completionKey(task: WorkbenchTask) {
  return task.id + ":" + task.updated;
}

function openTaskFromRow(event: MouseEvent<HTMLDivElement>, openPreview: (href: string) => boolean, openProgress: (id: string) => void) {
  const target = event.target;
  if (!(target instanceof Element) || event.defaultPrevented || event.button > 1 || event.altKey ||
      target.closest("a, button, input, select, textarea, summary, [role=separator], [contenteditable=true]") ||
      window.getSelection()?.isCollapsed === false) return;
  const trigger = target.closest("tbody tr")?.querySelector<HTMLElement>("[data-task-id]");
  if (!trigger) return;
  if (trigger.dataset.progress !== undefined) {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      trigger.focus({ preventScroll: true });
      openProgress(trigger.dataset.taskId!);
    }
    return;
  }
  const href = trigger.dataset.previewHref!;
  if (event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey) {
    event.preventDefault();
    window.open(href, "_blank", "noopener");
  } else {
    if (!openPreview(href)) window.location.assign(href);
  }
}

function focusAdjacentTask(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const row = event.currentTarget.closest("tr");
  const adjacent = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
  const link = adjacent?.querySelector<HTMLElement>("[data-task-id]");
  if (!link) return;
  event.preventDefault();
  link.focus();
}

const progressLabels = { done: "已完成", current: "当前环节", next: "待流转" } as const;

function TaskProgressDialog({ task, onClose }: { task: WorkbenchTask; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="home-todo-progress-dialog" ref={dialog} aria-labelledby="home-todo-progress-title" onClose={onClose}>
    <header className="form-heading home-todo-progress-heading">
      <div>
        <h2 id="home-todo-progress-title">{task.category === "报价" || task.category === "审批" ? "报价进度" : "订单流转"}</h2>
        <p><span className="tabular">{task.id}</span><span aria-hidden="true"> · </span>{task.context}</p>
      </div>
      <button className="button ghost icon-button" type="button" autoFocus aria-label="关闭进度" onClick={() => dialog.current?.close()}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <div className="home-todo-progress-scroll">
      {task.progress.length ? <ol className="home-todo-timeline" aria-label="流转环节">
        {task.progress.map(step => {
          const heading = <span className="home-todo-timeline-heading">
            <strong>{step.name}</strong>
            <span className="home-todo-timeline-status">{step.status || progressLabels[step.state]}</span>
            {step.date && <time className="tabular" dateTime={step.updated}>{step.date}</time>}
          </span>;
          return <li key={step.name} data-state={step.state} aria-current={step.state === "current" ? "step" : undefined}>
            <span className="home-todo-timeline-marker" aria-hidden="true">{step.state === "done" && <Check size={15} strokeWidth={2} />}</span>
            {step.note || step.stages ? <details className="home-todo-timeline-entry" open={step.state === "current"}>
              <summary>{heading}<ChevronDown size={15} aria-hidden="true" /></summary>
              {step.state === "current" && task.owner && <span className="home-todo-timeline-owner">{task.owner}</span>}
              {step.note && <p>{step.note}</p>}
              {step.stages && <ol className="home-todo-timeline-stages" aria-label="生产工序">
                {step.stages.map(stage => <li key={stage}>{stage}</li>)}
              </ol>}
            </details> : <div className="home-todo-timeline-entry">{heading}</div>}
          </li>;
        })}
      </ol> : <p className="home-todo-timeline-empty">暂无可查看的流转记录。</p>}
    </div>
  </dialog>;
}

function TaskFlow({ task }: { task: WorkbenchTask }) {
  const reduced = useReducedMotion();
  const { flow } = task;
  if (!flow) return <div className="home-todo-flow">
    <strong className="home-todo-current"><span className="home-todo-mark" aria-hidden="true" />{task.label}</strong>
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
          data-state={state} aria-label={name + (done ? "，已完成" : current ? "，当前" : "，下一步")}
          aria-current={current && !done ? "step" : undefined}>
          <span className="home-todo-mark" aria-hidden="true">{done && <Check size={12} strokeWidth={2.25} />}</span>
          <span>{current ? (done ? "已" : "待") + name : name}</span>
        </motion.li>;
      })}
    </ol>
    <span className="home-todo-caption tabular">第 {flow.current + 1}/{flow.steps.length} 步
      <span className="home-todo-middot" aria-hidden="true">·</span>完成 <b>{Math.round(flow.completed / flow.steps.length * 100)}%</b>
    </span>
  </div>;
}

function HomeWorkbench({ tasks, currentOwner, visible, activeTaskId, openPreview }: {
  tasks: WorkbenchTask[];
  currentOwner: string;
  visible: boolean;
  activeTaskId: string | null;
  openPreview: (href: string) => boolean;
}) {
  const [scope, setScope] = useState<TodoScope>("all");
  const [notesOpen, setNotesOpen] = useState(false);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [progressId, setProgressId] = useState<string | null>(null);
  const progressTask = tasks.find(task => task.id === progressId);
  const [noteWidth, setNoteWidth] = useState(noteWidths.initial);
  const [tableWidth, setTableWidth] = useState(0);
  const tableFrame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; width: number } | null>(null);
  // Previously dispatched versions are already outside the inbox on a fresh visit.
  const [acknowledged, setAcknowledged] = useState(() => new Set(tasks.filter(isFinished).map(completionKey)));
  const reduced = useReducedMotion();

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

  const pending = tasks.filter(task => !isFinished(task) || !acknowledged.has(completionKey(task)));
  const inScope = (value: TodoScope) => value === "all" ? pending : pending.filter(task => task.todoKinds.includes(value));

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
  }, [visible, finishedKey, finished, scope, reduced]);

  function toggleNotes() {
    setNotesOpen(open => !open);
    setActiveNote(null);
  }

  function showTaskNote(id: string) {
    setActiveNote(id);
    setNotesOpen(true);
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
                <span className="home-todo-number">{task.id}</span>
                <span className="home-todo-type" data-type={task.category}>{task.category}</span>
              </span>
              <span className="home-todo-context">{task.customer || "客户待补录"}</span>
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
      key: "updatedAt", label: "最近更新", width: dateColumnWidth,
      render: (_, task) => {
        const finished = isFinished(task);
        const actionable = task.assignee === currentOwner && !finished;
        const action = finished ? "查看回执" : actionable ? "去办理" : "看进度";
        const triggerProps = {
          className: "home-todo-open",
          "data-task-id": task.id,
          "aria-current": task.id === activeTaskId ? true : undefined,
          "aria-label": task.id + "，" + action + "，" + task.label,
          title: task.label + " · " + task.context,
          onKeyDown: focusAdjacentTask
        };
        const content = <>{action}<ArrowRight size={13} strokeWidth={1.9} aria-hidden="true" /></>;
        return <div className="home-todo-row-end">
          {actionable || finished
            ? <a {...triggerProps} href={actionable ? task.actionHref : task.stageHref}
                data-finished={finished || undefined} data-actionable={actionable || undefined}
                data-preview-href={task.stageHref} aria-controls={finished ? "home-task-panel" : undefined}>{content}</a>
            : <button {...triggerProps} type="button" aria-haspopup="dialog" data-progress=""
                onClick={() => setProgressId(task.id)}>{content}</button>}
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
        <h2 id="home-todo-title"><span className="home-todo-heading-icon" aria-hidden="true"><ListTodo size={18} strokeWidth={1.8} /></span>我的待办</h2>
        <div className="home-todo-controls">
          <SegmentedControl
            className="home-todo-filters"
            label="待办分类"
            options={filters.map(filter => ({
              ...filter,
              accessory: <span className="home-todo-count tabular">{inScope(filter.value).length}</span>
            }))}
            value={scope}
            onValueChange={value => {
              setScope(value as TodoScope);
              setActiveNote(null);
            }}
          />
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
      <div className="home-todo-table" id="home-todo-table" ref={tableFrame}
        onClick={event => openTaskFromRow(event, openPreview, setProgressId)}
        onAuxClick={event => openTaskFromRow(event, openPreview, setProgressId)}>
        <SortableDataTable
          rows={inScope(scope)}
          rowKey="id"
          columns={cells}
          caption="待办事项"
          emptyMessage={filters.find(filter => filter.value === scope)?.empty ?? "暂无待办"}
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
      {progressTask && <TaskProgressDialog task={progressTask} onClose={() => setProgressId(null)} />}
      <p className="sr-only" role="status">{announcement}</p>
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string, openPreview: (href: string) => boolean) {
  const root = createRoot(host);
  const render = (items: WorkbenchTask[], visible: boolean, activeTaskId: string | null = null) =>
    root.render(<HomeWorkbench tasks={items} currentOwner={currentOwner} visible={visible} activeTaskId={activeTaskId} openPreview={openPreview} />);
  render(tasks, false);
  return render;
}
