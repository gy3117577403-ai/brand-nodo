import { WorkbenchTable } from "./workbench-table";
import { useId, useState, type ReactNode } from "react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { amount, rate } from "./quote-report-data";
import type { CustomerBoard } from "./customer-board-data";
import { CustomerOrderComparison } from "./customer-order-comparison";
import "./customer-board.css";

type BoardProps = {
  data: CustomerBoard;
  customerList: ReactNode;
  customerHref: (id: string) => string;
  periodLabel: string;
};

function MetricGrid({ items }: { items: { label: string; value: string | number; detail?: string }[] }) {
  return <dl className="customer-board-metrics">{items.map(({ label, value, detail }) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd>{detail && <small>{detail}</small>}</div>)}</dl>;
}

function OrderTrend({ data }: { data: CustomerBoard }) {
  const [grain, setGrain] = useState<"month" | "quarter">("month");
  const points = data.trend(grain);
  const peak = Math.max(1, ...points.flatMap(point => [point.current ?? 0, point.prior ?? 0]));
  const total = points.reduce((sum, point) => sum + (point.current ?? 0), 0);
  const average = total / Math.max(1, points.filter(point => point.current !== null).length);
  const x = (index: number) => 34 + index * 414 / (points.length - 1);
  const y = (value: number) => 137 - value / peak * 106;
  const pointList = (key: "current" | "prior") => points.flatMap((point, index) =>
    point[key] === null ? [] : [{ x: x(index), y: y(point[key]), value: point[key], label: point.label }]);
  const current = pointList("current");
  const prior = pointList("prior");
  const series = (list: typeof current, name: string) => <g className={"customer-board-series " + name}>
    <polyline points={list.map(point => point.x + "," + point.y).join(" ")} />
    {list.map(point => <circle key={point.label} cx={point.x} cy={point.y} r="3.5"><title>{point.label} {amount(point.value)}</title></circle>)}
  </g>;
  return <section className="customer-board-card">
    <header className="customer-board-card-head">
      <h2>客户群订单趋势</h2>
      <SegmentedControl label="订单趋势周期" variant="workbench" options={[{ value: "month", label: "月度" }, { value: "quarter", label: "季度" }]}
        value={grain} onValueChange={value => setGrain(value === "quarter" ? "quarter" : "month")} />
    </header>
    {current.length ? <>
      <svg className="customer-board-trend" viewBox="0 0 480 172" role="img" aria-label="本年与上年订单金额趋势">
        {[31, 84, 137].map(line => <line key={line} x1="34" x2="448" y1={line} y2={line} />)}
        {current.length > 0 && <line className="customer-board-average" x1="34" x2="448" y1={y(average)} y2={y(average)} />}
        {series(prior, "customer-board-prior")}{series(current, "customer-board-current")}
        {points.map((point, index) => <text key={point.label} x={x(index)} y="157" textAnchor="middle">{point.label}</text>)}
      </svg>
      <p className="customer-board-legend">
        <span><i />{data.year} 年</span><span><i />{data.year - 1} 年</span><span><i />本年平均 {amount(average)}</span>
      </p>
      <details className="customer-board-trend-data"><summary>查看金额明细</summary>
        <WorkbenchTable><thead><tr><th scope="col">周期</th><th scope="col">{data.year} 年</th><th scope="col">{data.year - 1} 年</th></tr></thead>
          <tbody>{points.map(point => <tr key={point.label}><th scope="row">{point.label}</th>
            <td>{amount(point.current)}</td><td>{amount(point.prior)}</td></tr>)}</tbody></WorkbenchTable>
      </details>
    </> : <p>订单数据暂不可用。</p>}
  </section>;
}

function SalesFunnel({ funnel, periodLabel }: { funnel: CustomerBoard["funnel"]; periodLabel: string }) {
  const stages = [["报价", funnel.periodSent], ["赢单", funnel.periodSigned], ["订单", funnel.periodOrders]] as const;
  return <section className="customer-board-card">
    <header className="customer-board-card-head"><h2>报价 → 赢单 → 订单</h2><p>{periodLabel} · 订单按确认日期统计</p></header>
    <ol className="customer-board-funnel">{stages.map(([name, count]) => <li key={name}><span>{name}</span><strong>{count ?? "—"}</strong></li>)}</ol>
    <p className="customer-board-conversion">
      <span>{periodLabel}签章成交率 <strong>{funnel.periodSigned === null ? "—" : rate(funnel.periodSigned, funnel.periodSent)}</strong>
        {funnel.periodSigned === null ? "" : "（" + funnel.periodSigned + "/" + funnel.periodSent + " 张有效已发报价）"}</span>
    </p>
  </section>;
}

