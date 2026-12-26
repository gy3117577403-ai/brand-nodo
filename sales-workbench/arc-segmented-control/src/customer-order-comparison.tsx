import { WorkbenchTable } from "./workbench-table";
import { useState } from "react";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { amount } from "./quote-report-data";
import type { CustomerBoard } from "./customer-board-data";

export function CustomerOrderComparison({ data, customerHref, periodLabel }: {
  data: CustomerBoard; customerHref: (id: string) => string; periodLabel: string;
}) {
  const [metric, setMetric] = useState<"cents" | "count">("cents");
  const [grain, setGrain] = useState<"year" | "month">("year");
  const ranked = data.orderRanking.slice().sort((a, b) =>
    (b[metric] ?? -1) - (a[metric] ?? -1) || b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
  const comparisons = data.orderComparisons[grain];
  const growth = (current: number | null, prior: number | null) =>
    current === null || !prior ? "—" : ((current - prior) / prior * 100).toLocaleString("zh-CN", {
      maximumFractionDigits: 1, signDisplay: "exceptZero",
    }) + "%";

  return <>
    <section className="customer-board-card customer-board-directory">
      <header className="customer-board-card-head">
        <div><h2>订单排行榜</h2><p>{periodLabel} · 按客户汇总已确认订单</p></div>
        <SegmentedControl label="订单排行榜排序依据" variant="workbench" value={metric} onValueChange={value => setMetric(value === "count" ? "count" : "cents")}
          options={[{ value: "cents", label: "按订单额" }, { value: "count", label: "按订单数" }]} />
      </header>
      <div className="customer-order-table-scroll">
        <WorkbenchTable className="customer-order-table" aria-label="订单排行榜">
          <thead><tr><th scope="col">排名</th><th scope="col">客户名称</th>
            <th scope="col">订单数</th><th scope="col">订单额</th></tr></thead>
          <tbody>{ranked.length ? ranked.map((row, index) => <tr key={row.id}>
            <td>{index + 1}</td><th scope="row"><a className="customer-board-name" href={customerHref(row.id)}>{row.name}</a></th>
            <td>{row.count}</td><td>{amount(row.cents)}</td>
          </tr>) : <tr><td colSpan={4}>{data.orderComparisonReady ? "本期暂无已确认订单" : "订单数据暂不可用"}</td></tr>}</tbody>
        </WorkbenchTable>
      </div>
    </section>
    <section className="customer-board-card customer-board-directory">
      <header className="customer-board-card-head">
        <div><h2>客户订单对比表</h2><p>{comparisons.label}</p></div>
        <SegmentedControl label="客户订单对比周期" variant="workbench" value={grain} onValueChange={value => setGrain(value === "month" ? "month" : "year")}
          options={[{ value: "year", label: "年度" }, { value: "month", label: "月度" }]} />
      </header>
      <div className="customer-order-table-scroll">
        <WorkbenchTable className="customer-order-table" aria-label={grain === "year" ? "客户订单年度对比表" : "客户订单月度对比表"}>
          <thead><tr><th scope="col">客户名称</th>
            <th scope="col">{comparisons.currentLabel}订单数</th><th scope="col">{comparisons.priorLabel}订单数</th>
            <th scope="col">{comparisons.currentLabel}订单额</th><th scope="col">{comparisons.priorLabel}订单额</th>
            <th scope="col">订单额{grain === "year" ? "同比" : "环比"}</th></tr></thead>
          <tbody>{comparisons.rows.length ? comparisons.rows.map(row => <tr key={row.id}>
            <th scope="row"><a className="customer-board-name" href={customerHref(row.id)}>{row.name}</a></th>
            <td>{row.current.count}</td><td>{row.prior.count}</td>
            <td>{amount(row.current.cents)}</td><td>{amount(row.prior.cents)}</td><td>{growth(row.current.cents, row.prior.cents)}</td>
          </tr>) : <tr><td colSpan={6}>{data.orderComparisonReady ? "对比期间暂无已确认订单" : "订单数据暂不可用"}</td></tr>}</tbody>
        </WorkbenchTable>
      </div>
    </section>
  </>;
}
