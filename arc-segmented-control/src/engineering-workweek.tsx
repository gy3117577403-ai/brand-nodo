import { CalendarDays, Check, ChevronRight, FilePlus, Flag, ListChecks, ScanLine } from "lucide-react";
import { useEffect, useState } from "react";
import { Accordion, type AccordionItem } from "./arc/accordion/accordion";
import { Button } from "./arc/button/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { engineeringTaskReference, type EngineeringTask } from "./engineering-api";
import { ReviewStatus, engineeringTaskFiles } from "./engineering-task-detail";
import { quoteTimeInput } from "./quote-flow-api";
import type { Point } from "./selection-api";
import "./engineering-workweek.css";

const timeZone = "Asia/Shanghai";
const dayMs = 86_400_000;
const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone, weekday: "short" });

type OpenTask = (id: string, opener: HTMLButtonElement) => void;
type LocateDrawing = (task: EngineeringTask, point: Point, opener: HTMLButtonElement) => void;

function dateLabel(date: string) {
  return Number(date.slice(5, 7)) + "月" + Number(date.slice(8, 10)) + "日";
}

function DeadlineWeek({ tasks, now, busy, unavailable, onOpen }: {
  tasks: EngineeringTask[]; now: number; busy: boolean; unavailable: string; onOpen: OpenTask;
}) {
  const [pickedDate, setPickedDate] = useState("");
  const days = Array.from({ length: 7 }, (_, index) => {
    const time = now + index * dayMs;
    const date = quoteTimeInput(time, 10);
    return { date, weekday: weekday.format(time), items: tasks.filter(task => task.due === date) };
  });
  const first = days[0].date;
  const last = days[6].date;
  const selected = days.find(day => day.date === pickedDate) ?? days.find(day => day.items.length) ?? days[0];

  return <section className="engineering-card eng-week-card" aria-labelledby="eng-week-title">
    <header className="engineering-card-heading eng-workweek-heading">
      <h2 id="eng-week-title"><CalendarDays size={17} aria-hidden="true" />未来 7 天核对交期</h2>
      <span className="eng-workweek-dates"><time dateTime={first}>{dateLabel(first)}</time>–<time dateTime={last}>{dateLabel(last)}</time></span>
    </header>
    <Tabs className="eng-workweek-tabs" value={selected.date} onValueChange={setPickedDate}>
      <TabsList className="eng-workweek-days" aria-label="按截止日查看任务"
        scrollLabels={{ left: "向左查看日期", right: "向右查看日期" }}>
        {days.map(({ date, weekday, items }) => <TabsTrigger key={date} value={date}
          aria-label={dateLabel(date) + " " + weekday + (unavailable ? "" : "，" + items.length + " 项")}
          aria-current={date === first ? "date" : undefined} data-has-tasks={items.length > 0 || undefined}>
          <span className="eng-workweek-day" aria-hidden="true">
            <span>{date === first ? "今天" : weekday}</span>
            <strong>{date.slice(8, 10)}</strong>
            <small>{items.length ? items.length + " 项" : "—"}</small>
          </span>
        </TabsTrigger>)}
      </TabsList>
      {days.map(({ date, items }) => <TabsContent key={date} value={date} className="eng-workweek-panel">
        {items.length > 0 ? <ul className="eng-deadline-list">
          {items.map(task => <li key={task.id}>
            <button type="button" aria-haspopup="dialog" className="eng-deadline-row" disabled={busy}
              onClick={event => onOpen(task.id, event.currentTarget)}>
              <span className="eng-deadline-identity">
                <strong>{task.name}</strong>
                <small>{engineeringTaskReference(task)}</small>
              </span>
              <ReviewStatus task={task} />
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </li>)}
        </ul> : <p className="eng-workweek-empty" role="status">{unavailable || dateLabel(date) + "没有核对任务到期"}</p>}
      </TabsContent>)}
    </Tabs>
  </section>;
}

const supplementSteps = [
  { label: "销售补件", icon: FilePlus },
  { label: "技术复核", icon: ScanLine },
  { label: "核对完成", icon: Flag },
];

function SupplementProgress({ current }: { current: 0 | 1 }) {
  return <ol className="eng-supplement-steps" role="list" aria-label="补件进度">
    {supplementSteps.map(({ label, icon: Icon }, index) => {
      const reached = index < current;
      const active = index === current;
      return <li key={label} data-state={active ? "current" : reached ? "complete" : "upcoming"}
        aria-current={active ? "step" : undefined}>
        <span className="eng-supplement-node" aria-hidden="true">{reached ? <Check size={16} /> : <Icon size={15} />}</span>
        <span>{label}</span>
        {reached && <span className="sr-only">，已完成</span>}
      </li>;
    })}
  </ol>;
}

