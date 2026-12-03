import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, DraftingCompass, FileText } from "lucide-react";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "./shadcn/item";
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
  const selected = tasks.find(task => task.id === selectedId) ?? tasks[0];

  if (!selected) return <p className="queue-empty">暂无待办</p>;

  return (
    <div className="home-task-layout">
      <section className="home-task-list" aria-labelledby="home-task-list-title">
        <header className="home-task-list-header">
          <h1 id="home-task-list-title">待办</h1>
          <span className="tabular">{tasks.length} 条</span>
        </header>
        <ItemGroup className="home-task-rows" aria-label="待办事项">
          {tasks.map(task => {
            const isSelected = task.id === selected.id;
            const TaskIcon = task.module === "技术任务" ? DraftingCompass : FileText;
            const titleId = "home-task-title-" + task.id;
            const contextId = "home-task-context-" + task.id;
            const labelId = "home-task-status-" + task.id;

            return (
              <div role="listitem" key={task.id}>
                <Item
                  className="home-task"
                  render={<button type="button" />}
                  size="sm"
                  variant={isSelected ? "muted" : "default"}
                  aria-labelledby={titleId}
                  aria-describedby={contextId + " " + labelId}
                  aria-pressed={isSelected}
                  aria-controls="home-task-detail"
                  onClick={() => setSelectedId(task.id)}
                >
                  <ItemMedia aria-hidden="true">
                    <TaskIcon size={16} strokeWidth={1.65} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle id={titleId}>{task.title}</ItemTitle>
                    <ItemDescription id={contextId}>{task.context}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <time className="tabular" dateTime={task.updated}>{task.date}</time>
                    <span id={labelId} className={"status " + task.tone}>{task.label}</span>
                  </ItemActions>
                </Item>
              </div>
            );
          })}
        </ItemGroup>
      </section>
      <TaskDetail task={selected} />
      <p className="sr-only" role="status">当前详情：{selected.title}</p>
    </div>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[]) {
  createRoot(host).render(<HomeWorkbench tasks={tasks} />);
}
