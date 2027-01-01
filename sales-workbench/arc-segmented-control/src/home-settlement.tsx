import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogClose, DialogContent } from "./arc/dialog/dialog";
import SortableDataTable, { type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { buildPayments, businessMoney, type BusinessRow } from "./customer-business";
import { displayDate, type WorkOrder } from "./customer-profile";
import { beijingQuoteDayKey } from "./recent-quote-data";
import { useTableView, WorkbenchTableHeader, workbenchTableAriaSort, workbenchTableRows, type TableField } from "./workbench-table";
import { tableMode } from "./workbench-table-values";
import { TableColumnFilter } from "./table-column-filter";

export const settlementSections = [["invoice", "开票管理"], ["reconcile", "应收对账"], ["receipts", "回款记录"]] as const;
export type SettlementSection = typeof settlementSections[number][0];
const invoiceCategories = { unissued: "待开票", pending: "审批中", issued: "已开票" } as const;
const invoiceFilters = ["未发货","待开票","审批中","审批通过待开票","审批退回","部分开票","已开票"];
const actionTitles = {
  submitInvoiceApproval: "提交开票审批", approveInvoice: "通过开票审批",
  returnInvoice: "退回开票审批", reconcilePaymentPlan: "确认对账",
} as const;
export type SettlementAction = keyof typeof actionTitles;
export type SettlementOrder = WorkOrder & {
  delivery?: WorkOrder["delivery"] & { hasShipped?: boolean };
  work?: WorkOrder["work"] & { settlementActions?: SettlementAction[]; ops?: string[];
    invoiceApproval?: { state: "pending" | "approved" | "returned"; note?: string; reviewNote?: string } | null };
  finance?: WorkOrder["finance"] & { due?: string; total?: number; billed?: number; paid?: number };
  contractValue?: number;
  links?: { label: string; href: string }[];
  lines?: { name?: string; code?: string; specification?: string }[];
};
type Props = {
  search?: string; target?: string; leaveTarget?: () => void; stale?: boolean;
  orders: SettlementOrder[] | null;
  section: SettlementSection;
  invoiceHref: (id: string, issued: boolean) => string;
  settlementAction: (id: string, action: SettlementAction, note: string, ref?: string) => Promise<void>;
  registerInvoice: (id: string) => void;
};
type InvoiceRow = BusinessRow & {
  order: SettlementOrder; mode: keyof typeof invoiceCategories; balance: number; invoiceNumbers: string[]; invoiceDates: string[];
};
type Confirmation = { id: string; action: SettlementAction; ref?: string };
const show = (v?: string | null) => v || "—";
const shownDate = (date?: string) => displayDate(date);
const field = (key: keyof BusinessRow, label: string): DataColumn<BusinessRow> => ({
  key, label, render: (_, row) => String(row[key] ?? "—") || "—",
});
const dateColumn = (key: "date" | "secondDate", label: string): DataColumn<BusinessRow> => ({
  key, label, render: (_, row) => shownDate(row[key]),
});
const moneyColumn = (key: "amount" | "received", label: string): DataColumn<BusinessRow> => ({
  key, label, numeric: true, render: (_, row) => businessMoney(row[key], row.currency),
});
const customerColumn = { ...field("customerName", "客户名称"), disableNameFilter: true };
const orderColumn: DataColumn<BusinessRow> = {
  key: "source", label: "订单编号", disableNameFilter: true, render: (_, row) => row.sourceHref ? <a href={row.sourceHref}>{row.source}</a> : show(row.source),
};
function invoiceRows(orders: SettlementOrder[]): InvoiceRow[] {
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

function Reconciliation({ rows, loaded, canConfirm, confirm }: {
  rows: BusinessRow[]; loaded: boolean; canConfirm: (id?: string) => boolean; confirm: (row: BusinessRow) => void;
}) {
  const view = useTableView({ key: "date", direction: "asc" });
  const [expanded, setExpanded] = useState("");
  const columns = [customerColumn, orderColumn, moneyColumn("amount", "应收金额"), dateColumn("date", "应收日期"),
    moneyColumn("received", "已收金额"), field("status", "收款状态"), field("overdueStatus", "逾期状态"),
    field("reconciliation", "对账状态")];
  const fields = columns.flatMap<TableField<BusinessRow>>(column => {
    const mode = tableMode(column.label);
    return mode && !column.disableNameFilter ? [{ key: column.key, label: column.label, mode, value: row => row[column.key as keyof BusinessRow] }] : [];
  });
  const sorted = workbenchTableRows(rows, fields, view);
  return <div className="customer-profile-table settlement-reconciliation">
    <table aria-label="对账明细">
      <thead><tr>{columns.map(column => {
        const control = fields.find(item => item.key === column.key);
        return <th key={column.key} scope="col" aria-sort={workbenchTableAriaSort(control, view.sort)}>
          {control ? <WorkbenchTableHeader field={control} rows={rows} view={view} /> : column.label}
        </th>;
      })}<th scope="col">操作</th></tr></thead>
      <tbody>{sorted.length ? sorted.map(row => {
        const open = expanded === row.key;
        const facts = [
          ["关联回款凭证号", row.code], ["币种", row.currency], ["最近到账日期", shownDate(row.secondDate)],
          ["收齐日期", shownDate(row.settledOn)], ["逾期天数", row.days], ["逾期原因", row.reason],
        ];
        return <Fragment key={row.key}><tr>{columns.map(column =>
          <td key={column.key}>{column.render?.(row[column.key as keyof BusinessRow], row)}</td>)}
          <td><button type="button" className="customer-text-button" aria-expanded={open}
            onClick={() => setExpanded(open ? "" : row.key)}>{open ? "收起" : "展开"}</button></td>
        </tr>{open && <tr><td colSpan={columns.length + 1} className="settlement-expanded">
          <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === "" || value == null ? "—" : value}</dd></div>)}</dl>
          {row.reconciliation !== "已核对" && canConfirm(row.source) &&
            <Button variant="secondary" size="sm" onClick={() => confirm(row)}>确认对账</Button>}
        </td></tr>}</Fragment>;
      }) : <tr><td colSpan={columns.length + 1} className="settlement-empty">{loaded ? "暂无符合条件的应收计划" : "暂未获取应收计划"}</td></tr>}</tbody>
    </table>
  </div>;
}

