import * as Popover from "@radix-ui/react-popover";
import { CalendarClock, ChevronDown, ChevronRight, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "./arc/button/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import type { EngineeringTask } from "./engineering-api";
import { quoteTimeInput } from "./quote-flow-api";

const reminderLimit = 3;
const dayMs = 24 * 60 * 60 * 1000;

type Reminder = {
  task: EngineeringTask;
  dateTime: string;
  when: string;
  urgency?: "overdue" | "today";
  action?: string;
};

function ReminderList({ items, currentId, busy, emptyMessage, onSelect }: {
  items: Reminder[]; currentId?: string; busy: boolean;
  emptyMessage: string; onSelect: (id: string) => void;
}) {
  if (!items.length) return <p className="eng-reminder-empty" role="status">{emptyMessage}</p>;
  return <ul className="eng-reminder-list" role="list">
    {items.map(({ task, when, dateTime, urgency, action }) => <li key={task.id}>
      <button type="button" className="eng-reminder-row" aria-current={currentId === task.id || undefined}
        aria-controls="engineering-task-detail" disabled={busy} onClick={() => onSelect(task.id)}>
        <span className="eng-reminder-copy">
          <span className="eng-reminder-identity">
            <strong>{task.quoteCode}</strong>
            <span className="eng-reminder-revision">{task.drawingRevision}</span>
            <small>明细 {String(task.lineNumber).padStart(2, "0")}</small>
          </span>
          <span className="eng-reminder-name" title={action ? task.name + " · " + action : task.name}>
            {task.name}{action && " · " + action}
          </span>
        </span>
        <span className="eng-reminder-when" data-urgency={urgency}>
          {urgency && <span>{urgency === "overdue" ? "已逾期" : "今天到期"}</span>}
          <time dateTime={dateTime}>{when}</time>
        </span>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
    </li>)}
  </ul>;
}

export function EngineeringReminders({ tasks, currentId, busy, loadError, onSelect }: {
  tasks: EngineeringTask[] | undefined; currentId?: string;
  busy: boolean; loadError: string; onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const handedOff = useRef(false);
  const now = Date.now();
  const today = quoteTimeInput(now, 10);
  const dueBy = quoteTimeInput(now + 2 * dayMs, 10);
  const openTasks = (tasks ?? []).filter(task => task.state !== "done" && task.state !== "superseded");
  const deadlines = openTasks.filter(task => task.due && task.due <= dueBy)
    .sort((first, second) => first.due.localeCompare(second.due))
    .slice(0, reminderLimit)
    .map<Reminder>(task => ({
      task, dateTime: task.due, when: task.due.slice(5),
      urgency: task.due < today ? "overdue" : task.due === today ? "today" : undefined,
    }));
  const handoffs = openTasks.flatMap(task => {
    const event = task.events.filter(({ action }) => action === "销售交接" || action === "销售补件重提").at(-1);
    if (!event) return [];
    const at = Date.parse(event.at);
    return Number.isFinite(at) ? [{ task, event, at }] : [];
  }).sort((first, second) => second.at - first.at)
    .slice(0, reminderLimit)
    .map<Reminder>(({ task, event, at }) => {
      const localTime = quoteTimeInput(at);
      return { task, dateTime: event.at, when: localTime.startsWith(today)
        ? localTime.slice(11) : localTime.slice(5).replace("T", " "), action: event.action };
    });
  const unavailable = tasks ? "" : loadError || "正在读取工程提醒…";

  function select(id: string) {
    handedOff.current = true;
    setOpen(false);
    onSelect(id);
  }

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <Button variant="secondary" size="sm" className="eng-reminder-trigger" disabled={busy}>
        <CalendarClock size={15} aria-hidden="true" />工程提醒<ChevronDown size={12} aria-hidden="true" />
      </Button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content side="bottom" align="end" sideOffset={8} collisionPadding={12}
        aria-label="工程提醒" className="engineering-card eng-reminder-popover arc-workbench-theme eng-theme"
        onCloseAutoFocus={event => {
          if (handedOff.current) event.preventDefault();
          handedOff.current = false;
        }}>
        <Tabs defaultValue="due" className="eng-reminder-tabs">
          <header className="engineering-card-heading eng-reminder-heading">
            <TabsList aria-label="工程提醒分类" scrollLabels={{ left: "向左查看提醒分类", right: "向右查看提醒分类" }}>
              <TabsTrigger value="due">临期</TabsTrigger>
              <TabsTrigger value="handoff">最新交接</TabsTrigger>
            </TabsList>
            <Popover.Close asChild>
              <Button variant="ghost" size="sm" className="eng-icon-button" aria-label="关闭工程提醒">
                <X size={15} aria-hidden="true" />
              </Button>
            </Popover.Close>
          </header>
          <TabsContent value="due" className="eng-reminder-panel">
            <ReminderList items={deadlines} currentId={currentId} busy={busy} onSelect={select}
              emptyMessage={unavailable || "暂无逾期或未来两天到期的任务"} />
          </TabsContent>
          <TabsContent value="handoff" className="eng-reminder-panel">
            <ReminderList items={handoffs} currentId={currentId} busy={busy} onSelect={select}
              emptyMessage={unavailable || "暂无销售交接或补件重提"} />
          </TabsContent>
        </Tabs>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
