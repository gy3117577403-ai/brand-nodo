import { ChevronRight, DraftingCompass } from "lucide-react";
import { useId } from "react";
import { createRoot } from "react-dom/client";
import { Badge, type BadgeTone } from "./arc/badge/badge";
import { Card } from "./arc/card/card";
import { Progress } from "./arc/progress/progress";
import "./home-kpis.css";

interface MetricRow {
  id: string;
  title: string;
  description: string;
  value: string;
  tone?: BadgeTone;
  href?: string;
}

interface HomeMetric {
  id: string;
  title: string;
  value: string;
  unit: string;
  note: string;
  badge?: { text: string; tone: BadgeTone; dot?: boolean };
  progress?: { value: number; target: number };
  detailLabel: string;
  rows: MetricRow[];
}

function MetricSummary({ metric }: { metric: HomeMetric }) {
  const progressLabel = useId();
  const { badge, progress } = metric;

  return <div className="home-kpi-summary">
    <span className="home-kpi-corner">
      {badge ? <Badge size="sm" tone={badge.tone} dot={badge.dot}>{badge.text}</Badge>
        : progress ? <span className="home-kpi-percentage tabular">{Math.round(progress.value / progress.target * 100)}%</span>
          : <DraftingCompass size={16} strokeWidth={1.7} aria-hidden="true" />}
    </span>
    <div className="home-kpi-reading">
      <span className="home-kpi-value tabular">{metric.value}<span className="home-kpi-unit">{metric.unit}</span></span>
      <span className="home-kpi-note tabular" data-warning={metric.badge?.tone === "warning" || undefined}>{metric.note}</span>
    </div>
    {progress && <>
      <span id={progressLabel} className="sr-only">本月签单目标进度</span>
      <Progress className="home-kpi-progress" value={progress.value} max={progress.target} aria-labelledby={progressLabel} />
    </>}
  </div>;
}

function styleQuickLook(list: HTMLUListElement | null) {
  const dialog = list?.closest('[role="dialog"]');
  if (!dialog) return;
  // Arc portals the quick look to body, outside the card's scoped workbench theme.
  dialog.classList.add("arc-workbench-theme", "home-kpi-dialog");
  dialog.querySelector('button[aria-label="Close quick look"]')?.setAttribute("aria-label", "关闭明细");
}

function MetricDetails({ metric, onNavigate }: { metric: HomeMetric; onNavigate: (event: MouseEvent) => void }) {
  return <ul className="home-kpi-details" ref={styleQuickLook} aria-label={metric.detailLabel}>
    {metric.rows.map(row => {
      const content = <>
        <span className="home-kpi-row-text">
          <strong>{row.title}</strong>
          <span>{row.description}</span>
        </span>
        {row.tone
          ? <Badge size="sm" tone={row.tone}>{row.value}</Badge>
          : <span className="home-kpi-row-value tabular">{row.value}</span>}
      </>;
      return <li key={row.id}>
        {row.href
          ? <a className="home-kpi-detail-row" href={row.href} onClick={event => onNavigate(event.nativeEvent)}>
              {content}<ChevronRight size={14} aria-hidden="true" />
            </a>
          : <div className="home-kpi-detail-row">{content}</div>}
      </li>;
    })}
  </ul>;
}

export function mountHomeKpis(host: HTMLElement, metrics: HomeMetric[], onNavigate: (event: MouseEvent) => void) {
  const root = createRoot(host);
  return (visible: boolean) => {
    root.render(visible ? metrics.map(metric => <Card
      key={metric.id}
      className="arc-workbench-theme home-kpi-card"
      data-metric={metric.id}
      title={metric.title}
      details={<MetricDetails metric={metric} onNavigate={onNavigate} />}
    >
      <MetricSummary metric={metric} />
    </Card>) : null);
  };
}
