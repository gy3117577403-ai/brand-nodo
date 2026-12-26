import { CalendarDays, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { engineeringTaskReference, type EngineeringTask } from "./engineering-api";
import { ReviewStatus } from "./engineering-task-detail";
import { quoteTimeInput } from "./quote-flow-api";
import "./engineering-workweek.css";

const timeZone = "Asia/Shanghai";
const dayMs = 86_400_000;
const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone, weekday: "short" });

type OpenTask = (id: string, opener: HTMLButtonElement) => void;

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
      <h2 id="eng-week-title"><CalendarDays size={17} aria-hidden="true" />未来 7 天核对交货日期</h2>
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

export function EngineeringWorkweek({ tasks, busy, loadError, onOpen }: {
  tasks: EngineeringTask[] | undefined; busy: boolean; loadError: string; onOpen: OpenTask;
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
  </div>;
}
