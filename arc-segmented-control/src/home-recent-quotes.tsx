import { ArrowUpRight, ChartColumn, ChartLine, Donut, Grid3X3, ScanLine, TrendingUp, Waves } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BarChart } from "./arc/bar-chart/bar-chart";
import { BrushChart } from "./arc/brush-chart/brush-chart";
import { DonutChart } from "./arc/donut-chart/donut-chart";
import { LineChart } from "./arc/line-chart/line-chart";
import { MorphSelect } from "./arc/morph-select/morph-select";
import { SlopeChart } from "./arc/slope-chart/slope-chart";
import { Streamgraph } from "./arc/streamgraph/streamgraph";
import { WaffleChart } from "./arc/waffle-chart/waffle-chart";
import {
  chartDayKey, formatQuotePeriod, quoteDayMs, quoteDayStart, recentQuoteData,
  type SentQuoteRecord
} from "./recent-quote-data";
import "./home-recent-quotes.css";

const charts = {
  line: { label: "折线图", icon: ChartLine },
  bar: { label: "条形图", icon: ChartColumn },
  donut: { label: "环形图", icon: Donut },
  stream: { label: "流图", icon: Waves },
  brush: { label: "画笔图表", icon: ScanLine },
  waffle: { label: "华夫饼图", icon: Grid3X3 },
  slope: { label: "斜率图", icon: TrendingUp }
};
type ChartKind = keyof typeof charts;
const options = Object.entries(charts).map(([value, { label, icon: Icon }]) => ({
  value, label, icon: <Icon strokeWidth={1.75} />
}));
const integer = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const barPrecision = 100;
const barNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const brushDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", timeZone: "UTC" });
const dailySeries = [{ key: "issued", label: "发出份数", color: "var(--series-1)" }];
const emptyLabel = "近 7 天暂无已发出报价";

interface RecentQuoteLinks {
  detailsHref: (from: string, through: string) => string;
  formatAmount: (amount: number) => string;
}

interface ChartProps {
  kind: ChartKind;
  week: ReturnType<typeof recentQuoteData>;
  range: [number, number];
  onRangeChange: (range: [number, number]) => void;
}

function RecentQuoteChart({ kind, week, range, onRangeChange }: ChartProps) {
  const { days, groups, quantity } = week;
  const customerSeries = useMemo(() => groups.map((group, index) => ({
    ...group, color: "var(--series-" + (index + 1) + ")"
  })), [groups]);
  if (quantity === 0) return <p className="recent-quotes-empty">{emptyLabel}</p>;

  switch (kind) {
    case "bar":
      // Arc rounds the daily average. Keep two decimals using the chart's value formatter.
      return <BarChart data={days.map(day => ({ ...day, value: day.value * barPrecision }))}
        label="每日发出份数" period={formatQuotePeriod(days[0].key, days[6].key)}
        unit="份" averageLabel="日均发出" valueLabel="当日发出" categoryLabel="日期"
        height={106} formatValue={value => barNumber.format(value / barPrecision)} />;
    case "line":
      return <LineChart
        data={days.map(day => ({ ...day, values: { issued: day.value } }))}
        series={dailySeries} label="每日发出趋势" unit="份" categoryLabel="日期" height={144} emptyLabel={emptyLabel}
      />;
    case "donut":
      return <DonutChart data={customerSeries} label="客户报价份数占比"
        unit="份" totalLabel="本期发出" size={144} thickness={20} groupBelow={0} maxSegments={5}
        otherLabel="其他客户" legendAction="select" emptyLabel={emptyLabel} />;
    case "stream":
      return <Streamgraph label="各客户每日发出构成" categoryLabel="日期" unit="份" height={130} emptyLabel={emptyLabel}
        data={days.map((day, index) => ({
          ...day, values: Object.fromEntries(customerSeries.map(group => [group.key, group.byDay[index]]))
        }))}
        series={customerSeries} />;
    case "brush":
      return <BrushChart data={days} label="选取日期查看发出份数" unit="份"
        formatDate={date => brushDate.format(date)} height={104} overviewHeight={34}
        minSpan={quoteDayMs} range={range} onRangeChange={onRangeChange} emptyLabel={emptyLabel} />;
    case "waffle":
      return <WaffleChart data={customerSeries} label="客户报价份数占比"
        unit="份" rows={10} columns={10} emptyLabel={emptyLabel} />;
    case "slope":
      return <SlopeChart label="两个完整三日区间的客户报价份数" height={148}
        data={groups.map(group => ({
          key: group.key, label: group.label,
          start: group.byDay.slice(0, 3).reduce((total, count) => total + count, 0),
          end: group.byDay.slice(3, 6).reduce((total, count) => total + count, 0)
        }))}
        startLabel={formatQuotePeriod(days[0].key, days[2].key)}
        endLabel={formatQuotePeriod(days[3].key, days[5].key)}
        formatValue={count => integer.format(count) + " 份"} emptyLabel={emptyLabel} />;
  }
}

function HomeRecentQuotes({ quotes, detailsHref, formatAmount }: { quotes: SentQuoteRecord[] } & RecentQuoteLinks) {
  const [kind, setKind] = useState<ChartKind>("bar");
  const [today, setToday] = useState(() => quoteDayStart(Date.now()));
  const [selection, setSelection] = useState<{ today: number; range: [number, number] }>();
  const week = useMemo(() => recentQuoteData(quotes, today), [quotes, today]);
  const first = week.days[0];
  const last = week.days[6];
  const brushRange: [number, number] = selection?.today === today ? selection.range : [first.date, last.date];
  const from = kind === "brush" ? chartDayKey(Math.ceil(brushRange[0] / quoteDayMs) * quoteDayMs) : first.key;
  const through = kind === "brush" ? chartDayKey(brushRange[1]) : last.key;

  useEffect(() => {
    const refresh = () => setToday(quoteDayStart(Date.now()));
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return <section className="home-recent-quotes" aria-labelledby="recent-quotes-title">
    <header className="recent-quotes-heading">
      <div className="recent-quotes-title">
        <h2 id="recent-quotes-title">近 7 天已发出报价</h2>
        {kind !== "bar" && <span className="tabular">{formatQuotePeriod(first.key, last.key)}</span>}
      </div>
      <dl className="recent-quotes-summary">
        <div><dt className="sr-only">发出份数</dt><dd className="tabular">{integer.format(week.quantity)} <span>份</span></dd></div>
        <div><dt className="sr-only">报价合计</dt><dd className="tabular">{formatAmount(week.amount)}</dd></div>
      </dl>
      <div className="recent-quotes-picker arc-workbench-theme">
        <MorphSelect label="切换图表" hideLabel align="end" panelWidth={220}
          items={options} value={kind}
          onValueChange={next => { if (Object.hasOwn(charts, next)) setKind(next as ChartKind); }} />
      </div>
    </header>
    <div className="recent-quotes-plot arc-workbench-theme" data-chart={kind}>
      <RecentQuoteChart key={kind} kind={kind} week={week} range={brushRange}
        onRangeChange={range => setSelection({ today, range })} />
    </div>
    <footer className="recent-quotes-footer">
      {kind === "brush" && <span className="tabular">当前选区 {formatQuotePeriod(from, through)}</span>}
      <a href={detailsHref(from, through)} className="recent-quotes-details">
        查看报价明细 <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </footer>
  </section>;
}

export function mountHomeRecentQuotes(host: HTMLElement, links: RecentQuoteLinks) {
  const root = createRoot(host);
  return (quotes: SentQuoteRecord[]) => root.render(<HomeRecentQuotes quotes={quotes} {...links} />);
}
