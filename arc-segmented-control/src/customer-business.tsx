import { contractCode } from "./contract-code";
import { useState, type ComponentProps } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Timeline } from "./customer-activity";
import { beijingQuoteDayKey } from "./recent-quote-data";
import { quoteBidResult, quoteRecordStatus } from "./quote-record-fields";

import { amountText, type WorkDocument, type WorkOrder } from "./customer-profile";

export type BusinessReceipt = { id: string; number: string; cents: number; date: string };
export type PaymentPlan = {
  id: string; due: string; amount: number; received: number; paidOn?: string;
  receiptIds?: string[]; latestReceiptOn?: string; overdueReason?: string; reconciliationStatus?: string;
  receiptNumbers?: string[]; collectionStatus?: string; overdueStatus?: string | null; overdueDays?: number;
};

export type BusinessRow = {
  key: string; code: string; href?: string; customerCode?: string; customerName?: string; source?: string; sourceHref?: string;
  date?: string; secondDate?: string; settledOn?: string; amount?: number | null; currency?: string; productName?: string; projectName?: string;
  status: string; detail?: string; reason?: string; validUntil?: string | null;
  grossProfit?: number | null; received?: number | null; days?: number; reconciliation?: string;
  bidOutcome?: string; holdReason?: string | null; recoveryReason?: string | null; overdueStatus?: string | null;
  collectionStatus?: string;
};

const text = (v?: string | null) => v || "—";
const ref = (value?: string, href?: string) => value && href ? <a href={href}>{value}</a> : text(value);
const dateKey = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? beijingQuoteDayKey(Date.parse(value)) : "";
const currency = (value?: string, amount?: number | null) => value || (Number.isFinite(amount) ? "CNY" : "");
export const businessMoney = (value?: number | null, code?: string) => {
  if (!Number.isFinite(value)) return "—";
  if (!code || code === "CNY") return amountText(value);
  return /^[A-Z]{3}$/.test(code)
    ? new Intl.NumberFormat("zh-CN", { style: "currency", currency: code }).format(value!)
    : value!.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
function orderStatus(order: WorkOrder) {
  if (order.cancelled) return "已取消";
  if (order.stage === "closed" || order.stageLabel === "已完成") return "已完成";
  if (order.delivery?.complete || order.delivery?.receivedOn) return "已发货";
  if (order.stage === "production") return "生产中";
  return order.stageLabel || "—";
}

export function buildPayments(orders: WorkOrder[], today: string) {
  const installments: BusinessRow[] = [];
  const receipts: BusinessRow[] = [];
  for (const order of orders) {
    const payments: BusinessReceipt[] = order.customerPayments ?? order.work?.entries?.filter(item => item.kind === "payment" && !item.reversal) ?? [];
    const paymentNumbers = new Map(payments.map(item => [item.id, item.number]));
    const plans = order.finance?.payments ?? [];
    installments.push(...plans.map<BusinessRow>(plan => {
      const due = dateKey(plan.due);
      const days = due ? Math.max(0, Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000)) : 0;
      const settled = plan.received >= plan.amount;
      return {
        key: "plan:" + order.id + ":" + plan.id, source: order.id, customerName: order.customer, customerCode: order.customerId,
        code: [...new Set(plan.receiptNumbers ?? (plan.receiptIds ?? []).map(id => paymentNumbers.get(id)).filter(Boolean))].join("、"),
        sourceHref: order.href, date: plan.due, secondDate: plan.latestReceiptOn || plan.paidOn,
        settledOn: settled ? plan.paidOn : undefined,
        amount: plan.amount, received: plan.received, currency: currency(order.currency, plan.amount),
        status: plan.collectionStatus ?? (settled ? "已收齐" : plan.received > 0 ? "部分收款" : "未收款"),
        overdueStatus: plan.overdueStatus ?? (!settled && days > 0 ? "已逾期" : due || settled ? "未逾期" : undefined),
        days: plan.overdueDays ?? (settled ? 0 : days),
        reason: plan.overdueReason, reconciliation: plan.reconciliationStatus,
      };
    }));
    receipts.push(...payments.map(item => ({
      key: "receipt:" + order.id + ":" + item.id, code: item.number || "", source: order.id, sourceHref: order.href,
      customerName: order.customer, customerCode: order.customerId,
      secondDate: item.date, received: item.cents / 100, currency: currency(order.currency, item.cents),
      status: "",
    })));
  }
  return { installments, receipts };
}

type CommunicationRows = ComponentProps<typeof Timeline>["rows"];

function shortDate(value?: string | null) {
  const day = dateKey(value);
  return day ? <time title={day} dateTime={day}>{day.slice(5)}</time> : "—";
}

function statusBadge(label: string) {
  const tone = ["输单", "未中标", "弃标", "已取消", "作废"].includes(label) ? "negative"
    : ["中标", "已签章", "已转订单", "已完成", "已发货"].includes(label) ? "positive"
    : ["草稿", "过期", "—"].includes(label) ? "neutral" : "pending";
  return <span className="ci-history-status" data-tone={tone}>{label}</span>;
}

const ageLabels = ["未到期", "1–30 天", "31–60 天", "61–90 天", "90 天以上", "未定应收日期"];
const ageTone = ["#245d98", "#7e9ab8", "#a46612", "#bc5029", "#912d36", "#718093"];

