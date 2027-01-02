import { contractCode } from "./contract-code";
import { useState, type ComponentProps } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Timeline } from "./customer-activity";
import { beijingQuoteDayKey } from "./recent-quote-data";
import { quoteBidResult, quoteRecordStatus } from "./quote-record-fields";

import { amountText, type WorkDocument, type WorkOrder, type WorkContract } from "./customer-profile";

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
export function orderStatus(order: WorkOrder) {
  if (order.cancelled) return "已取消";
  if (order.stage === "closed" || order.stageLabel === "已完成") return "已完成";
  if (order.delivery?.complete || order.delivery?.receivedOn) return "已发货";
  if (order.stage === "production") return order.stageLabel || "生产中";
  return order.stageLabel || "—";
}

const invoiceCategories = { unissued: "待开票", pending: "审批中", issued: "已开票" } as const;
export type InvoiceSummary<T extends WorkOrder> = BusinessRow & {
  order: T; mode: keyof typeof invoiceCategories; balance: number; invoiceNumbers: string[]; invoiceDates: string[];
};
export function invoiceRows<T extends WorkOrder>(orders: T[]): InvoiceSummary<T>[] {
  return orders.flatMap(order => {
    const { total, billed, due, payments } = order.finance ?? {};
    const dueDate = due || payments?.find(plan => plan.due)?.due;
    if (order.cancelled || typeof total !== "number" || !(total > 0) || typeof billed !== "number") return [];
    const approval = order.work?.invoiceApproval;
    const issued = billed >= total;
    const eligible = (order.delivery?.hasShipped ?? order.delivery?.complete) || issued;
    const mode = issued ? "issued" : approval?.state === "pending" ? "pending" : "unissued";
    const status = !eligible ? "未发货" : approval?.state === "approved" && mode === "unissued" ? "审批通过待开票"
      : approval?.state === "returned" && mode === "unissued" ? "审批退回" : mode === "unissued" && billed > 0 ? "部分开票" : invoiceCategories[mode];
    const entries = (order.work?.entries ?? []).filter(entry => entry.kind === "invoice" && !entry.reversal)
      .sort((a, b) => b.date.localeCompare(a.date));
    const invoiceNumbers = [...new Set(entries.map(entry => entry.number).filter(Boolean))];
    const invoiceDates = [...new Set(entries.map(entry => entry.date).filter(Boolean))];
    return [{ key: order.id, code: order.id, source: order.id, sourceHref: order.href, customerName: order.customer,
      customerCode: order.customerId, date: dueDate, amount: total / 100,
      currency: order.currency || "CNY", mode, status, order, invoiceNumbers, balance: Math.max(0, total - billed) / 100, invoiceDates }];
  });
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
  return day ? <time title={day} dateTime={day}>{day}</time> : "—";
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

export function CustomerBusiness({ documents, orders, cancelledOrders, communications, contracts, pending, unavailable, orderStale, unfiled }: {
  documents: WorkDocument[]; orders: WorkOrder[] | null; cancelledOrders?: WorkOrder[]; communications: CommunicationRows;
  contracts?: WorkContract[] | null; pending?:boolean; unavailable?:boolean; orderStale?:boolean; unfiled?:boolean;
}) {
  const [section,setSection]=useState("all");
  const invoiceOnly=document.documentElement.dataset.invoiceOnly==="true";
  const sections=[["all","全部业务"],["quotes","报价单"],["contracts","合同"],["orders","销售订单"],["money",invoiceOnly?"开票":"开票与回款"]];
  const show=(value:string)=>section==="all"||section===value;
  const [selected, setSelected] = useState<{ code: string; rows: CommunicationRows }>();
  const now = Date.now();
  const quoteRows = [...new Map(documents.filter(d=>d.kind.includes("报价")).map(d=>[d.key,d])).values()].sort((a, b) => (b.quoteDate || b.date || "").localeCompare(a.quoteDate || a.date || ""));
  const orderRows = [...new Map([...(cancelledOrders ?? []), ...(orders ?? [])].map(order => [order.id, order])).values()]
    .sort((a, b) => (b.confirmedOn || "").localeCompare(a.confirmedOn || ""));
  const agreements=new Map(contracts?.map(c=>[c.id,c]));
  const valid=orderRows.filter(order=>!order.cancelled&&order.finance);
  const invoices=invoiceRows(valid);
  const balances=aging(invoiceOnly?[]:valid, beijingQuoteDayKey(now));
  const {installments,receipts}=buildPayments(invoiceOnly?[]:valid,beijingQuoteDayKey(now));
  const byId=new Map(valid.map(order=>[order.id,order]));
  const ledger = (code:string|undefined, kind:"invoice"|"receipts"|"reconcile")=>{
    const order=byId.get(code||"");
    return ref(code,order?.settlement?.[kind]||order?.href);
  };
  return <div className="ci-business">
    {!unfiled&&<div className="hub-sections" role="group" aria-label="业务类型">
      {sections.map(([key,label])=><button key={key} aria-pressed={section===key} onClick={()=>setSection(key)}>{label}</button>)}
    </div>}
    {orderStale&&!unfiled&&<p className="hub-warning" role="status">订单同步暂未完成，以下为上次读取的进度和金额。</p>}
    {show("quotes")&&<section className="ci-panel ci-history-quotes">
      <h3>报价单</h3>
      <div className="ci-history-scroll"><table aria-label="报价单" data-workbench-table-managed="">
        <thead><tr><th scope="col">报价编号</th><th scope="col">项目 / 产品</th><th scope="col">报价日期</th>
          <th scope="col" className="ci-history-amount">报价金额</th><th scope="col">有效期</th><th scope="col">状态</th><th scope="col">相关沟通</th></tr></thead>
        <tbody>{quoteRows.length ? quoteRows.map(quote => {
          const recordStatus = quoteRecordStatus(quote.signedAt && !["已转销售订单", "已转订单"].includes(quote.status ?? "") ? "已签章" : quote.status,
            Boolean(quote.sent), quote.validUntil, now);
          const bid = quoteBidResult(quote.bidOutcome);
          const status = ["已发", "过期"].includes(recordStatus) && bid ? bid : recordStatus==="草稿" ? quote.statusDetail||quote.status||recordStatus : recordStatus;
          const linked = communications.filter(log => log.id === "follow-" + quote.key || log.id === "sent-" + quote.key);
          const reason = status === "输单" || status === "未中标" ? quote.lossReason : status === "搁置" ? quote.holdReason : undefined;
          return <tr key={quote.key}>
            <td>{ref(quote.code, quote.href)}</td><td>{text(quote.projectName||quote.productName||quote.subject)}</td><td>{shortDate(quote.quoteDate||quote.date)}</td>
            <td className="ci-history-amount">{businessMoney(quote.amount, quote.currency)}</td><td>{shortDate(quote.validUntil)}</td>
            <td>{statusBadge(status)}{reason && <small className="ci-history-reason">{reason}</small>}</td>
            <td>{linked.length ? <button type="button" className="customer-text-button" aria-label={"查看 " + quote.code + " 的相关沟通"}
              onClick={() => setSelected({ code: quote.code, rows: linked })}>{linked.length} 条 ›</button> : "0 条"}</td>
          </tr>;
        }) : <tr><td colSpan={7} className="ci-empty">{pending?"正在读取报价…":unavailable?"暂未获取报价数据":"暂无关联报价"}</td></tr>}</tbody>
      </table></div>
    </section>}
    {!unfiled&&show("contracts")&&<section className="ci-panel">
      <h3>合同</h3>
      <div className="ci-history-scroll"><table aria-label="合同" data-workbench-table-managed="">
        <thead><tr><th>合同编号</th><th>项目</th><th>日期</th><th className="ci-history-amount">合同金额</th><th>状态</th></tr></thead>
        <tbody>{agreements.size?[...agreements.values()].sort((a,b)=>(b.date||"").localeCompare(a.date||"")).map(c=>
          <tr key={c.id}><td>{ref(contractCode(c.id),c.href)}</td><td>{text(c.project)}</td><td>{shortDate(c.date)}</td>
            <td className="ci-history-amount">{businessMoney(c.amount,c.currency)}</td><td>{statusBadge(text(c.status))}</td></tr>):
          <tr><td colSpan={5} className="ci-empty">{contracts?"暂无关联合同":"暂未获取合同数据"}</td></tr>}</tbody>
      </table></div>
    </section>}
    {!unfiled&&show("orders")&&<section className="ci-panel">
        <h3>销售订单</h3>
        <div className="ci-history-scroll"><table aria-label="订单" data-workbench-table-managed="">
          <thead><tr><th scope="col">订单编号</th><th scope="col">报价编号</th>
            <th scope="col">合同编号</th><th scope="col">下单日期</th><th scope="col" className="ci-history-amount">订单金额</th><th scope="col">状态</th></tr></thead>
          <tbody>{orderRows.length ? orderRows.map(order => <tr key={order.id}>
            <td>{ref(order.id, order.href)}</td><td>{ref(order.sourceQuote?.code, order.sourceQuoteHref)}</td>
            <td>{ref(contractCode(order.contractNumber),agreements.get(order.contractNumber||"")?.href)}</td><td>{shortDate(order.confirmedOn)}</td>
            <td className="ci-history-amount">{businessMoney(order.amount, order.currency)}</td><td>{statusBadge(orderStatus(order))}
              {!order.cancelled&&order.statusDetail&&<small className="ci-history-reason">{order.statusDetail}</small>}</td>
          </tr>) : <tr><td colSpan={6} className="ci-empty">{orders ? "暂无关联订单" : "暂未获取订单数据"}</td></tr>}</tbody>
        </table></div>
      </section>}
    {!unfiled&&show("money")&&<>
      <section className="ci-panel"><h3>开票</h3>
        <div className="ci-history-scroll"><table aria-label="开票明细" data-workbench-table-managed="">
          <thead><tr><th>销售订单</th><th>开票号码</th><th>开票日期</th><th className="ci-history-amount">已开票</th>
            <th className="ci-history-amount">未开票</th><th>状态</th></tr></thead>
          <tbody>{invoices.length?invoices.map(r=><tr key={r.key}><td>{ledger(r.code,"invoice")}</td>
            <td>{text(r.invoiceNumbers.join("、"))}</td><td>{text(r.invoiceDates.join("、"))}</td>
            <td className="ci-history-amount">{businessMoney(r.order.finance!.billed!/100,r.currency)}</td>
            <td className="ci-history-amount">{businessMoney(r.balance,r.currency)}</td><td>{statusBadge(r.status)}</td></tr>):
            <tr><td colSpan={6} className="ci-empty">{orders?"暂无可查看的开票数据":"暂未获取开票数据"}</td></tr>}</tbody>
        </table></div>
      </section>
      {!invoiceOnly&&<><section className="ci-panel"><h3>应收与回款</h3>
        <div className="ci-history-scroll"><table aria-label="应收计划" data-workbench-table-managed="">
          <thead><tr><th>销售订单</th><th>应收日期</th><th className="ci-history-amount">应收</th>
            <th className="ci-history-amount">已收</th><th>回款状态</th><th>对账</th></tr></thead>
          <tbody>{installments.length?installments.map(r=><tr key={r.key}>
            <td>{ledger(r.source,"reconcile")}</td><td>{text(r.date)}</td>
            <td className="ci-history-amount">{businessMoney(r.amount,r.currency)}</td>
            <td className="ci-history-amount">{businessMoney(r.received,r.currency)}</td>
            <td>{r.status}{r.days? <small className="hub-warning"> · 逾期 {r.days} 天</small>:null}</td><td>{text(r.reconciliation)}</td></tr>):
            <tr><td className="ci-empty" colSpan={6}>{orders?"暂无可查看的应收计划":"暂未获取应收计划"}</td></tr>}</tbody>
        </table></div>
      </section>
      <div className="ci-history-lower">
      <section className="ci-panel"><h3>回款记录</h3>
        <div className="ci-history-scroll"><table aria-label="回款记录" data-workbench-table-managed="">
          <thead><tr><th>销售订单</th><th>回款编号</th><th>日期</th><th className="ci-history-amount">回款金额</th></tr></thead>
          <tbody>{receipts.length?receipts.sort((a,b)=>(b.secondDate||"").localeCompare(a.secondDate||"")).map(r=>
            <tr key={r.key}><td>{ledger(r.source,"receipts")}</td><td>{text(r.code)}</td>
              <td>{text(r.secondDate)}</td><td className="ci-history-amount">{businessMoney(r.received,r.currency)}</td></tr>):
            <tr><td className="ci-empty" colSpan={4}>{orders?"暂无可查看的回款记录":"暂未获取回款数据"}</td></tr>}</tbody>
        </table></div>
      </section>
      <section className="ci-panel ci-history-aging">
        <h3>应收账龄</h3>
        {!balances.size && <p className="ci-empty">{installments.length ? "当前计划无未收余额" : "暂无可用账龄数据"}</p>}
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
      </div></>}
    </>}
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) setSelected(undefined); }}>
      {selected && <DialogContent className="arc-workbench-theme ci-dialog" title={selected.code + " · 相关沟通"} closeLabel="关闭相关沟通">
        <Timeline rows={selected.rows}/>
      </DialogContent>}
    </Dialog>
  </div>;
}
