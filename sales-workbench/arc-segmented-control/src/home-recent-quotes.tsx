import { ArrowUpRight, ChartColumn, ChartLine, Donut, Grid3X3, ScanLine, TrendingUp, Waves } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { BarChart } from "./arc/bar-chart/bar-chart";
import { BrushChart } from "./arc/brush-chart/brush-chart";
import { DonutChart } from "./arc/donut-chart/donut-chart";
import { LineChart } from "./arc/line-chart/line-chart";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Select } from "./arc/select/select";
import { SlopeChart } from "./arc/slope-chart/slope-chart";
import { Streamgraph } from "./arc/streamgraph/streamgraph";
import { WaffleChart } from "./arc/waffle-chart/waffle-chart";
import {
  beijingQuoteDayKey, chartDayKey, formatQuotePeriod, quoteDayMs, quoteDayStart, recentQuoteData,
  type QuoteActivityPeriod, type QuotePeriod, type SentQuoteRecord
} from "./recent-quote-data";
import { activityPeriods, buildQuoteActivity, QuoteActivity } from "./home-quote-activity";
import type { WorkbenchOrder } from "./home-order-data";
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
const barNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const brushDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", timeZone: "UTC" });
const dailySeries = [{ key: "issued", label: "发出份数", color: "var(--series-1)" }];
const periods = [{ value: "week", label: "近 7 天" }, { value: "month", label: "本月" }];
const fullRange = "range";
const activityModes = [
  { value: "activity", label: "业务动态" },
  { value: "charts", label: "报价图表" }
];

interface RecentQuoteLinks {
  detailsHref: (from: string, through: string) => string;
  orderDetailsHref?: (from: string, through: string) => string;
  salesperson?: string;
  byOwner?: boolean;
  formatAmount: (amount: number) => string;
}

interface ChartProps {
  kind: ChartKind;
  data: ReturnType<typeof recentQuoteData>;
  range: [number, number];
  onRangeChange: (range: [number, number]) => void;
  emptyLabel: string;
}

function RecentQuoteChart({ kind, data, range, onRangeChange, emptyLabel }: ChartProps) {
  const { days, groups, quantity } = data;
  // Let Arc's four-row scale include a tick at 1 even for a single issued quote.
  const barPrecision = days.every(day => day.value <= 1) ? 20_000 : 10_000;
  const mean = Math.round(quantity * barPrecision / Math.max(1, days.length));
  const customerSeries = useMemo(() => groups.map((group, index) => ({
    ...group, color: "var(--series-" + (index + 1) + ")"
  })), [groups]);
  if (quantity === 0) return <p className="recent-quotes-empty">{emptyLabel}</p>;

  switch (kind) {
    case "bar":
      // Arc rounds the daily average. Keep two decimals using the chart's value formatter.
      return <BarChart data={days.map(day => ({ ...day, value: day.value * barPrecision }))}
        label="每日发出份数" period={formatQuotePeriod(days[0].key, days[days.length - 1].key)}
        unit="份" averageLabel="日均发出" valueLabel="当日发出" categoryLabel="日期"
        height={124} formatValue={value =>
          value === mean || value % barPrecision === 0 ? barNumber.format(value / barPrecision) : ""} />;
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
        minSpan={quoteDayMs} range={range} onRangeChange={onRangeChange} emptyLabel="当前周期至少需要两天才能选取范围" />;
    case "waffle":
      return <WaffleChart data={customerSeries} label="客户报价份数占比"
        unit="份" rows={10} columns={10} emptyLabel={emptyLabel} />;
    case "slope": {
      const end = days.length - 1;
      const span = Math.floor(end / 2);
      if (span === 0) return <p className="recent-quotes-empty">当前周期至少需要两个已结束的日期才能对比</p>;
      const split = end - span;
      const start = split - span;
      return <SlopeChart label="两个等长已结束区间的客户报价份数" height={148}
        data={groups.map(group => ({
          key: group.key, label: group.label,
          start: group.byDay.slice(start, split).reduce((total, count) => total + count, 0),
          end: group.byDay.slice(split, end).reduce((total, count) => total + count, 0)
        }))}
        startLabel={formatQuotePeriod(days[start].key, days[split - 1].key)}
        endLabel={formatQuotePeriod(days[split].key, days[end - 1].key)}
        formatValue={count => integer.format(count) + " 份"} emptyLabel={emptyLabel} />;
    }
  }
}

