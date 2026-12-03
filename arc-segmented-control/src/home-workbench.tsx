import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Archive, ArrowRight, Clock3, Trash2 } from "lucide-react";
// Official Arc registry source. Workbench content and callbacks use the public row API.
import { SwipeActions, SwipeActionsRow, type SwipeAction } from "./arc/swipe-actions/swipe-actions";
import "./home-workbench.css";

interface WorkbenchTask {
  id: string;
  title: string;
  context: string;
  module: string;
  label: string;
  tone: "green" | "blue" | "amber";
  owner: string;
  updated: string;
  date: string;
  next: string;
  handoff: string;
  from: string;
  source: string;
  sourceContext?: string;
  href: string;
  action: string;
}

const inboxActions = {
  archive: { label: "归档", past: "已归档", icon: Archive, tone: "accent" },
  snooze: { label: "稍后处理", past: "已推迟处理", icon: Clock3, tone: "neutral" },
  remove: { label: "移出待办", past: "已移出待办", icon: Trash2, tone: "danger" }
} as const;

interface InboxState {
  hiddenIds: ReadonlySet<string>;
  lastAction?: { id: string; message: string };
}

function TaskDetail({ task }: { task: WorkbenchTask }) {
  const detailPane = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    detailPane.current?.scrollTo(0, 0);
  }, [task.id]);

  return (
    <article ref={detailPane} id="home-task-detail" className="home-task-detail" aria-labelledby="home-task-detail-title">
      <div className="home-task-detail-sheet">
        <div className="home-task-detail-content" key={task.id}>
          <header className="home-task-detail-header">
            <div className="home-task-detail-meta">
              <span>{task.module}</span>
              <span className={"status " + task.tone}>{task.label}</span>
            </div>
            <h2 id="home-task-detail-title">{task.title}</h2>
            <p>{task.context}</p>
          </header>
          <dl className="home-task-facts">
            <div>
              <dt>当前处理</dt>
              <dd>{task.owner}</dd>
            </div>
            <div>
              <dt>最近更新</dt>
              <dd><time className="tabular" dateTime={task.updated}>{task.date}</time></dd>
            </div>
          </dl>
          <div className="home-task-detail-sections">
            <section className="home-task-next">
              <h3>下一步</h3>
              <p>{task.next}</p>
            </section>
            <section>
              <h3>最近交接</h3>
              <p>{task.handoff}<span className="home-task-handoff-from">{task.from}</span></p>
            </section>
          </div>
          <footer className="home-task-source">
            <div>
              <span>原单</span>
              <strong className="tabular">{task.source}</strong>
              {task.sourceContext && <span>{task.sourceContext}</span>}
            </div>
            <a href={task.href}>
              {task.action}
              <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
            </a>
          </footer>
        </div>
      </div>
    </article>
  );
}

function HomeWorkbench({ tasks }: { tasks: WorkbenchTask[] }) {
  const [selectedId, setSelectedId] = useState(tasks[0]?.id);
  const [inbox, setInbox] = useState<InboxState>(() => ({ hiddenIds: new Set() }));
  const isVisible = (task: WorkbenchTask) => !inbox.hiddenIds.has(task.id);
  const visibleTasks = tasks.filter(isVisible);
  const selectedIndex = Math.max(0, tasks.findIndex(task => task.id === selectedId));
  const selected = tasks.slice(selectedIndex).find(isVisible) ?? visibleTasks.at(-1);

  function actionFor(task: WorkbenchTask, kind: keyof typeof inboxActions): SwipeAction {
    const { label, past, icon: Icon, tone } = inboxActions[kind];
    return {
      label,
      tone,
      icon: <Icon strokeWidth={1.75} />,
      onSelect: () => setInbox(current => ({
        hiddenIds: new Set(current.hiddenIds).add(task.id),
        lastAction: { id: task.id, message: past + "「" + task.title + "」" }
      }))
    };
  }

  function undoInboxAction() {
    setInbox(current => {
      if (!current.lastAction) return current;
      const hiddenIds = new Set(current.hiddenIds);
      hiddenIds.delete(current.lastAction.id);
      return { hiddenIds };
    });
  }

  return (
    <div className="home-task-layout">
      <section className="home-task-list" aria-labelledby="home-task-list-title">
        <header className="home-task-list-header">
          <h1 id="home-task-list-title">待办</h1>
          <span className="tabular">{visibleTasks.length} 条</span>
        </header>
        <SwipeActions className="home-task-swipe arc-workbench-theme" label="待办事项">
          {visibleTasks.map(task => {
            const isSelected = task.id === selected?.id;
            const titleId = "home-task-title-" + task.id;
            const contextId = "home-task-context-" + task.id;
            const labelId = "home-task-status-" + task.id;

            return (
              <SwipeActionsRow
                key={task.id}
                label={task.title}
                className={isSelected ? "home-task-swipe-selected" : undefined}
                leading={[actionFor(task, "archive")]}
                trailing={[actionFor(task, "snooze"), actionFor(task, "remove")]}
              >
                <button
                  className="home-task"
                  type="button"
                  aria-labelledby={titleId}
                  aria-describedby={contextId + " " + labelId}
                  aria-pressed={isSelected}
                  aria-controls="home-task-detail"
                  onClick={() => setSelectedId(task.id)}
                >
                  <span className="home-task-avatar" data-tone={task.tone} aria-hidden="true" />
                  <span className="home-task-copy">
                    <span className="home-task-meta">
                      <span className="home-task-owner">{task.owner}</span>
                      <span id={labelId} className={"status " + task.tone}>{task.label}</span>
                      <time className="tabular" dateTime={task.updated}>{task.date}</time>
                    </span>
                    <strong className="home-task-title" id={titleId}>{task.title}</strong>
                    <span className="home-task-context" id={contextId}>{task.context}</span>
                  </span>
                </button>
              </SwipeActionsRow>
            );
          })}
        </SwipeActions>
        {visibleTasks.length === 0 && <p className="queue-empty">暂无待办</p>}
        {inbox.lastAction && (
          <div className="home-task-notice">
            <span role="status">{inbox.lastAction.message}</span>
            <button type="button" onClick={undoInboxAction}>撤销</button>
          </div>
        )}
      </section>
      {selected ? (
        <>
          <TaskDetail task={selected} />
          <p className="sr-only" role="status">当前详情：{selected.title}</p>
        </>
      ) : (
        <article id="home-task-detail" className="home-task-detail" aria-label="待办详情">
          <div className="home-task-detail-sheet"><p className="queue-empty">暂无待办详情</p></div>
        </article>
      )}
    </div>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[]) {
  createRoot(host).render(<HomeWorkbench tasks={tasks} />);
}
