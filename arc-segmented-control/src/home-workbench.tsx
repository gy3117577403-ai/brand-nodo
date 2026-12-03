import { ChevronRight, Columns2, StickyNote } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Badge } from "./arc/badge/badge";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { SortableDataTable, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import "./home-workbench.css";

type WorkbenchTask = {
  id: string;
  title: string;
  context: string;
  label: string;
  tone: "green" | "blue" | "amber";
  assignee: string;
  updated: string;
  date: string;
  next: string;
  href: string;
  action: string;
};

const tones = { green: "success", blue: "info", amber: "warning" } as const;

const noteWidths = { minimum: 150, initial: 192, maximum: 300 };
const statusColumnWidth = 120;
const dateColumnWidth = 126;
const sourceColumnMinWidth = 108;

const filters = [
  { value: "all", label: "全部" },
  { value: "mine", label: "待我处理" },
  { value: "waiting", label: "等待协作" }
] as const;

type TodoScope = typeof filters[number]["value"];

function HomeWorkbench({ tasks, currentOwner }: { tasks: WorkbenchTask[]; currentOwner: string }) {
  const [scope, setScope] = useState<TodoScope>("all");
  const [notesOpen, setNotesOpen] = useState(false);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [noteWidth, setNoteWidth] = useState(noteWidths.initial);
  const [tableWidth, setTableWidth] = useState(0);
  const tableFrame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const frame = tableFrame.current;
    if (!frame) return;
    const measure = () => setTableWidth(frame.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const titleWidth = Math.min(310, Math.round(tableWidth * .32));
  const remainingWidth = tableWidth - titleWidth - statusColumnWidth - dateColumnWidth;
  const maximumNoteWidth = Math.min(noteWidths.maximum, remainingWidth - sourceColumnMinWidth);
  const showNoteColumn = notesOpen && maximumNoteWidth >= noteWidths.minimum;
  const visibleNoteWidth = Math.min(noteWidth, maximumNoteWidth);

  const groups = {
    all: tasks,
    mine: tasks.filter(task => task.assignee === currentOwner),
    waiting: tasks.filter(task => task.assignee !== currentOwner)
  };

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
      key: "title", label: "事项", width: showNoteColumn ? titleWidth : "42%",
      render: (_, task) => (
        <div className="home-todo-item">
          <div className="home-todo-item-heading">
            <a className="home-todo-title" href={task.href} title={task.title}>{task.title}</a>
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
          <span className="home-todo-context" title={task.context}>{task.context}</span>
          {notesOpen && !showNoteColumn && note(task, true)}
        </div>
      )
    },
    {
      key: "label", label: "当前环节", width: showNoteColumn ? statusColumnWidth : "21%", sortable: false,
      render: (_, task) => <Badge className="home-todo-status" size="sm" tone={tones[task.tone]} dot>{task.label}</Badge>
    },
    {
      key: "updated", label: "最近更新", width: showNoteColumn ? dateColumnWidth : "19%",
      render: (_, task) => <time className="home-todo-date tabular" dateTime={task.updated}>{task.date}</time>
    },
    {
      key: "href", label: "原单", width: showNoteColumn ? remainingWidth - visibleNoteWidth : "18%", sortable: false,
      render: (_, task) => (
        <a className="home-todo-open tabular" href={task.href} title={task.action} aria-label={task.action + " " + task.title}>
          {task.id}
          <ChevronRight size={13} aria-hidden="true" />
        </a>
      )
    }
  ];
  if (showNoteColumn) {
    columns.splice(1, 0, { key: "next", label: "备注", width: visibleNoteWidth, sortable: false, render: (_, task) => note(task) });
  }

  return (
    <section className="home-todo-panel arc-workbench-theme" aria-labelledby="home-todo-title">
      <header className="home-todo-heading">
        <h2 id="home-todo-title">我的待办</h2>
        <div className="home-todo-controls">
          <SegmentedControl
            className="home-todo-filters"
            label="待办范围"
            options={filters.map(filter => ({
              ...filter,
              accessory: <span className="home-todo-count tabular">{groups[filter.value].length}</span>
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
      <div className="home-todo-table" id="home-todo-table" ref={tableFrame}>
        <SortableDataTable
          rows={groups[scope]}
          rowKey="id"
          columns={columns}
          caption="待办事项"
          emptyMessage="暂无待办"
          defaultSort={{ key: "updated", direction: "desc" }}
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
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string) {
  createRoot(host).render(<HomeWorkbench tasks={tasks} currentOwner={currentOwner} />);
}