function LostQuotes({ data, periodLabel }: { data: CustomerBoard; periodLabel: string }) {
  const [selected, setSelected] = useState("");
  const records = data.reasons.find(([reason]) => reason === selected)?.[1] ?? data.lost;
  return <section className="customer-board-card">
    <header className="customer-board-card-head"><h2>报价输单分析</h2><p>{periodLabel}已发报价 · 输单 {data.lost.length} 张</p></header>
    {data.lost.length ? <div className="customer-board-loss">
      <div className="customer-board-reasons" role="group" aria-label="按输单原因筛选">
        {data.reasons.map(([reason, quotes]) => <button type="button" key={reason} aria-pressed={selected === reason}
          onClick={() => setSelected(selected === reason ? "" : reason)}>
          <span>{reason}</span><strong>{quotes.length} 张 · {rate(quotes.length, data.lost.length)}</strong>
          <i aria-hidden="true" style={{ width: rate(quotes.length, data.lost.length) }} />
        </button>)}
      </div>
      <ul className="customer-board-events">{records.map(quote => <li key={quote.key}>
        <span>{quote.href ? <a href={quote.href}>{quote.customer} · {quote.code}</a> : quote.customer + " · " + quote.code}
          <small>{quote.lossReason || "原因未登记"}</small></span><strong>{amount(quote.amountCents)}</strong>
      </li>)}</ul>
    </div> : <p>当前期间暂无已登记输单的报价。</p>}
  </section>;
}

export function CustomerBoardPanel(props: BoardProps) {
  const { data, customerHref, periodLabel } = props;
  const [showAllArrivals, setShowAllArrivals] = useState(false);
  const arrivalListId = useId();
  const previewCount = 3;
  const visibleArrivals = showAllArrivals ? data.arrivals : data.arrivals.slice(0, previewCount);

  return <div className="customer-board">
    <section className="customer-board-card customer-board-overview" aria-label="经营指标汇总">
      <header className="customer-board-card-head">
        <h2>客户经营概览</h2>
        <p>当前账号可见 {data.rows.length} 位客户 · 按首次实际发出日期归期，签章截至统计期末</p>
      </header>
      <MetricGrid items={data.metrics} />
    </section>
    <div className="customer-board-flow">
      <section className="customer-board-card" aria-label="客户流动">
        <header className="customer-board-card-head"><h2>客户流动</h2><p>{periodLabel}</p></header>
        <MetricGrid items={[
          { label: "有效在册", value: data.directoryCount + " 位" },
          { label: "首次下单客户", value: data.counts.new ?? "—", detail: "首次确认订单" },
          { label: "流失客户", value: data.confirmedLosses, detail: "按人工确认日期统计" },
          { label: "回流客户", value: data.counts.returned ?? "—", detail: "间隔至少 90 天后再次下单" },
        ]} />
      </section>
      <section className="customer-board-card">
        <header className="customer-board-card-head">
          <h2>客户流动明细</h2>
          {data.arrivals.length > previewCount && <Button variant="ghost" size="sm" aria-expanded={showAllArrivals}
            aria-controls={arrivalListId} onClick={() => setShowAllArrivals(value => !value)}>
            {showAllArrivals ? "收起明细" : "查看全部 " + data.arrivals.length + " 条"}
          </Button>}
        </header>
        {visibleArrivals.length ? <ul id={arrivalListId} className="customer-board-events" aria-label="本期首次下单和回流客户">
          {visibleArrivals.map(item => <li key={item.row.id}>
            <span className="customer-board-event-type" data-kind={item.kind}>{item.kind === "新增" ? "首次下单" : "回流"}</span>
            <span><a className="customer-board-name" href={customerHref(item.row.id)}>{item.row.name}</a><small>{item.day} 确认订单</small></span>
            <strong>{amount(item.cents)}</strong>
          </li>)}
        </ul> : <p>{data.counts.new === null ? "订单数据暂不可用。" : "当前期间暂无首次下单或回流客户。"}</p>}
      </section>
    </div>
    {data.retentionReminders.length > 0 && <section className="customer-board-card" aria-label="客户维护提醒">
      <header className="customer-board-card-head"><h2>客户维护提醒</h2><p>{data.retentionReminders.length} 位待核实</p></header>
      <ul className="customer-board-events">
        {data.retentionReminders.map(row => <li key={row.id}>
          <a className="customer-board-name" href={customerHref(row.id)}>{row.name}</a><span>{row.owner}</span>
        </li>)}
      </ul>
    </section>}
    <div className="customer-board-chart-grid"><OrderTrend data={data} /><SalesFunnel funnel={data.funnel} periodLabel={periodLabel} /></div>
    <CustomerOrderComparison data={data} customerHref={customerHref} periodLabel={periodLabel} />
    <LostQuotes data={data} periodLabel={periodLabel} />
    {props.customerList}
  </div>;
}