const cents = (value?: number) => typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : undefined;
const amount = (value?: number) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const balanceOf = (total?: number, paid?: number) => total !== undefined && paid !== undefined ? Math.max(0,total-paid) : undefined;

function totals(orders:SettlementOrder[],today:string) {
  const groups = new Map<string,{contracts:Map<string,number>; values:(number|undefined)[][]}>();
  for (const order of orders) {
    const currency = order.currency || "CNY";
    const bucket = groups.get(currency) ?? {contracts:new Map<string,number>(),values:[] as (number|undefined)[][]};
    const contract = cents(order.contractValue);
    if (contract !== undefined && order.contractNumber) bucket.contracts.set(order.contractNumber,contract);
    const data = order.finance;
    const total = amount(data?.total), billed = amount(data?.billed), paid = amount(data?.paid) ?? cents(data?.receivedAmount);
    const overdue = data?.payments?.filter(row=>row.due && row.due < today)
      .map(row=>balanceOf(cents(row.amount),cents(row.received)));
    const late = overdue && !overdue.includes(undefined) ? overdue.reduce<number>((sum,n)=>sum+(n ?? 0),0) : undefined;
    bucket.values.push([total, billed, balanceOf(total,billed), paid, balanceOf(total,paid), late]);
    groups.set(currency,bucket);
  }
  return Array.from(groups, ([currency,{contracts,values}])=>{
    const sums = values[0].map((_,i)=>values.every(row=>row[i]!==undefined) ?
      values.reduce((n,row)=>n+row[i]!,0) : undefined);
    const signed = contracts.size ? Array.from(contracts.values()).reduce((n,v)=>n+v,0) : undefined;
    return {currency, amounts:[signed,...sums]};
  });
}

function FinancialOverview({orders,today}:{orders:SettlementOrder[];today:string}) {
  const labels = ["关联合同额","订单金额","已开票","未开票","已回款","剩余应收","逾期未收"];
  return <>{totals(orders,today).map(group=>
    <div key={group.currency} className="flow-totals">
      <b>{group.currency}</b>{group.amounts.map((value,i)=>
        <div key={labels[i]} title={i===0?"按可见合同编号去重，整份合同金额":"按订单汇总"}>
          <span>{labels[i]}</span><strong data-late={i===6 && !!value || undefined}>
            {value===undefined ? "—" : businessMoney(value/100,group.currency)}</strong>
        </div>)}
    </div>)}</>;
}
function matchesOrder(order:SettlementOrder, query:string) {
  if (!query.trim()) return true;
  const normalize = (s:string)=>s.normalize("NFKC").toLowerCase();
  const data = normalize([order.id, order.contractNumber, order.name, order.customer, order.sourceQuote?.code,
    ...(order.lines??[]).flatMap(line=>[line.name,line.code,line.specification]),
    ...(order.work?.entries??[]).filter(row=>!row.reversal).map(row=>row.number),
    ...(order.customerPayments??[]).map(p=>p.number),
    ...(order.finance?.payments??[]).flatMap(p=>p.receiptNumbers??[])].join("\n"));
  return normalize(query.trim()).split(/\s+/).every(word=>data.includes(word));
}

