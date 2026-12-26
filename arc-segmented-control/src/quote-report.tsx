import { WorkbenchTable, WorkbenchTableHeader, useTableView, workbenchTableAriaSort, workbenchTableRows, type TableField } from "./workbench-table";
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Download, RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { beijingQuoteDayKey, quoteDayMs } from "./recent-quote-data";
import type { WorkbenchOrder } from "./home-order-data";
import { amount, averageDays, dateKey, monthKeys, quoteCents, quoteDay, rate, reportQuoteStatus, reportSections, summarizeQuotes,
  type ReportChart, type ReportPeriod, type ReportQuote, type ReportSection, type ReportTable } from "./quote-report-data";
import { quoteBidResult } from "./quote-record-fields";
import "./quote-report.css";

export type { ReportQuote } from "./quote-report-data";
export type QuoteReportData = {
  quotes: ReportQuote[]; orders: WorkbenchOrder[] | null; loading?: boolean; unavailable?: boolean; listHref?: string; team?: boolean;
  onRefresh?: () => Promise<boolean | void>;
};
type Tab = "all" | "won" | "lost" | "open";
const reportTabs = {
  operating: "经营分析", quotes: "报价分析", people: "人员分析", product: "产品分析", customer: "客户分析",
} as const;
type Analysis = keyof typeof reportTabs;
const categories = [
  { value: "all", label: "全部报价" }, { value: "won", label: "中标明细" },
  { value: "lost", label: "失标明细" }, { value: "open", label: "未结案" },
];
function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="quote-report-card"><h2>{title}</h2>{children}</section>;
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
      <WorkbenchTable><thead><tr>{data.columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{data.rows.length ? data.rows.map(({ key, cells }) => <tr key={key}>
          <th scope="row">{cells[0]}</th>{cells.slice(1).map((cell, index) => <td key={data.columns[index + 1]}>{cell}</td>)}
        </tr>) : <tr><td colSpan={data.columns.length}>{empty}</td></tr>}</tbody>
      </WorkbenchTable>
    </div>
    {data.note && <p className="quote-report-card-note">{data.note}</p>}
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
  </ul> : <p className="quote-report-card-note">{empty}</p>}</Card>;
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