function aging(orders: WorkOrder[], today: string) {
  const balances = new Map<string, number[]>();
  for (const order of orders) {
    if (order.cancelled) continue;
    for (const plan of order.finance?.payments ?? []) {
      const remaining = Math.round((plan.amount - plan.received) * 100);
      if (!Number.isFinite(remaining) || remaining <= 0) continue;
      const code = order.currency || "CNY";
      const due = dateKey(plan.due);
      const days = due ? Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000) : NaN;
      const bucket = !due ? 5 : days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
      const values = balances.get(code) ?? ageLabels.map(() => 0);
      values[bucket] += remaining;
      balances.set(code, values);
    }
  }
  return balances;
}

export function CustomerBusiness({ documents, orders, cancelledOrders, communications }: {
  documents: WorkDocument[]; orders: WorkOrder[] | null; cancelledOrders?: WorkOrder[]; communications: CommunicationRows;
}) {
  const [selected, setSelected] = useState<{ code: string; rows: CommunicationRows }>();
  const now = Date.now();
  const quoteRows = [...documents].sort((a, b) => (b.quoteDate || b.date || "").localeCompare(a.quoteDate || a.date || ""));
  const orderRows = [...new Map([...(cancelledOrders ?? []), ...(orders ?? [])].map(order => [order.id, order])).values()]
    .sort((a, b) => (b.confirmedOn || "").localeCompare(a.confirmedOn || ""));
  const balances = aging(orders ?? [], beijingQuoteDayKey(now));
  return <div className="ci-business">
    <section className="ci-panel ci-history-quotes">
      <h3>报价单</h3>
      <div className="ci-history-scroll"><table aria-label="报价单" data-workbench-table-managed="">
        <thead><tr><th scope="col">报价编号</th><th scope="col">报价日期</th>
          <th scope="col" className="ci-history-amount">报价金额</th><th scope="col">有效期</th><th scope="col">状态</th><th scope="col">相关沟通</th></tr></thead>
        <tbody>{quoteRows.length ? quoteRows.map(quote => {
          const recordStatus = quoteRecordStatus(quote.signedAt && !["已转销售订单", "已转订单"].includes(quote.status ?? "") ? "已签章" : quote.status,
            Boolean(quote.sent), quote.validUntil, now);
          const bid = quoteBidResult(quote.bidOutcome);
          const status = ["已发", "过期"].includes(recordStatus) && bid ? bid : recordStatus;
          const linked = communications.filter(log => log.id === "follow-" + quote.key);
          const reason = status === "输单" || status === "未中标" ? quote.lossReason : status === "搁置" ? quote.holdReason : undefined;
          return <tr key={quote.key}>
            <td>{ref(quote.code, quote.href)}</td><td>{shortDate(quote.quoteDate)}</td>
            <td className="ci-history-amount">{businessMoney(quote.amount, quote.currency)}</td><td>{shortDate(quote.validUntil)}</td>
            <td>{statusBadge(status)}{reason && <small className="ci-history-reason">{reason}</small>}</td>
            <td>{linked.length ? <button type="button" className="customer-text-button" aria-label={"查看 " + quote.code + " 的相关沟通"}
              onClick={() => setSelected({ code: quote.code, rows: linked })}>{linked.length} 条 ›</button> : "0 条"}</td>
          </tr>;
        }) : <tr><td colSpan={6} className="ci-empty">暂无关联报价</td></tr>}</tbody>
      </table></div>
    </section>
    <div className="ci-history-lower">
      <section className="ci-panel">
        <h3>订单</h3>
        <div className="ci-history-scroll"><table aria-label="订单" data-workbench-table-managed="">
          <thead><tr><th scope="col">订单编号</th><th scope="col">报价编号</th>
            <th scope="col">合同编号</th><th scope="col">下单日期</th><th scope="col" className="ci-history-amount">订单金额</th><th scope="col">状态</th></tr></thead>
          <tbody>{orderRows.length ? orderRows.map(order => <tr key={order.id}>
            <td>{ref(order.id, order.href)}</td><td>{ref(order.sourceQuote?.code, order.sourceQuoteHref)}</td>
            <td>{text(contractCode(order.contractNumber))}</td><td>{shortDate(order.confirmedOn)}</td>
            <td className="ci-history-amount">{businessMoney(order.amount, order.currency)}</td><td>{statusBadge(orderStatus(order))}</td>
          </tr>) : <tr><td colSpan={6} className="ci-empty">{orders ? "暂无关联订单" : "暂未获取订单数据"}</td></tr>}</tbody>
        </table></div>
      </section>
      <section className="ci-panel ci-history-aging">
        <h3>回款与账龄</h3>
        {!balances.size && <p className="ci-empty">{orders ? "暂无未收应收款" : "暂未获取应收计划"}</p>}
        {[...balances].map(([code, values]) => {
          const max = Math.max(...values);
          return <div key={code}>
            {balances.size > 1 && <p className="ci-history-currency">{code}</p>}
            <dl>{ageLabels.map((label, index) => (index < 5 || values[index] > 0) && <div key={label}>
              <dt>{label}</dt><dd>
                <span className="ci-history-track" aria-hidden="true"><span style={{ width: values[index] / max * 100 + "%", backgroundColor: ageTone[index] }} /></span>
                <strong>{businessMoney(values[index] / 100, code)}</strong>
              </dd>
            </div>)}</dl>
          </div>;
        })}
      </section>
    </div>
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) setSelected(undefined); }}>
      {selected && <DialogContent className="arc-workbench-theme ci-dialog" title={selected.code + " · 相关沟通"} closeLabel="关闭相关沟通">
        <Timeline rows={selected.rows}/>
      </DialogContent>}
    </Dialog>
  </div>;
}
