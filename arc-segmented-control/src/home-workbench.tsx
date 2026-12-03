import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Badge } from "./arc/badge/badge";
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
  href: string;
  action: string;
};

const tones = { green: "success", blue: "info", amber: "warning" } as const;

const columns: DataColumn<WorkbenchTask>[] = [
  {
    key: "title", label: "事项", width: "47%",
    render: (_, task) => (
      <div className="home-todo-item">
        <a className="home-todo-title" href={task.href} title={task.title}>{task.title}</a>
        <span className="home-todo-context" title={task.context}>{task.context}</span>
      </div>
    )
  },
  {
    key: "label", label: "当前环节", width: "18%", sortable: false,
    render: (_, task) => <Badge size="sm" tone={tones[task.tone]}>{task.label}</Badge>
  },
  {
    key: "updated", label: "最近更新", width: "16%",
    render: (_, task) => <time className="home-todo-date tabular" dateTime={task.updated}>{task.date}</time>
  },
  {
    key: "href", label: "打开原单", width: "19%", sortable: false,
    render: (_, task) => (
      <a className="home-todo-open" href={task.href} aria-label={task.action + " " + task.title}>
        {task.action}
        <ChevronRight size={13} aria-hidden="true" />
      </a>
    )
  }
];

const filters = [
  { value: "all", label: "全部" },
  { value: "mine", label: "待我处理" },
  { value: "waiting", label: "等待协作" }
] as const;

type TodoScope = typeof filters[number]["value"];

function HomeWorkbench({ tasks, currentOwner }: { tasks: WorkbenchTask[]; currentOwner: string }) {
  const [scope, setScope] = useState<TodoScope>("all");
  const groups = {
    all: tasks,
    mine: tasks.filter(task => task.assignee === currentOwner),
    waiting: tasks.filter(task => task.assignee !== currentOwner)
  };

  return (
    <section className="home-todo-panel arc-workbench-theme" aria-labelledby="home-todo-title">
      <header className="home-todo-heading">
        <h2 id="home-todo-title">我的待办</h2>
        <SegmentedControl
          className="home-todo-filters"
          label="待办范围"
          options={filters.map(filter => ({
            ...filter,
            accessory: <span className="home-todo-count tabular">{groups[filter.value].length}</span>
          }))}
          value={scope}
          onValueChange={value => setScope(value as TodoScope)}
        />
      </header>
      <div className="home-todo-table">
        <SortableDataTable
          rows={groups[scope]}
          rowKey="id"
          columns={columns}
          caption="待办事项"
          emptyMessage="暂无待办"
          defaultSort={{ key: "updated", direction: "desc" }}
        />
      </div>
    </section>
  );
}

export function mountHomeWorkbench(host: HTMLElement, tasks: WorkbenchTask[], currentOwner: string) {
  createRoot(host).render(<HomeWorkbench tasks={tasks} currentOwner={currentOwner} />);
}