function quoteExportRows(rows: ReportQuote[], now: number) {
  const headings = ["报价编号", "客户", "项目", "项目类型", "报价负责人", "统计日期", "报价状态", "投标结果", "报价金额",
    "输单原因", "搁置原因", "恢复原因"];
  return [headings, ...rows.map(row => [row.code, row.customer, row.subject, row.projectType || "未分类", row.owner,
    quoteDay(row), reportQuoteStatus(row, now), quoteBidResult(row.bidOutcome),
    row.amountCents === null ? "" : (row.amountCents / 100).toFixed(2), row.lossReason || "", row.holdReason || "", row.recoveryReason || ""])];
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

export function QuoteReport({ quotes, orders, loading, unavailable, listHref, team, onRefresh }: QuoteReportData) {
  const [analysis, setAnalysis] = useState<Analysis>("operating");
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [type, setType] = useState("");
  const [customer, setCustomer] = useState("");
  const [owner, setOwner] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  async function refresh() {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    setRefreshNotice("");
    try {
      setRefreshNotice(await onRefresh() === false ? "更新失败，请重试。" : "已更新");
    } catch {
      setRefreshNotice("更新失败，请重试。");
    } finally {
      setRefreshing(false);
    }
  }
  const now = Date.now();
  const today = beijingQuoteDayKey(now);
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
  const detailRows = { all: rows, won, lost, open }[tab];
  const quoteTable = useTableView();
  const quoteFields: TableField<ReportQuote>[] = [
    { key: "code", label: "报价编号", mode: "filter", value: row => row.code },
    { key: "customer", label: "客户 / 项目", mode: "filter", value: row => [row.customer, row.subject] },
    { key: "type", label: "项目类型", mode: "filter", value: row => row.projectType || "未分类" },
    { key: "date", label: "统计日期", mode: "time", value: quoteDay },
    { key: "owner", label: "报价负责人", mode: "filter", value: row => row.owner },
    { key: "stage", label: "报价状态", mode: "filter", value: row => reportQuoteStatus(row, now) },
    { key: "bidOutcome", label: "投标结果", mode: "filter", value: row => quoteBidResult(row.bidOutcome) },
  ];
  const quoteColumns = [...quoteFields, { key: "amount", label: "报价金额" },
    { key: "lossReason", label: "输单原因" }, { key: "holdReason", label: "搁置原因" }, { key: "recoveryReason", label: "恢复原因" }];
  const visibleRows = workbenchTableRows(detailRows, quoteFields, quoteTable);
  const exporting = analysis === "quotes" ? quoteExportRows(visibleRows, now) : (() => {
    const { lead, tables, metrics } = sections[analysis];
    return [
      ...(metrics ? [["指标", "数值"], ...metrics, []] : []),
      ...[lead, ...(tables ?? [])].flatMap(table => [[table.title], table.columns, ...table.rows.map(row => row.cells), []]),
    ];
  })();
  const canExport = ready && (analysis === "quotes" ? visibleRows.length > 0 : sections[analysis].lead.rows.length > 0);
  const empty = loading ? "正在读取报价…" : unavailable ? "暂时无法读取完整的报价数据" : "当前条件下暂无报价";
  const textOptions = (items: string[]) => items.map(item => [item, item] as const);
  const filters = [
    ["项目类型", type, setType, textOptions(selects.types)], ["客户", customer, setCustomer, textOptions(selects.names)],
    ...(team ? [["报价负责人", owner, setOwner, selects.owners] as const] : []),
  ] as const;

  return <div className="quote-report arc-workbench-theme">
    <div className="quote-report-header">
      <div><h1>销售报表</h1></div>
      <div className="quote-report-actions">
        {listHref && <a href={listHref}>返回报价列表</a>}
        <Button variant="secondary" disabled={!canExport} onClick={() => downloadReport(analysis, exporting)}>
          <Download size={15} aria-hidden="true" />导出当前分析
        </Button>
      </div>
    </div>
    <Tabs className="quote-report-navigation" value={analysis} onValueChange={value => setAnalysis(value as Analysis)}>
    <TabsList variant="workbench" aria-label="销售报表分析">
      {Object.entries(reportTabs).map(([key, name]) => <TabsTrigger key={key} value={key}>{name}</TabsTrigger>)}
    </TabsList>
    <div className="quote-report-filters">
      <label>统计期间<select aria-label="统计期间" value={period} onChange={event => setPeriod(event.target.value as ReportPeriod)}>
        <option value="month">本月</option><option value="week">最近 7 天</option>
        <option value="year">本年</option><option value="all">全部时间</option>
      </select></label>
      {filters.map(([label, value, change, options]) => <label key={label}>{label}
        <select aria-label={label} value={value} onChange={event => change(event.target.value)}>
          <option value="">全部</option>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>)}
      <Button variant="secondary" disabled={!onRefresh || refreshing} onClick={() => void refresh()}>
        <RefreshCw size={14} aria-hidden="true" />{refreshing ? "更新中…" : "更新"}
      </Button>
      {refreshNotice && <span role="status">{refreshNotice}</span>}
    </div>
    {Object.entries(sections).map(([key, data]) => <TabsContent key={key} className="quote-report-panel" value={key}>
      {(loading || unavailable) ? <p role="status">{empty}</p> : <AnalysisPanel data={data} empty={empty} />}
    </TabsContent>)}
    <TabsContent className="quote-report-panel" value="quotes">
    <MetricCards metrics={metrics.map(([label, cents]) => [label, amount(cents)])} />
    <p className="quote-report-help">
      <span aria-label="报价转订单率">报价转订单率 {ready ? stats.conversion : "—"}
        {ready && orders ? " （" + stats.orderCount + "/" + stats.sent + "）" : " · 转单记录待接入"}</span>
      {"　"}<span aria-label="中标率">中标率 {ready ? stats.winRate : "—"}
        {ready && won.length + lost.length > 0 ? " （" + won.length + "/" + (won.length + lost.length) + "）" : " · 暂无中标或失标反馈"}</span></p>
    <p className="quote-report-help">近 6 个月趋势随项目类型和客户筛选。未核定金额的草稿只计入报价数。</p>
    <div className="quote-report-trends">
      <Trend title="报价金额月趋势" months={months.map(month => ({ month, value: ready ? quoteCents(monthRows(month)) : null }))} />
      <Trend title="中标金额月趋势" months={months.map(month => ({ month, value: monthOutcome(month, "won") }))} />
      <Trend title="失标金额月趋势" months={months.map(month => ({ month, value: monthOutcome(month, "lost") }))} />
    </div>
    <Card title="按项目类型的中失标分析">
      <div className="quote-report-scroll" tabIndex={0} role="region" aria-label="按项目类型的中失标分析">
        <WorkbenchTable><thead><tr>{["项目类型", "报价数", "中标数", "失标数", "中标金额", "失标金额"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.length ? [...new Set(rows.map(row => row.projectType || "未分类"))].map(group => {
            const match = (row: ReportQuote) => (row.projectType || "未分类") === group;
            const w = won.filter(match), l = lost.filter(match);
            return <tr key={group}><th scope="row">{group}</th><td>{rows.filter(match).length}</td>
              <td>{outcomeAmount(w) === null ? "—" : w.length}</td><td>{outcomeAmount(l) === null ? "—" : l.length}</td>
              <td>{amount(outcomeAmount(w))}</td><td>{amount(outcomeAmount(l))}</td></tr>;
          }) : <tr><td colSpan={6}>{empty}</td></tr>}</tbody>
        </WorkbenchTable>
      </div>
    </Card>
    <AnalysisTable empty={empty} data={{
      title: "报价效率", columns: ["指标", "数值"],
      rows: [
        { key: "issue", cells: ["平均建单到首次发送", ready ? averageDays(rows, "createdAt", "sentAt") : "—"] },
        { key: "feedback", cells: ["首轮客户反馈平均时长", ready ? averageDays(rows, "sentAt", "firstFeedbackAt") : "—"] },
      ],
      note: "仅使用完整的建单、发送和反馈时间记录。",
    }} />
    <AnalysisTable empty={empty} data={{
      title: "报价金额区间分析", columns: ["首次发出报价金额", "报价数", "中标数", "中标率", "平均报价金额"],
      rows: issued.length ? ranges.map(([key, from, to]) => {
        const group = issued.filter(row => row.sentAmountCents! >= from && row.sentAmountCents! < to);
        const summary = summarizeQuotes(group, null);
        return { key, cells: [key, group.length, summary.won, rate(summary.won, summary.won + summary.lost),
          amount(group.length ? Math.round(group.reduce((total, row) => total + row.sentAmountCents!, 0) / group.length) : null)] };
      }) : [],
      note: "只统计已登记首次发出金额的报价。",
    }} />
    <AnalysisTable empty={ready ? "暂无已发出至少 3 天且未登记客户反馈的报价" : empty} data={{
      title: "待跟进报价", columns: ["报价编号", "客户", "报价负责人", "首次发出日期", "报价金额"],
      rows: awaitingFeedback.map(row => ({ key: row.key, cells: [row.code, row.customer, row.owner, dateKey(row.sentAt), amount(row.amountCents)] })),
    }} />
    {lost.length > 0 && <AnalysisTable empty={empty} data={{
      title: "失标反馈", columns: ["报价编号", "客户", "报价负责人", "登记原因"],
      rows: lost.map(row => ({ key: row.key, cells: [row.code, row.customer, row.owner, row.outcomeNote || "—"] })),
    }} />}
    <Card title="报价明细">
      <div className="quote-report-tabs"><SegmentedControl label="报价明细范围" variant="workbench" options={categories}
        value={tab} onValueChange={value => setTab(value as Tab)} /></div>
      <div className="quote-report-scroll" tabIndex={0} role="region" aria-label="报价明细">
        <table data-workbench-table-managed=""><thead><tr>{quoteColumns.map(column => {
          const field = quoteFields.find(item => item.key === column.key);
          return <th key={column.key} scope="col" aria-sort={workbenchTableAriaSort(field, quoteTable.sort)}>
            {field ? <WorkbenchTableHeader field={field} rows={detailRows} view={quoteTable} /> : column.label}
          </th>;
        })}</tr></thead>
          <tbody>{visibleRows.length ? visibleRows.map(row => <tr key={row.key}>
            <th scope="row">{row.href ? <a href={row.href}>{row.code}</a> : row.code}</th>
            <td>{row.customer}<small>{row.subject}</small></td><td>{row.projectType || "未分类"}</td>
            <td>{quoteDay(row)}</td><td>{row.owner}</td><td>{reportQuoteStatus(row, now)}</td>
            <td>{quoteBidResult(row.bidOutcome) || "—"}</td><td>{amount(row.amountCents)}</td>
            <td>{row.lossReason || "—"}</td><td>{row.holdReason || "—"}</td><td>{row.recoveryReason || "—"}</td>
          </tr>) : <tr><td colSpan={7}>{ready && detailRows.length ? "没有符合筛选条件的报价。" : empty}</td></tr>}</tbody>
        </table>
      </div>
    </Card>
    <p className="quote-report-help">已发送报价按首次发送日期归期，未发送报价按建档日期归期。每份报价只计一次。</p>
    </TabsContent>
    </Tabs>
  </div>;
}

export function mountQuoteReport(host: HTMLElement) {
  const root = createRoot(host);
  return (visible: boolean, data: QuoteReportData) => root.render(visible ? <QuoteReport {...data} /> : null);
}
