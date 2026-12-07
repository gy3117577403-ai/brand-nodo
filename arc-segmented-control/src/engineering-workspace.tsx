import { ArrowUpRight, Box, ClipboardList, FileSearch } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import "./engineering-workspace.css";

const taskStatuses = [
  { value: "pending", label: "待接收" },
  { value: "working", label: "处理中" },
  { value: "supplement", label: "待补资料" },
  { value: "done", label: "已完成" }
];

function EngineeringTasks({ status, onStatusChange }: { status: string; onStatusChange: (value: string) => void }) {
  const selected = taskStatuses.find(item => item.value === status) ?? taskStatuses[0];
  return <div className="engineering-task-layout">
    <section className="engineering-card" id="engineering-tasks" aria-labelledby="engineering-tasks-title">
      <header className="engineering-card-heading">
        <h1 id="engineering-tasks-title" tabIndex={-1}><ClipboardList size={18} aria-hidden="true" />技术待办</h1>
        <SegmentedControl className="engineering-task-filter" label="技术任务状态" options={taskStatuses}
          value={status} onValueChange={onStatusChange} />
      </header>
      <table className="engineering-task-table">
        <caption className="sr-only">技术任务列表</caption>
        <thead><tr>
          <th scope="col">单号 / 柜型</th>
          <th scope="col">当前环节</th>
          <th scope="col">截止时间</th>
        </tr></thead>
        <tbody><tr><td colSpan={3}>
          <div className="engineering-empty" role="status">
            <strong>暂无{selected.label}任务</strong>
            <p>技术交接待接入</p>
          </div>
        </td></tr></tbody>
      </table>
    </section>
    <aside className="engineering-card engineering-task-detail" aria-labelledby="engineering-detail-title">
      <header className="engineering-card-heading"><h2 id="engineering-detail-title">任务详情</h2></header>
      <div className="engineering-empty">
        <FileSearch size={22} aria-hidden="true" />
        <p>选择任务后查看原图、规格和待核对项。</p>
      </div>
    </aside>
  </div>;
}

function EngineeringModels({ catalogHref }: { catalogHref: string }) {
  return <div className="engineering-model-layout">
    <section className="engineering-card" aria-labelledby="engineering-config-title">
      <header className="engineering-card-heading"><h1 id="engineering-config-title">工程配置</h1></header>
      <div className="engineering-empty">
        <strong>暂无工程配置</strong>
        <p>接入工程后可按版维护规格、材料、孔位和装配。</p>
      </div>
    </section>
    <section className="engineering-card engineering-model-card" aria-labelledby="engineering-viewport-title">
      <header className="engineering-card-heading"><h2 id="engineering-viewport-title">三维视口</h2></header>
      <div className="engineering-empty engineering-viewport">
        <Box size={34} aria-hidden="true" />
        <strong>暂无关联模型</strong>
        <a className="button secondary engineering-catalog-link" href={catalogHref}>
          查看价格库模型<ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
    </section>
  </div>;
}

function EngineeringWorkspace({ view, catalogHref }: { view: "tasks" | "models"; catalogHref: string }) {
  const [status, setStatus] = useState(taskStatuses[0].value);
  return view === "models"
    ? <EngineeringModels catalogHref={catalogHref} />
    : <EngineeringTasks status={status} onStatusChange={setStatus} />;
}

export function mountEngineeringWorkspace(host: HTMLElement, catalogHref: string) {
  const root = createRoot(host);
  return (view: "tasks" | "models") => root.render(<EngineeringWorkspace view={view} catalogHref={catalogHref} />);
}
