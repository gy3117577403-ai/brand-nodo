import { ChevronRight, Clock3 } from "lucide-react";
import { createRoot } from "react-dom/client";
import { Badge, type BadgeTone } from "./arc/badge/badge";
import { Card } from "./arc/card/card";
import { Gauge } from "./arc/gauge/gauge";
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
  currency?: string;
  unit: string;
  note: string;
  badge?: { text: string; tone: BadgeTone; dot?: boolean };
  progress?: { value: number; target: number };
  detailLabel: string;
  rows: MetricRow[];
}

function MetricSummary({ metric }: { metric: HomeMetric }) {
  const { badge, progress } = metric;

  return <div className="home-kpi-summary" data-goal={progress ? "" : undefined}>
    <div className="home-kpi-value tabular">
      {metric.currency && <span className="home-kpi-currency">{metric.currency}</span>}
      <span>{metric.value}</span>
      <span className="home-kpi-unit">{metric.unit}</span>
    </div>
    <div className="home-kpi-context">
      {badge && <Badge size="sm" tone={badge.tone} dot={badge.dot}>{badge.text}</Badge>}
      {metric.id === "engineering" && metric.note && <Clock3 size={13} strokeWidth={1.8} aria-hidden="true" />}
      {metric.note && <span className="home-kpi-note tabular">{metric.note}</span>}
    </div>
    {progress && <>
      <div className="home-kpi-gauge">
        <Gauge label="达成率" value={progress.value} max={progress.target} tone="success" />
      </div>
      <Progress className="home-kpi-progress" label={metric.note} value={progress.value} max={progress.target} showValue />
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
    {!metric.rows.length && <li className="home-kpi-detail-row">暂无记录</li>}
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

export function mountHomeKpis(host: HTMLElement, getMetrics: () => HomeMetric[], onNavigate: (event: MouseEvent) => void) {
  const root = createRoot(host);
  return (visible: boolean) => {
    root.render(visible ? getMetrics().map(metric => (
      <div className="home-kpi-cell" key={metric.id}>
        <Card
          className="arc-workbench-theme home-kpi-card"
          data-metric={metric.id}
          title={metric.title}
          details={<MetricDetails metric={metric} onNavigate={onNavigate} />}
        >
          <ChevronRight className="home-kpi-open-mark" size={14} strokeWidth={1.8} aria-hidden="true" />
          <MetricSummary metric={metric} />
        </Card>
      </div>
    )) : null);
  };
}