export function SettlementWorkspace({ orders, section, invoiceHref, settlementAction, registerInvoice,
  target, search="", stale=false, leaveTarget }: Props) {
  const [invoiceFilter, setInvoiceFilter] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [receipt, setReceipt] = useState<BusinessRow>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const today = beijingQuoteDayKey(Date.now());
  const [limit,setLimit] = useState("");
  const live = [...new Map((orders ?? []).filter(order => !order.cancelled && (!target || order.id===target) &&
    matchesOrder(order,search)).map(order=>[order.id,order])).values()];
  const byId = new Map(live.map(order => [order.id, order]));
  const { installments: plans, receipts } = buildPayments(live, today);
  const installments = plans.filter(row => !limit || (row.received ?? 0) < (row.amount ?? 0) &&
    (limit==="unpaid" || (limit==="today" ? row.date===today : !!row.date && row.date<today)));
  const invoices = invoiceRows(live).filter(row => !invoiceFilter || row.status===invoiceFilter);
  const linked = live.length===1 ? live[0] : undefined;
  useEffect(()=>{ setInvoiceFilter(""); setLimit(""); },[target]);
  useEffect(()=>{
    if (receipt && !receipts.some(row=>row.key===receipt.key)) setReceipt(undefined);
    if (confirmation && !byId.has(confirmation.id)) setConfirmation(undefined);
  },[orders,search,target]);
  const confirm = (task: Confirmation) => { setConfirmation(task); setError(""); setNote(""); };

  async function commit() {
    if (!confirmation || lock.current) return;
    if (stale || !byId.get(confirmation.id)?.work?.settlementActions?.includes(confirmation.action)) {
      setError("订单状态已变化，请同步后重新办理。");
      return;
    }
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      await settlementAction(confirmation.id, confirmation.action, note.trim(), confirmation.ref);
      setConfirmation(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作未保存，请重试。");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const invoiceColumns: DataColumn<InvoiceRow>[] = [
    customerColumn, orderColumn,
    { key: "project", label: "项目", disableNameFilter:true, filterValue: row => row.order.name, render: (_, row) => show(row.order.name) },
    moneyColumn("amount", "订单金额"),
    { key:"billed", label:"已开票", numeric:true, render:(_,row)=>businessMoney(row.order.finance!.billed!/100,row.currency) },
    { key: "balance", label: "未开票金额", numeric: true, render: (_, row) => businessMoney(row.balance, row.currency) },
    dateColumn("date", "应收日期"),
    { key: "status", label: "状态", sortable: false,
      header: <TableColumnFilter label="状态" allLabel="全部状态" options={invoiceFilters} value={invoiceFilter} onChange={setInvoiceFilter} />,
      render: (_, row) => <>{row.status}{row.order.work?.invoiceApproval?.reviewNote &&
      <small className="settlement-status-note">{row.order.work.invoiceApproval.reviewNote}</small>}</> },
    { key: "invoiceNumbers", label: "开票号码", disableNameFilter:true, sortable: false,
      render: (_, row) => show(row.invoiceNumbers.join("、")) },
    { key: "invoiceDates", label: "开票日期", sortValue: row => row.invoiceDates[0],
      render: (_, row) => show(row.invoiceDates.map(shownDate).join("、")) },
    { key: "action", label: "操作", sortable: false, render: (_, row) => {
      const work = row.order.work;
      if (stale || row.status==="未发货") return "—";
      const actions = work?.settlementActions ?? [];
      const canRegister = work?.invoiceApproval?.state === "approved" && work.ops?.includes("invoice");
      return <span className="settlement-row-actions">
        {actions.filter(action => action !== "reconcilePaymentPlan").map(action =>
          <button key={action} type="button" className="home-todo-open"
            onClick={() => confirm({ id: row.code, action })}>{actionTitles[action]}<ArrowRight size={13} aria-hidden="true" /></button>)}
        {row.mode === "issued" ? <a className="home-todo-open" href={invoiceHref(row.code, true)}>
          开票详情<ArrowRight size={13} aria-hidden="true" /></a>
          : canRegister && <button type="button" className="home-todo-open" onClick={() => registerInvoice(row.code)}>
            登记开票<ArrowRight size={13} aria-hidden="true" /></button>}
      </span>;
    }},
  ];
  const receiptColumns = [customerColumn, {...field("code", "回款凭证号"),disableNameFilter:true}, orderColumn, moneyColumn("received", "已收金额"),
    dateColumn("secondDate", "到账日期"), {
      key: "action", label: "操作", render: (_: unknown, row: BusinessRow) =>
        <button type="button" className="customer-text-button" onClick={() => setReceipt(row)}>查看回款</button>,
    }];
  return <>
    <div className="flow-overview">
      {(target || linked || section==="reconcile") && <div className="flow-tools">
        {target && <button onClick={leaveTarget} type="button">查看全部订单 ×</button>}
        {linked && <nav className="desk-links" aria-label="关联单据">
          {linked.links?.filter(link=>!link.label.startsWith("开票与回款")).map(link=>
            <a key={link.href} href={link.href}>{link.label}</a>)}
        </nav>}
        {section==="reconcile" && <div>{[["","全部应收"],["unpaid","未收齐"],["today","今日到期"],["late","已逾期"]].map(([key,label])=>
          <button type="button" key={key} aria-pressed={limit===key} onClick={()=>setLimit(key)}>{label}</button>)}</div>}
      </div>}
      <FinancialOverview orders={live} today={today}/>
      {target && orders && !linked && <span role="status">未找到匹配的应收订单</span>}
    </div>
    {section === "invoice" && <div className="customer-profile-table">
      <SortableDataTable rows={invoices} columns={invoiceColumns} rowKey="key" caption="开票订单"
        emptyMessage={orders ? "暂无符合条件的开票订单" : "暂未获取开票资料"} defaultSort={{ key: "date", direction: "asc" }} />
    </div>}
    {section === "reconcile" && <Reconciliation rows={installments} loaded={orders !== null}
      canConfirm={id => !stale && Boolean(id && byId.get(id)?.work?.settlementActions?.includes("reconcilePaymentPlan"))}
      confirm={row => { if (row.source) confirm({ id: row.source, action: "reconcilePaymentPlan", ref: row.key.slice(("plan:" + row.source + ":").length) }); }} />}
    {section === "receipts" && <div className="customer-profile-table">
      <SortableDataTable rows={receipts} columns={receiptColumns} rowKey="key" caption="回款记录"
        emptyMessage={orders ? "暂无符合条件的回款记录" : "暂未获取回款数据"} defaultSort={{ key: "secondDate", direction: "desc" }} />
    </div>}
    <Dialog open={Boolean(confirmation && byId.has(confirmation.id))} onOpenChange={open => { if (!open && !lock.current) setConfirmation(undefined); }}>
      {confirmation && <DialogContent title={actionTitles[confirmation.action]} description={"订单 " + confirmation.id}
        closeLabel="关闭操作" className="arc-workbench-theme settlement-dialog">
        <form onSubmit={event => { event.preventDefault(); void commit(); }}>
          <label>{confirmation.action === "returnInvoice" ? "退回原因" : "备注"}
            <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={1500} required={confirmation.action === "returnInvoice"} />
          </label>
          {error && <p role="alert" className="customer-error">{error}</p>}
          <footer><DialogClose asChild><Button variant="secondary" disabled={saving}>取消</Button></DialogClose>
            <Button type="submit" loading={saving}>{actionTitles[confirmation.action]}</Button></footer>
        </form>
      </DialogContent>}
    </Dialog>
    <Dialog open={Boolean(receipt && receipts.some(row=>row.key===receipt.key))} onOpenChange={open => { if (!open) setReceipt(undefined); }}>
      {receipt && <DialogContent title="回款凭证" description={receipt.code || receipt.source}
        closeLabel="关闭回款凭证" className="arc-workbench-theme settlement-dialog">
        <dl className="customer-facts">
          <div><dt>客户名称</dt><dd>{show(receipt.customerName)}</dd></div>
          <div><dt>订单编号</dt><dd>{receipt.sourceHref ? <a href={receipt.sourceHref}>{receipt.source}</a> : show(receipt.source)}</dd></div>
          <div><dt>已收金额</dt><dd>{businessMoney(receipt.received, receipt.currency)}</dd></div>
          <div><dt>到账日期</dt><dd>{shownDate(receipt.secondDate)}</dd></div>
        </dl>
      </DialogContent>}
    </Dialog>
  </>;
}
