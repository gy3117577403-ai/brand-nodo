import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Archive, Clock3, Trash2 } from "lucide-react";
// Official Arc registry source. Workbench content and callbacks use the public row API.
import { SwipeActions, SwipeActionsRow, type SwipeAction } from "./arc/swipe-actions/swipe-actions";
import "./home-workbench.css";

interface WorkbenchTask {
  id: string;
  title: string;
  context: string;
  label: string;
  tone: "green" | "blue" | "amber";
  owner: string;
  updated: string;
  date: string;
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
                onClick={() => setSelectedId(task.id)}
              >
                <span className="home-task-avatar" data-tone={task.tone} aria-hidden="true" />
                <span className="home-task-copy">
                  <strong className="home-task-title" id={titleId} title={task.title}>{task.title}</strong>
                  <span id={labelId} className={"status " + task.tone}>{task.label}</span>
                  <span className="home-task-summary" id={contextId} title={task.context + " · " + task.owner}>
                    <span className="home-task-context">{task.context}</span>
                    <span className="home-task-owner">{task.owner}</span>
                  </span>
                  <time className="tabular" dateTime={task.updated}>{task.date}</time>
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
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[]) {
  createRoot(host).render(<HomeWorkbench tasks={tasks} />);
}