export function HomeRecentQuotes({ quotes, available, loading = false, detailsHref, formatAmount, orders, orderDetailsHref, salesperson, byOwner = false }: {
  quotes: SentQuoteRecord[];
  available: boolean;
  loading?: boolean;
  orders: readonly WorkbenchOrder[] | null;
} & RecentQuoteLinks) {
  const [mode, setMode] = useState("activity");
  const [activityPeriod, setActivityPeriod] = useState<QuoteActivityPeriod>("week");
  const [kind, setKind] = useState<ChartKind>("bar");
  const [period, setPeriod] = useState<QuotePeriod>("week");
  const [today, setToday] = useState(() => quoteDayStart(Date.now()));
  const [selectedDayKey, setSelectedDayKey] = useState(fullRange);
  const [selection, setSelection] = useState<{ today: number; period: QuotePeriod; range: [number, number] }>();
  const todayKey = beijingQuoteDayKey(today);
  const activity = useMemo(() => buildQuoteActivity(available ? quotes : [], orders, todayKey, activityPeriod, salesperson),
    [available, quotes, orders, todayKey, activityPeriod, salesperson]);
  const hasActivity = activity.totalQuotes > 0 || activity.totalOrders > 0;
  const data = useMemo(() => recentQuoteData(available ? quotes : [], today, period), [available, quotes, today, period]);
  const first = data.days[0];
  const last = data.days[data.days.length - 1];
  const brushRange: [number, number] = selection?.today === today && selection.period === period
    ? selection.range : [first.date, last.date];
  const from = kind === "brush" ? chartDayKey(Math.ceil(brushRange[0] / quoteDayMs) * quoteDayMs) : first.key;
  const through = kind === "brush" ? chartDayKey(brushRange[1]) : last.key;
  const visibleDays = kind === "brush" ? data.days.filter(day => day.key >= from && day.key <= through) : data.days;
  const selectedDay = visibleDays.find(day => day.key === selectedDayKey);
  const dateOptions = [
    { value: fullRange, label: kind === "brush" ? "选区" : "全期" },
    ...visibleDays.map(day => ({ value: day.key, label: period === "month" ? day.key.slice(8).replace(/^0/, "") + "日" : day.axisLabel }))
  ];
  const emptyLabel = "0 条";

  useEffect(() => {
    const refresh = () => setToday(quoteDayStart(Date.now()));
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  function selectBarWithPointer(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "slider") return;
    const plot = event.currentTarget.querySelector('svg[role="img"]')?.getBoundingClientRect();
    if (!plot?.width || event.clientX < plot.left || event.clientX >= plot.right) return;
    const index = Math.floor((event.clientX - plot.left) / plot.width * data.days.length);
    const day = data.days[index];
    if (day) setSelectedDayKey(day.key);
  }

  function selectBarWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "slider") return;
    const day = data.days[Number(event.target.getAttribute("aria-valuenow")) - 1];
    if (!day) return;
    event.preventDefault();
    setSelectedDayKey(day.key);
  }

  const quietPeriod = activityPeriods.find(item => item.value === activityPeriod)!.label;
  const activityMessage = loading ? "正在读取报价与订单…" : [
    !available ? "报价数据暂不可用" : !activity.totalQuotes ? "暂无已发报价" : "",
    orders === null ? "订单数据待接入" : !activity.totalOrders ? "暂无已确认订单" : "",
  ].filter(Boolean).join("，");

  return <section className="home-recent-quotes" aria-labelledby="recent-quotes-title">
    <header className="quote-activity-heading">
      <h2 id="recent-quotes-title">报价与订单动态</h2>
      <div className="quote-activity-tools">
        <SegmentedControl className="arc-workbench-theme" variant="workbench" label="动态视图"
          options={activityModes} value={mode} onValueChange={setMode} />
        {mode === "activity" && <Select className="quote-activity-period" label="业务动态统计时间" hideLabel
          value={activityPeriod} onValueChange={value => {
            setActivityPeriod(value as QuoteActivityPeriod);
          }}
          options={activityPeriods.map(option => ({ ...option }))} />}
      </div>
    </header>
    {mode === "activity" && activityMessage && <div className="sales-activity-status" role="status">
      <span>{quietPeriod} · {activityMessage}</span>
      {!hasActivity && activityPeriod !== "six-months" && (available || orders !== null) &&
        <button type="button" onClick={() => setActivityPeriod("six-months")}>查看近 6 个月</button>}
    </div>}
    {hasActivity && <div hidden={mode !== "activity"}>
      <QuoteActivity key={activityPeriod} activity={activity} today={todayKey} period={activityPeriod}
        detailsHref={detailsHref} formatAmount={formatAmount} byOwner={byOwner} orderDetailsHref={orderDetailsHref} />
    </div>}
    <div hidden={mode !== "charts"}>
      <div className="recent-quotes-heading">
        <div className="recent-quotes-title">
          <SegmentedControl className="recent-quotes-period arc-workbench-theme" label="报价统计周期" variant="workbench"
            options={periods} value={period} onValueChange={value => {
              if (value === period || (value !== "week" && value !== "month")) return;
              setPeriod(value);
              setSelectedDayKey(fullRange);
              setSelection(undefined);
            }} />
          {data.quantity > 0 && kind !== "bar" && <span className="tabular">{formatQuotePeriod(first.key, last.key)}</span>}
        </div>
        {data.quantity > 0 ? <dl className="recent-quotes-summary">
          <div><dt className="sr-only">发出份数</dt><dd className="tabular">{integer.format(data.quantity)} <span>份</span></dd></div>
          <div><dt className="sr-only">报价合计</dt><dd className="tabular">{formatAmount(data.amount)}</dd></div>
        </dl> : <span className="sales-home-result-count tabular" role="status">{available ? "0 条" : "—"}</span>}
        {data.quantity > 0 && <div className="recent-quotes-picker arc-workbench-theme">
          <Select label="切换图表" hideLabel align="end" options={options} value={kind}
            onValueChange={next => { if (Object.hasOwn(charts, next)) setKind(next as ChartKind); }} />
        </div>}
      </div>
      {!data.quantity && <div className="sales-activity-status" role="status">
        <span>{loading ? "正在读取报价…" : available ? "所选周期暂无已发报价" : "报价数据暂不可用"}</span>
        {available && period === "week" && <button type="button" onClick={() => {
          setPeriod("month"); setSelectedDayKey(fullRange); setSelection(undefined);
        }}>查看本月</button>}
      </div>}
      {data.quantity > 0 && <>
      <div className="recent-quotes-plot arc-workbench-theme" data-chart={kind}
        onClick={kind === "bar" ? selectBarWithPointer : undefined}
        onKeyDown={kind === "bar" ? selectBarWithKeyboard : undefined}>
        <RecentQuoteChart key={kind} kind={kind} data={data} range={brushRange} emptyLabel={emptyLabel}
          onRangeChange={range => {
            setSelection({ today, period, range });
            setSelectedDayKey(fullRange);
          }} />
      </div>
      <footer className="recent-quotes-footer">
        <SegmentedControl className="recent-quotes-days arc-workbench-theme" label="选择报价日期" variant="workbench" fullWidth
          options={dateOptions} value={selectedDay?.key ?? fullRange} onValueChange={setSelectedDayKey} />
        <div className="recent-quotes-footer-actions">
          <div className="recent-quotes-selection tabular" aria-live="polite" aria-atomic="true" role="status" aria-label="报价小计">
            {selectedDay && available ? <>
              <time dateTime={selectedDay.key}>{selectedDay.label}</time>
              <span>{integer.format(selectedDay.value)} 份</span>
              <strong>{formatAmount(selectedDay.amount)}</strong>
            </> : kind === "brush" && <span>当前选区 {formatQuotePeriod(from, through)}</span>}
          </div>
          <a href={detailsHref(selectedDay?.key ?? from, selectedDay?.key ?? through)} className="recent-quotes-details">
            {selectedDay ? "查看当天明细" : "查看报价明细"} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      </footer>
      </>}
    </div>
  </section>;
}

export function mountHomeRecentQuotes(host: HTMLElement, links: RecentQuoteLinks) {
  const root = createRoot(host);
  return (quotes: SentQuoteRecord[], available: boolean, orders: readonly WorkbenchOrder[] | null = null, loading = false) =>
    root.render(<HomeRecentQuotes quotes={quotes} loading={loading} available={available} orders={orders} {...links} />);
}