function SupplementTracking({ tasks, busy, unavailable, onOpen, onLocate }: {
  tasks: EngineeringTask[]; busy: boolean; unavailable: string; onOpen: OpenTask; onLocate: LocateDrawing;
}) {
  const updates = tasks.flatMap(task => {
    const returned = task.events.filter(event => event.action === "技术退回").at(-1);
    if (!returned) return [];
    const waiting = task.state === "supplement";
    // A current pending or working task with a return belongs here only after a sales reply.
    const reply = waiting ? undefined : task.events.filter(event => event.action === "销售补件重提").at(-1);
    if (!waiting && !reply) return [];
    const point = task.returnPoint;
    const locatedPoint = point && engineeringTaskFiles(task).some(({ file }) => file.id === point.file) ? point : null;
    return [{ task, returned, reply, waiting, locatedPoint, at: reply?.at ?? returned.at }];
  }).sort((first, second) => second.at.localeCompare(first.at));
  const waitingCount = updates.filter(update => update.waiting).length;
  const repliedCount = updates.length - waitingCount;
  const items = updates.map<AccordionItem>(({ task, returned, reply, waiting, locatedPoint, at }) => {
    const request = task.returnNote || returned.note;
    const status = waiting ? "待销售补资料" : task.state === "working" ? "复核中" : "待复核";
    const owner = waiting ? task.salesperson : task.assignee;
    return {
      id: task.id,
      title: <span className="eng-supplement-task">
        <span className="eng-supplement-identity">
          <strong>{task.name}</strong>
          <small className="eng-supplement-reference">{engineeringTaskReference(task)}</small>
        </span>
        <span className="eng-supplement-status" data-tone={waiting ? "waiting" : "replied"}>{status}</span>
      </span>,
      content: <div className="eng-supplement-detail">
        <SupplementProgress current={waiting ? 0 : 1} />
        <div className="eng-supplement-objective">
          <div className="eng-supplement-objective-head">
            <strong>当前目标</strong>
            {owner && <span>{waiting ? "销售" : "技术"} · {owner}</span>}
          </div>
          <p className="eng-supplement-message">{waiting ? request : task.request || "核对销售补回的资料。"}</p>
          {reply?.note && <p className="eng-supplement-response">销售已补 <span>{reply.note}</span></p>}
        </div>
        <div className="eng-supplement-footer">
          <div className="eng-supplement-actions">
            <Button type="button" variant="secondary" size="sm" className="eng-supplement-open" aria-haspopup="dialog" disabled={busy}
              onClick={event => onOpen(task.id, event.currentTarget)}>打开明细<ChevronRight size={14} aria-hidden="true" /></Button>
            {locatedPoint && <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog" disabled={busy}
              onClick={event => onLocate(task, locatedPoint, event.currentTarget)}>
              <ScanLine size={14} aria-hidden="true" />定位图纸标注
            </Button>}
          </div>
          <p className="eng-supplement-time">
            {waiting ? "退回" : "重提"} <time dateTime={at}>{quoteTimeInput(at).slice(5).replace("T", " ")}</time>
          </p>
        </div>
      </div>,
    };
  });

  return <section className="engineering-card eng-supplement-card" aria-labelledby="eng-supplement-title">
    <header className="engineering-card-heading eng-workweek-heading">
      <h2 id="eng-supplement-title"><ListChecks size={17} aria-hidden="true" />补件追踪</h2>
      <div className="eng-supplement-totals" role="status">
        {waitingCount > 0 && <span data-tone="waiting">{waitingCount} 待补</span>}
        {repliedCount > 0 && <span data-tone="replied">{repliedCount} 已补回</span>}
      </div>
    </header>
    <div className="eng-supplement-body">
      {items.length ? <Accordion className="eng-supplement-quests" items={items} />
        : <p className="eng-workweek-empty" role="status">{unavailable || "暂无待补资料或复核的记录"}</p>}
    </div>
  </section>;
}

export function EngineeringWorkweek({ tasks, busy, loadError, onOpen, onLocate }: {
  tasks: EngineeringTask[] | undefined; busy: boolean; loadError: string; onOpen: OpenTask; onLocate: LocateDrawing;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, []);
  const active = (tasks ?? []).filter(task => task.state !== "done" && task.state !== "superseded");
  const unavailable = tasks ? "" : loadError || "正在读取技术任务…";
  return <div className="eng-workweek">
    <DeadlineWeek tasks={active} now={now} busy={busy} unavailable={unavailable} onOpen={onOpen} />
    <SupplementTracking tasks={active} busy={busy} unavailable={unavailable} onOpen={onOpen} onLocate={onLocate} />
  </div>;
}
