import { WorkbenchTable, WorkbenchTableHeader, useTableView, workbenchTableAriaSort, workbenchTableRows, type TableField } from "./workbench-table";
import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as Popover from "@radix-ui/react-popover";
import { Download, Filter, RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { beijingQuoteDayKey, quoteDayMs } from "./recent-quote-data";
import { amount, averageDays, dateKey, monthKeys, quoteCents, quoteDay, rate, reportQuoteStatus, reportSections, summarizeQuotes,
  type ReportChart, type ReportPeriod, type ReportQuote, type ReportSection, type ReportTable } from "./quote-report-data";
import { useCustomers } from "./customers-api";
import { complaintStatuses, filterComplaints, summarizeComplaints, type ReportComplaint } from "./complaint-report-data";
import { CustomerBoardPanel } from "./customer-board";
import { buildCustomerBoard, type CustomerBoardOrder, type CustomerBoardQuote } from "./customer-board-data";
import { CustomerTable } from "./customer-table";
import { customerCell, defaultCustomerColumns, defaultCustomerSort, filterAndSortCustomers, initialCustomerFilters,
  loadCustomerColumns, visibleCustomerColumns, type CustomerColumns } from "./customer-table-data";
import type { SortState } from "./arc/sortable-data-table/sortable-data-table";
import { quoteBidResult } from "./quote-record-fields";
import "./quote-report.css";

export type { ReportQuote } from "./quote-report-data";
export type QuoteReportData = {
  quotes: CustomerBoardQuote[]; orders: CustomerBoardOrder[] | null; loading?: boolean; unavailable?: boolean; shortcutsHref?: string; team?: boolean;
  complaints?: ReportComplaint[];
  complaintState?: "ready" | "loading" | "unavailable";
  customerHref: (id: string) => string;
  customerOwnerName: (id: string) => string;
  contractsReady: boolean;
  customerOwners?: readonly string[];
  customerSettingsKey?: string;
  onRefresh?: () => Promise<boolean | void>;
  customerBoardPage?: boolean;
  initialAnalysis?: string;
  initialQuoteStatus?: string | null;
  onQuoteStatus?: (tab: Tab) => void;
  onAnalysis?: (tab: string) => void;
};
type Tab = "all" | "followup" | "won" | "lost" | "hold" | "open";
const reportTabs = {
  operating: "订单看板", quotes: "报价看板", people: "人员看板", product: "产品看板", customer: "客户看板", complaints: "客诉看板",
} as const;
type Analysis = keyof typeof reportTabs;
const reportPeriods: Record<ReportPeriod, string> = { month: "本月", week: "最近 7 天", year: "本年", all: "全部时间" };
const periodOptions = Object.entries(reportPeriods).map(([value, label]) => ({ value, label }));
const categories = [
  { value: "all", label: "全部报价" }, { value: "followup", label: "待跟进报价" }, { value: "won", label: "中标明细" },
  { value: "lost", label: "输单明细" }, { value: "hold", label: "搁置明细" }, { value: "open", label: "未结案" },
];
const quoteDetailEmpty: Partial<Record<Tab, string>> = {
  followup: "暂无已发出至少 3 天且未登记客户反馈的报价",
  lost: "当前条件下暂无输单报价",
  hold: "当前条件下暂无搁置报价",
};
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
      <WorkbenchTable><thead><tr>{data.columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{data.rows.length ? data.rows.map(({ key, cells, href }) => <tr key={key}>
          <th scope="row">{href ? <a href={href}>{cells[0]}</a> : cells[0]}</th>{cells.slice(1).map((cell, index) => <td key={data.columns[index + 1]}>{cell}</td>)}
        </tr>) : <tr><td colSpan={data.columns.length}>{empty}</td></tr>}</tbody>
      </WorkbenchTable>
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

function quoteExportRows(rows: ReportQuote[], dateLabel: string, now: number) {
  const headings = ["报价编号", "客户", "项目", "项目类型", "报价负责人", dateLabel, "报价状态", "投标结果",
    "报价金额", "状态登记日期", "输单原因", "搁置原因", "恢复原因"];
  return [headings, ...rows.map(row => [row.code, row.customer, row.subject, row.projectType || "未分类", row.owner,
    quoteDay(row), reportQuoteStatus(row, now), quoteBidResult(row.bidOutcome),
    row.amountCents === null ? "" : (row.amountCents / 100).toFixed(2), dateKey(row.dispositionAt),
    row.lossReason || "", row.holdReason || "", row.recoveryReason || ""])];
}

function downloadReport(title: string, rows: (string | number)[][]) {
  const csv = rows.map(row => row.map(value => {
    const cell = String(value);
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "销售" + title + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function QuoteReport({ quotes, orders, loading, unavailable, shortcutsHref, team, onRefresh,
  customerBoardPage = false, initialAnalysis, initialQuoteStatus, onQuoteStatus, onAnalysis, customerHref, customerOwnerName,
  contractsReady, customerOwners, customerSettingsKey, complaints = [], complaintState = "unavailable" }: QuoteReportData) {
  const routeAnalysis: Analysis = customerBoardPage ? "customer"
    : initialAnalysis && Object.hasOwn(reportTabs, initialAnalysis) ? initialAnalysis as Analysis : "operating";
  const [analysis, setAnalysis] = useState<Analysis>(routeAnalysis);
  useEffect(() => setAnalysis(routeAnalysis), [routeAnalysis]);
  const onCustomerBoard = analysis === "customer";
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [customerFilters, setCustomerFilters] = useState(initialCustomerFilters);
  const [customerSort, setCustomerSort] = useState<SortState>(defaultCustomerSort);
  const [customerColumns, setCustomerColumns] = useState(() => loadCustomerColumns(customerSettingsKey));
  const pageTitle = "数据看板";
  const directory = useCustomers(onCustomerBoard);
  const [type, setType] = useState("");
  const [customer, setCustomer] = useState("");
  const [owner, setOwner] = useState("");
  const [complaintCustomer, setComplaintCustomer] = useState("");
  const [complaintStatus, setComplaintStatus] = useState("");
  const [tab, setTab] = useState<Tab>(() => categories.some(category => category.value === initialQuoteStatus)
    ? initialQuoteStatus as Tab : "all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  function saveCustomerColumns(columns: CustomerColumns) {
    setCustomerColumns(columns);
    if (customerSettingsKey) {
      try { localStorage.setItem(customerSettingsKey, JSON.stringify(columns)); } catch { /* Keep the current session usable. */ }
    }
  }
  function resetCustomerTable() {
    setCustomerFilters(initialCustomerFilters);
    setCustomerSort(defaultCustomerSort);
    saveCustomerColumns({ ...customerColumns, shown: defaultCustomerColumns.shown, removedSystemColumns: [] });
    void refresh();
  }
  async function refresh() {
    if ((!onRefresh && !onCustomerBoard) || refreshing) return;
    setRefreshing(true);
    setRefreshNotice("");
    try {
      const [result] = await Promise.all([onRefresh?.(), onCustomerBoard ? directory.reload() : undefined]);
      if (result === false) setRefreshNotice("更新失败，请重试。");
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
  const { converted, operating, people, product } = reportSections(ready ? filtered : [], ready ? rows : [], ready ? orders : null, since, today, Boolean(team));
  const sections = { operating, people, product };
  const stats = summarizeQuotes(rows, converted);
  const won = rows.filter(row => row.outcome === "won");
  const lost = rows.filter(row => row.outcome === "lost");
  const open = rows.filter(row => !row.outcome && row.stage !== "搁置");
  const dispositionRows = (stage: string) => filtered.filter(row => {
    const day = dateKey(row.dispositionAt) || quoteDay(row);
    return row.stage === stage && day >= since && day <= today;
  }).sort((left, right) => (dateKey(right.dispositionAt) || quoteDay(right))
    .localeCompare(dateKey(left.dispositionAt) || quoteDay(left)) || right.code.localeCompare(left.code));
  const losses = dispositionRows("输单");
  const holds = dispositionRows("搁置");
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
  const detailRows = { all: rows, followup: awaitingFeedback, won, lost: losses, hold: holds, open }[tab];
  const quoteDateLabel = tab === "followup" ? "首次发出日期" : "统计日期";
  const quoteTable = useTableView();
  const quoteFields: TableField<ReportQuote>[] = [
    { key: "code", label: "报价编号", mode: "filter", value: row => row.code },
    { key: "customer", label: "客户 / 项目", mode: "filter", value: row => [row.customer, row.subject] },
    { key: "type", label: "项目类型", mode: "filter", value: row => row.projectType || "未分类" },
    { key: "date", label: quoteDateLabel, mode: "time", value: quoteDay },
    { key: "owner", label: "报价负责人", mode: "filter", value: row => row.owner },
    { key: "stage", label: "报价状态", mode: "filter", value: row => reportQuoteStatus(row, now) },
    { key: "bidOutcome", label: "投标结果", mode: "filter", value: row => quoteBidResult(row.bidOutcome) },
    { key: "dispositionAt", label: "状态登记日期", mode: "time", value: row => row.dispositionAt },
  ];
  const quoteColumns = [...quoteFields.slice(0, -1), { key: "amount", label: "报价金额" }, quoteFields.at(-1)!,
    { key: "lossReason", label: "输单原因" }, { key: "holdReason", label: "搁置原因" }, { key: "recoveryReason", label: "恢复原因" }];
  const visibleRows = workbenchTableRows(detailRows, quoteFields, quoteTable);
  const customerBoard = onCustomerBoard && ready && directory.loaded
    ? buildCustomerBoard(customerOwners ? directory.items.filter(item => customerOwners.includes(item.ownerId)) : directory.items,
      quotes, orders, today, since, customerOwnerName, contractsReady)
    : null;
  const displayedCustomerColumns = visibleCustomerColumns(customerColumns);
  const customerRows = customerBoard ? filterAndSortCustomers(customerBoard.rows, customerFilters, customerSort, customerColumns) : [];
  const isComplaintBoard = !onCustomerBoard && analysis === "complaints";
  const complaintRows = isComplaintBoard && complaintState === "ready"
    ? filterComplaints(complaints, period, since, today, complaintCustomer, complaintStatus) : [];
  const complaintReport = summarizeComplaints(complaintRows);
  const visibleSection = analysis === "quotes" || analysis === "customer" ? null : analysis === "complaints" ? complaintReport : sections[analysis];
  const exporting = onCustomerBoard ? [
    displayedCustomerColumns.map(column => column.label),
    ...customerRows.map(row => displayedCustomerColumns.map(column => customerCell(column, row, customerColumns))),
  ]
    : visibleSection === null ? quoteExportRows(visibleRows, quoteDateLabel, now) : (() => {
    const { lead, tables, metrics } = visibleSection;
    return [
      ...(metrics ? [["指标", "数值"], ...metrics, []] : []),
      ...[lead, ...(tables ?? [])].flatMap(table => [[table.title], table.columns, ...table.rows.map(row => row.cells), []]),
    ];
  })();
  const reportReady = isComplaintBoard ? complaintState === "ready" : ready;
  const reportRows = visibleSection ? visibleSection.lead.rows.length : visibleRows.length;
  const canExport = reportReady && (onCustomerBoard ? customerRows.length : reportRows) > 0;
  const empty = loading ? "正在读取报价…" : unavailable ? "暂时无法读取完整的报价数据" : "当前条件下暂无报价";
  const textOptions = (items: string[]) => items.map(item => [item, item] as const);
  const filters = onCustomerBoard ? [] : isComplaintBoard ? [
    ["客户", complaintCustomer, setComplaintCustomer,
      textOptions([...new Set(complaints.map(row => row.customer).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN")))],
    ["处理状态", complaintStatus, setComplaintStatus, textOptions(complaintStatuses(complaints))],
  ] as const : [
    ["项目类型", type, setType, textOptions(selects.types)], ["客户", customer, setCustomer, textOptions(selects.names)],
    ...(team ? [["报价负责人", owner, setOwner, selects.owners] as const] : []),
  ] as const;
  const activeFilters = Number(period !== "month") + filters.filter(([, value]) => value).length;
  const periodFilter = <Select label="统计期间" value={period}
    onValueChange={value => setPeriod(value as ReportPeriod)} options={periodOptions} />;

  return <div className="quote-report arc-workbench-theme" data-report={onCustomerBoard ? "customer" : undefined}>
    <div className="quote-report-header">
      {shortcutsHref ? <nav className="sales-record-path" aria-label="当前位置">
        <a href={shortcutsHref}>工作台</a>
        <span aria-hidden="true">›</span>
        <h1 className="workspace-title" aria-current="page">{pageTitle}</h1>
      </nav> : <h1 className="workspace-title">{pageTitle}</h1>}
      <div className="quote-report-filters" role="group" aria-label={pageTitle + "筛选"}>
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button variant="secondary">
              <Filter size={15} aria-hidden="true" />{activeFilters ? `筛选（${activeFilters}）` : "筛选"}
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="quote-report-filter-panel arc-workbench-theme" aria-label="筛选数据看板"
              align="end" sideOffset={8} collisionPadding={12}>
              {periodFilter}
              {filters.map(([label, value, change, options]) => <Select key={label} label={label}
                value={value || "all"} onValueChange={selected => change(selected === "all" ? "" : selected)}
                options={[{ value: "all", label: "全部" + label }, ...options.map(([id, name]) => ({ value: id, label: name }))]} />)}
              <div className="quote-report-filter-actions">
                <Button variant="ghost" size="sm" disabled={!activeFilters} onClick={() => {
                  setPeriod("month");
                  for (const [, , change] of filters) change("");
                }}>恢复默认</Button>
                <Popover.Close asChild><Button size="sm">完成</Button></Popover.Close>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <Button className="quote-report-refresh" variant="secondary"
          aria-label="更新" title="更新" disabled={!onRefresh || refreshing} onClick={() => void refresh()}>
          <RefreshCw size={15} aria-hidden="true" />
        </Button>
        {refreshNotice && <span role="status">{refreshNotice}</span>}
        <Button className="quote-report-export" variant="secondary" disabled={!canExport}
          aria-label={onCustomerBoard ? "下载客户明细" : "下载当前看板"}
          title={onCustomerBoard ? "下载客户明细" : "下载当前看板"} onClick={() => downloadReport(reportTabs[analysis], exporting)}>
          <Download size={16} aria-hidden="true" />
        </Button>
      </div>
    </div>
    <Tabs className="quote-report-navigation" value={analysis} onValueChange={value => {
      setAnalysis(value as Analysis);
      onAnalysis?.(value);
    }}>
    <TabsList variant="workbench" aria-label="数据看板分类">
      {Object.entries(reportTabs).map(([key, name]) => <TabsTrigger key={key} value={key}>{name}</TabsTrigger>)}
    </TabsList>
    <TabsContent className="quote-report-panel" value="customer">
      {customerBoard ? <CustomerBoardPanel data={customerBoard} customerHref={customerHref}
        customerList={<CustomerTable rows={customerRows} source={customerBoard.rows} columns={displayedCustomerColumns}
          config={customerColumns} filters={customerFilters} sort={customerSort} updating={refreshing}
          customerHref={customerHref} onFilters={setCustomerFilters} onSort={setCustomerSort}
          onColumns={saveCustomerColumns} onReset={resetCustomerTable} />}
        periodLabel={reportPeriods[period]} />
        : <p role="status">{directory.error || (!ready ? empty : "正在加载客户档案…")}</p>}
    </TabsContent>
    {Object.entries(sections).map(([key, data]) => <TabsContent key={key} className="quote-report-panel" value={key}>
      {(loading || unavailable) ? <p role="status">{empty}</p> : <AnalysisPanel data={data} empty={empty} />}
      {key === "product" && ready && data.lead.note && <p>{data.lead.note}</p>}
    </TabsContent>)}
    <TabsContent className="quote-report-panel" value="complaints">
      {complaintState === "ready" ? <>
        <p>按客诉登记日期统计，处理状态和预警以当前记录为准。</p>
        <AnalysisPanel data={complaintReport} empty="当前条件下暂无客诉" />
      </> : <p role="status">{complaintState === "loading" ? "正在读取客诉…" : "暂时无法读取客诉，请更新后重试。"}</p>}
    </TabsContent>
    <TabsContent className="quote-report-panel" value="quotes">
    <MetricCards metrics={metrics.map(([label, cents]) => [label, amount(cents)])} />
    <p className="quote-report-rates">
      <span aria-label="报价转订单率">报价转订单率 {ready ? stats.conversion : "—"}
        {ready && orders && " （" + stats.orderCount + "/" + stats.sent + "）"}</span>
      {"　"}<span aria-label="中标率">中标率 {ready ? stats.winRate : "—"}
        {ready && won.length + lost.length > 0 && " （" + won.length + "/" + (won.length + lost.length) + "）"}</span></p>
    <Card title="报价明细" controls={<SegmentedControl label="报价明细范围" variant="workbench" options={categories}
      value={tab} onValueChange={value => {
        setTab(value as Tab);
        onQuoteStatus?.(value as Tab);
      }} />}>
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
            <td>{dateKey(row.dispositionAt) || "—"}</td>
            <td>{row.lossReason || "—"}</td><td>{row.holdReason || "—"}</td><td>{row.recoveryReason || "—"}</td>
          </tr>) : <tr><td colSpan={9}>{ready && detailRows.length ? "没有符合筛选条件的报价。" : ready ? quoteDetailEmpty[tab] ?? empty : empty}</td></tr>}</tbody>
        </table>
      </div>
    </Card>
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
    {lost.length > 0 && <AnalysisTable empty={empty} data={{
      title: "失标反馈", columns: ["报价编号", "客户", "报价负责人", "登记原因"],
      rows: lost.map(row => ({ key: row.key, cells: [row.code, row.customer, row.owner, row.outcomeNote || "—"] })),
    }} />}
    </TabsContent>
    </Tabs>
  </div>;
}

export function mountQuoteReport(host: HTMLElement) {
  const root = createRoot(host);
  return (visible: boolean, data: QuoteReportData) => root.render(visible ? <QuoteReport {...data} /> : null);
}
