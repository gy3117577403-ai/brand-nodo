import { ChevronRight, History } from "lucide-react";
import { Button } from "./arc/button/button";
import { engineeringTaskReference, type EngineeringTask } from "./engineering-api";
import { EngineeringCardArt } from "./engineering-card-art";
import { formatQuoteTime, quoteTimeInput } from "./quote-flow-api";

export function recentReviews(tasks: EngineeringTask[]) {
  return tasks.flatMap(task => {
    if (!task.assignedToMe || (task.state !== "done" && task.state !== "superseded")) return [];
    const completion = task.events.filter(event => event.action === "完成核对").at(-1);
    const at = Date.parse(completion?.at ?? "");
    return Number.isFinite(at) ? [{ task, at }] : [];
  }).sort((first, second) => second.at - first.at).slice(0, 3);
}

export function EngineeringRecentReviews({ reviews, currentId, busy, onSelect, onHistory }: {
  reviews: ReturnType<typeof recentReviews>;
  currentId?: string; busy: boolean; onSelect: (id: string) => void; onHistory: () => void;
}) {
  return <section className="engineering-card eng-recent-reviews" aria-labelledby="engineering-recent-title">
    <header className="engineering-card-heading eng-recent-heading">
      <h2 id="engineering-recent-title"><History size={16} aria-hidden="true" />最近核对</h2>
      <EngineeringCardArt kind="reviews" />
      <Button variant="ghost" size="sm" className="eng-history-button" disabled={busy} onClick={onHistory}>
        办理记录<ChevronRight size={14} aria-hidden="true" />
      </Button>
    </header>
    <ul className="eng-recent-list" role="list">
      {reviews.map(({ task, at }) => <li key={task.id}>
        <button type="button" className="eng-recent-row" data-task-key={task.id}
          aria-haspopup="dialog" aria-expanded={currentId === task.id}
          aria-controls={currentId === task.id ? "engineering-task-detail" : undefined}
          disabled={busy} onClick={() => onSelect(task.id)}>
          <span className="eng-recent-identity">
            <strong title={task.name}>{task.name}</strong>
            <span className="eng-recent-meta">
              <small>{engineeringTaskReference(task)}</small>
              {task.state === "superseded" && <small className="eng-recent-version">已换版</small>}
            </span>
          </span>
          {task.conclusion && <span className="eng-recent-conclusion" title={task.conclusion}>{task.conclusion}</span>}
          <time className="eng-recent-time" dateTime={new Date(at).toISOString()} title={formatQuoteTime(new Date(at).toISOString())}>
            {quoteTimeInput(at).slice(5).replace("T", " ")}
          </time>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </li>)}
    </ul>
  </section>;
}
