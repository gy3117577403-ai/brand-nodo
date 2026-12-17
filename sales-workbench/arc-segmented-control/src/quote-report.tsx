import { useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Download, RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { beijingQuoteDayKey, quoteDayMs } from "./recent-quote-data";
import type { WorkbenchOrder } from "./home-order-data";
import { amount, averageDays, dateKey, monthKeys, quoteCents, quoteDay, rate, reportSections, summarizeQuotes,
  type ReportChart, type ReportPeriod, type ReportQuote, type ReportSection, type ReportTable } from "./quote-report-data";
import "./quote-report.css";

export type { ReportQuote } from "./quote-report-data";
export type QuoteReportData = {
  quotes: ReportQuote[]; orders: WorkbenchOrder[] | null; loading?: boolean; unavailable?: boolean; shortcutsHref?: string; team?: boolean;
  onRefresh?: () => Promise<boolean | void>;
  fulfillment?: (host: HTMLDivElement, filters: HTMLDivElement) => void;
  initialAnalysis?: string;
  initialQuoteStatus?: string | null;
  onAnalysis?: (tab: string) => void;
};
type Tab = "all" | "won" | "lost" | "open";
const reportTabs = {
  operating: "订单分析", quotes: "报价分析", people: "人员分析", product: "产品分析", customer: "客户分析",
} as const;
type Analysis = keyof typeof reportTabs;
type ReportTab = Analysis | "fulfillment";
const categories = [
  { value: "all", label: "全部报价" }, { value: "won", label: "中标明细" },
  { value: "lost", label: "失标明细" }, { value: "open", label: "未结案" },
];
function Card({ title, controls, children }: { title: string; controls?: ReactNode; children: ReactNode }) {
  return <section className="quote-report-card">
    <header className="quote-report-card-heading"><h2>{title}</h2>{controls}</header>
    {children}
  </section>;
}

function Trend({ title, months }: { title: string; months: { month: string; value: number | null }[] }) {
  const max = Math.max(1, ...months.map(row => row.value ?? 0));
  return <Card title={title}><ol className="quote-report-trend">
    {months.map(row => <li key={row.month}>
      <span className="quote-report-bar" style={{ height: (row.value ?? 0) / max * 100 + "%" }} aria-hidden="true" />
      <span>{row.month.slice(5)} 月</span><strong>{amount(row.value)}</strong>
    </li>)}
  </ol></Card>;
}

function MetricCards({ metrics }: { metrics: [string, string | number][] }) {
  return <dl className="quote-report-metrics">{metrics.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function AnalysisTable({ data, empty }: { data: ReportTable; empty: string }) {
  return <Card title={data.title}>
    <div className="quote-report-scroll" tabIndex={0} role="region" aria-label={data.title}>
      <table><thead><tr>{data.columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{data.rows.length ? data.rows.map(({ key, cells }) => <tr key={key}>
          <th scope="row">{cells[0]}</th>{cells.slice(1).map((cell, index) => <td key={data.columns[index + 1]}>{cell}</td>)}
        </tr>) : <tr><td colSpan={data.columns.length}>{empty}</td></tr>}</tbody>
      </table>
    </div>
  </Card>;
}

function Breakdown({ chart, empty }: { chart: ReportChart; empty: string }) {
  const max = chart.scale ?? Math.max(1, ...chart.rows.map(row => row.value ?? 0));
  return <Card title={chart.title}>{chart.rows.length ? <ul className="quote-report-breakdown">
    {chart.rows.map(({ key, label, value }) => <li key={key}>
      <span>{label}</span><span className="quote-report-track" aria-hidden="true">
        <span style={{ width: ((value ?? 0) / max * 100) + "%" }} /></span>
      <strong>{value === null ? "—" : chart.format(value)}</strong>
    </li>)}
  </ul> : <p className="quote-report-empty" role="status">{empty}</p>}</Card>;
}

function AnalysisPanel({ data, empty }: { data: ReportSection; empty: string }) {
  return <>
    {data.metrics && <MetricCards metrics={data.metrics} />}
    {data.charts && <div className="quote-report-analysis-charts">
      {data.charts.map(chart => chart.monthly
        ? <Trend key={chart.title} title={chart.title} months={chart.rows.map(row => ({ month: row.key, value: row.value }))} />
        : <Breakdown key={chart.title} chart={chart} empty={empty} />)}
    </div>}
    <AnalysisTable data={data.lead} empty={empty} />
    {data.tables?.map(table => <AnalysisTable key={table.title} data={table} empty={empty} />)}
  </>;
}

function quoteExportRows(rows: ReportQuote[]) {
  const headings = ["报价编号", "客户", "项目", "项目类型", "业务员", "统计日期", "阶段", "结果", "报价金额"];
  return [headings, ...rows.map(row => [row.code, row.customer, row.subject, row.projectType || "未分类", row.owner,
    quoteDay(row), row.stage, row.outcome === "won" ? "中标" : row.outcome === "lost" ? "失标" : "未结案",
    row.amountCents === null ? "" : (row.amountCents / 100).toFixed(2)])];
}

function downloadReport(analysis: Analysis, rows: (string | number)[][]) {
  const csv = rows.map(row => row.map(value => {
    const cell = String(value);
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "销售" + reportTabs[analysis] + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function QuoteReport({ quotes, orders, loading, unavailable, shortcutsHref, team, onRefresh,
  fulfillment, initialAnalysis, initialQuoteStatus, onAnalysis }: QuoteReportData) {
  const [analysis, setAnalysis] = useState<ReportTab>(() => initialAnalysis &&
    (Object.hasOwn(reportTabs, initialAnalysis) || (initialAnalysis === "fulfillment" && fulfillment))
    ? initialAnalysis as ReportTab : "operating");
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [type, setType] = useState("");
  const [customer, setCustomer] = useState("");
  const [owner, setOwner] = useState("");
  const [tab, setTab] = useState<Tab>(initialQuoteStatus === "lost" ? "lost" : "all");
  const fulfillmentFilters = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  async function refresh() {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    setRefreshNotice("");
    try {
      if (await onRefresh() === false) setRefreshNotice("更新失败，请重试。");
    } catch {
      setRefreshNotice("更新失败，请重试。");
    } finally {
      setRefreshing(false);
    }
  }
  const today = beijingQuoteDayKey(Date.now());
  const since = { week: beijingQuoteDayKey(Date.now() - 6 * quoteDayMs), month: today.slice(0, 7) + "-01",
    year: today.slice(0, 4) + "-01-01", all: "0000-01-01" }[period];
  const filtered = quotes.filter(row => (!type || type === (row.projectType || "未分类")) && (!customer || customer === row.customer)
    && (!owner || owner === row.ownerId));
  const selects = {
    types: [...new Set(quotes.map(row => row.projectType || "未分类"))].sort(),
    names: [...new Set(quotes.map(row => row.customer).filter(Boolean))].sort(),
    owners: [...new Map(quotes.map(row => [row.ownerId, row.owner])).entries()].sort((a, b) => a[1].localeCompare(b[1], "zh-CN")),
  };
  const rows = filtered.filter(row => {
    const day = quoteDay(row);
    return day >= since && day <= today;
  }).sort((a, b) => quoteDay(b).localeCompare(quoteDay(a)) || b.code.localeCompare(a.code));
  const ready = !loading && !unavailable;
  const { converted, ...sections } = reportSections(ready ? filtered : [], ready ? rows : [], ready ? orders : null, since, today, Boolean(team));
  const stats = summarizeQuotes(rows, converted);
  const won = rows.filter(row => row.outcome === "won");
  const lost = rows.filter(row => row.outcome === "lost");
  const open = rows.filter(row => !row.outcome);
  const outcomeAmount = (items: ReportQuote[], hasFeedback = won.length + lost.length > 0) =>
    ready && hasFeedback ? quoteCents(items) : null;
  const months = monthKeys(today, 6);
  const monthRows = (key: string) => filtered.filter(row => quoteDay(row).startsWith(key));
  const monthOutcome = (key: string, outcome: ReportQuote["outcome"]) => {
    const decided = monthRows(key).filter(row => row.outcome);
    return outcomeAmount(decided.filter(row => row.outcome === outcome), decided.length > 0);
  };
  const issued = ready ? rows.filter(row => row.sentAt && row.sentAmountCents !== undefined) : [];
  const ranges: [string, number, number][] = [
    ["低于 ¥5,000", 0, 500_000], ["¥5,000 至 ¥20,000", 500_000, 2_000_001],
    ["高于 ¥20,000", 2_000_001, Infinity],
  ];
  const followupBefore = beijingQuoteDayKey(Date.now() - 3 * quoteDayMs);
  const awaitingFeedback = ready ? rows.filter(row => row.sentAt && dateKey(row.sentAt) <= followupBefore && !row.firstFeedbackAt) : [];
  const metrics: [string, number | null][] = [
    ["总报价金额", ready ? quoteCents(rows) : null], ["未结案报价金额", ready ? quoteCents(open) : null],
    ["中标金额", outcomeAmount(won)], ["失标金额", outcomeAmount(lost)],
  ];
  const visibleRows = { all: rows, won, lost, open }[tab];
  const exporting = analysis === "fulfillment" ? [] : analysis === "quotes" ? quoteExportRows(visibleRows) : (() => {
    const { lead, tables, metrics } = sections[analysis];
    return [
      ...(metrics ? [["指标", "数值"], ...metrics, []] : []),
      ...[lead, ...(tables ?? [])].flatMap(table => [[table.title], table.columns, ...table.rows.map(row => row.cells), []]),
    ];
  })();
  const canExport = ready && analysis !== "fulfillment" && (analysis === "quotes" ? visibleRows.length > 0 : sections[analysis].lead.rows.length > 0);
  const empty = loading ? "正在读取报价…" : unavailable ? "暂时无法读取完整的报价数据" : "当前条件下暂无报价";
  const textOptions = (items: string[]) => items.map(item => [item, item] as const);
  const filters = [
    ["项目类型", type, setType, textOptions(selects.types)], ["客户", customer, setCustomer, textOptions(selects.names)],
    ...(team ? [["业务员", owner, setOwner, selects.owners] as const] : []),
  ] as const;

  return <div className="quote-report arc-workbench-theme">
    <div className="quote-report-header">
      {shortcutsHref ? <nav className="sales-record-path" aria-label="当前位置">
        <a href={shortcutsHref}>工作台</a>
        <span aria-hidden="true">›</span>
        <h1 className="workspace-title" aria-current="page">数据报表</h1>
      </nav> : <h1 className="workspace-title">数据报表</h1>}
      {analysis === "fulfillment" ? (
        <div className="quote-report-filters fo-toolbar" role="group" aria-label="履约分析筛选" ref={fulfillmentFilters} />
      ) : (
        <div className="quote-report-filters" role="group" aria-label="数据报表筛选">
          <Select label="统计期间" hideLabel value={period} onValueChange={value => setPeriod(value as ReportPeriod)}
            options={[{ value: "month", label: "本月" }, { value: "week", label: "最近 7 天" },
              { value: "year", label: "本年" }, { value: "all", label: "全部时间" }]} />
          {filters.map(([label, value, change, options]) => <Select key={label} label={label} hideLabel
            value={value || "all"} onValueChange={selected => change(selected === "all" ? "" : selected)}
            options={[{ value: "all", label: "全部" + label }, ...options.map(([id, name]) => ({ value: id, label: name }))]} />)}
          <Button variant="secondary" disabled={!onRefresh || refreshing} onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" />{refreshing ? "更新中…" : "更新"}
          </Button>
          {refreshNotice && <span role="status">{refreshNotice}</span>}
          <Button className="quote-report-export" variant="secondary" disabled={!canExport}
            onClick={() => downloadReport(analysis, exporting)}>
            <Download size={15} aria-hidden="true" />导出当前分析
          </Button>
        </div>
      )}
    </div>
    <Tabs className="quote-report-navigation" value={analysis} onValueChange={value => {
      setAnalysis(value as ReportTab);
      onAnalysis?.(value);
    }}>
    <TabsList variant="workbench" aria-label="数据报表分析">
      {Object.entries(reportTabs).map(([key, name]) => <TabsTrigger key={key} value={key}>{name}</TabsTrigger>)}
      {fulfillment && <TabsTrigger value="fulfillment">履约分析</TabsTrigger>}
    </TabsList>
    {analysis === "fulfillment" && fulfillment && <TabsContent value="fulfillment" className="quote-report-panel">
      <div className="fo-report" ref={node => {
        if (node && fulfillmentFilters.current) fulfillment(node, fulfillmentFilters.current);
      }} />
    </TabsContent>}
    {Object.entries(sections).map(([key, data]) => <TabsContent key={key} className="quote-report-panel" value={key}>
      {(loading || unavailable) ? <p role="status">{empty}</p> : <AnalysisPanel data={data} empty={empty} />}
    </TabsContent>)}
    <TabsContent className="quote-report-panel" value="quotes">
    <MetricCards metrics={metrics.map(([label, cents]) => [label, amount(cents)])} />
    <p className="quote-report-rates">
      <span aria-label="转订单率">转订单率 {ready ? stats.conversion : "—"}
        {ready && orders && " （" + stats.orderCount + "/" + stats.sent + "）"}</span>
      {"　"}<span aria-label="中标率">中标率 {ready ? stats.winRate : "—"}
        {ready && won.length + lost.length > 0 && " （" + won.length + "/" + (won.length + lost.length) + "）"}</span></p>
    <div className="quote-report-trends">
      <Trend title="报价金额月趋势" months={months.map(month => ({ month, value: ready ? quoteCents(monthRows(month)) : null }))} />
      <Trend title="中标金额月趋势" months={months.map(month => ({ month, value: monthOutcome(month, "won") }))} />
      <Trend title="失标金额月趋势" months={months.map(month => ({ month, value: monthOutcome(month, "lost") }))} />
    </div>
    <Card title="按项目类型的中失标分析">
      <div className="quote-report-scroll" tabIndex={0} role="region" aria-label="按项目类型的中失标分析">
        <table><thead><tr>{["项目类型", "报价数", "中标数", "失标数", "中标金额", "失标金额"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.length ? [...new Set(rows.map(row => row.projectType || "未分类"))].map(group => {
            const match = (row: ReportQuote) => (row.projectType || "未分类") === group;
            const w = won.filter(match), l = lost.filter(match);
            return <tr key={group}><th scope="row">{group}</th><td>{rows.filter(match).length}</td>
              <td>{outcomeAmount(w) === null ? "—" : w.length}</td><td>{outcomeAmount(l) === null ? "—" : l.length}</td>
              <td>{amount(outcomeAmount(w))}</td><td>{amount(outcomeAmount(l))}</td></tr>;
          }) : <tr><td colSpan={6}>{empty}</td></tr>}</tbody>
        </table>
      </div>
    </Card>
    <AnalysisTable empty={empty} data={{
      title: "报价效率", columns: ["指标", "数值"],
      rows: [
        { key: "issue", cells: ["平均建单到首次发送", ready ? averageDays(rows, "createdAt", "sentAt") : "—"] },
        { key: "feedback", cells: ["首轮客户反馈平均时长", ready ? averageDays(rows, "sentAt", "firstFeedbackAt") : "—"] },
      ],
    }} />
    <AnalysisTable empty={empty} data={{
      title: "报价金额区间分析", columns: ["首次发出报价金额", "报价数", "中标数", "中标率", "平均报价金额"],
      rows: issued.length ? ranges.map(([key, from, to]) => {
        const group = issued.filter(row => row.sentAmountCents! >= from && row.sentAmountCents! < to);
        const summary = summarizeQuotes(group, null);
        return { key, cells: [key, group.length, summary.won, rate(summary.won, summary.won + summary.lost),
          amount(group.length ? Math.round(group.reduce((total, row) => total + row.sentAmountCents!, 0) / group.length) : null)] };
      }) : [],
    }} />
    <AnalysisTable empty={ready ? "暂无已发出至少 3 天且未登记客户反馈的报价" : empty} data={{
      title: "待跟进报价", columns: ["报价编号", "客户", "业务员", "首次发出日期", "报价金额"],
      rows: awaitingFeedback.map(row => ({ key: row.key, cells: [row.code, row.customer, row.owner, dateKey(row.sentAt), amount(row.amountCents)] })),
    }} />
    {lost.length > 0 && <AnalysisTable empty={empty} data={{
      title: "失标反馈", columns: ["报价编号", "客户", "业务员", "登记原因"],
      rows: lost.map(row => ({ key: row.key, cells: [row.code, row.customer, row.owner, row.outcomeNote || "—"] })),
    }} />}
    <Card title="报价明细" controls={<SegmentedControl label="报价明细范围" variant="workbench" options={categories}
      value={tab} onValueChange={value => setTab(value as Tab)} />}>
      <div className="quote-report-scroll" tabIndex={0} role="region" aria-label="报价明细">
        <table><thead><tr>{["报价编号", "客户 / 项目", "项目类型", "统计日期", "业务员", "报价阶段", "报价金额"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{visibleRows.length ? visibleRows.map(row => <tr key={row.key}>
            <th scope="row">{row.href ? <a href={row.href}>{row.code}</a> : row.code}</th>
            <td>{row.customer}<small>{row.subject}</small></td><td>{row.projectType || "未分类"}</td>
            <td>{quoteDay(row)}</td><td>{row.owner}</td><td>{row.stage}</td><td>{amount(row.amountCents)}</td>
          </tr>) : <tr><td colSpan={7}>{empty}</td></tr>}</tbody>
        </table>
      </div>
    </Card>
    </TabsContent>
    </Tabs>
  </div>;
}

export function mountQuoteReport(host: HTMLElement) {
  const root = createRoot(host);
  return (visible: boolean, data: QuoteReportData) => root.render(visible ? <QuoteReport {...data} /> : null);
}
