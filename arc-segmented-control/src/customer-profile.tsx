import { useEffect, useRef, useState } from "react";
import { ChevronRight, MapPin, Pencil, Plus } from "lucide-react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import SortableDataTable, { type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { CustomerMore } from "./customer-recycle";
import { CustomerActions } from "./customer-tools";
import { addressTypes, assignedStatus, available, businessFields, defaultContact, memberLabel, ownership, readCustomer, searchTerms, type BusinessKey, type Customer, type DirectoryOptions } from "./customers-api";

export type WorkDocument = {
  key: string; customerId?: string; customerName: string; ownerId?: string; code: string; kind: string; subject: string; href: string;
  date?: string; amount?: number | null; status?: string; sent?: boolean; drawingChanges?: number;
  followup?: { note: string; nextAt: string | null; recordedAt?: string };
};
export type WorkOrder = {
  id: string; customerId?: string; name?: string; amount?: number; confirmedOn?: string; href?: string;
  stageLabel?: string; type?: string; sourceQuote?: { code?: string }; delivery?: { receivedOn?: string };
};
export type CustomerEntry = Customer & { unfiled?: true };
const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const day = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const month = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" });
export const displayDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : day.format(new Date(value)) : "—";
export const amountText = (amount?: number | null) =>
  typeof amount === "number" && Number.isFinite(amount) ? money.format(amount) : "—";
function orderTotal(orders: WorkOrder[] | null) {
  return orders?.every(item => typeof item.amount === "number" && Number.isFinite(item.amount))
    ? orders.reduce((sum, item) => sum + item.amount!, 0) : null;
}
export const orderAmount = (orders: WorkOrder[] | null) => amountText(orderTotal(orders));

export function ReadField({ label, value }: { label: string; value?: string | null }) {
  return <div><dt>{label}</dt><dd>{value ?? ""}</dd></div>;
}

function metrics(documents: WorkDocument[], orders: WorkOrder[] | null) {
  const sent = documents.filter(item => item.sent);
  const transferred = new Set(orders?.map(item => item.sourceQuote?.code).filter(Boolean));
  const days = (orders ?? []).flatMap(item => {
    const span = (Date.parse(item.delivery?.receivedOn ?? "") - Date.parse(item.confirmedOn ?? "")) / 86400000;
    return span >= 0 ? [span] : [];
  });
  return {
    total: orderTotal(orders), orders: orders?.length ?? null, sent: sent.length,
    conversion: orders && sent.length ? sent.filter(item => transferred.has(item.code)).length / sent.length : null,
    average: days.length ? days.reduce((sum, value) => sum + value, 0) / days.length : null,
    changes: documents.reduce((sum, item) => sum + (item.drawingChanges ?? 0), 0),
  };
}
const rateText = (value: number | null) => value === null ? "—" : (value * 100).toFixed(1) + "%";
const daysText = (value: number | null) => value === null ? "—" : value.toFixed(1) + " 天";

type HistoryRow = { key: string; href?: string; code: string; subject?: string; kind: string; date: string; amount: string; status: string };
const historyColumns: DataColumn<HistoryRow>[] = [
  { key: "code", label: "记录编号", render: (_, row) => <div className="customer-record-reference">
    {row.href ? <a href={row.href}>{row.code}</a> : row.code}
    {row.subject && <small>{row.subject}</small>}
  </div> },
  { key: "kind", label: "业务类型" }, { key: "date", label: "日期" },
  { key: "amount", label: "金额", numeric: true, sortable: false }, { key: "status", label: "状态" },
];

const masked=(v:string|undefined,revealed:boolean)=>!v||revealed?v:"•••• "+(v.length>4?v.slice(-4):"");

export function CustomerProfile({ entry, customers, documents, allDocuments, orders, allOrders,
  owner, openInquiry, openQuote, select, edit, desk, complete, refresh, tab, onTabChange, remove }: {
  remove?:()=>void;
  tab: string; onTabChange: (tab: string) => void;
  desk?:DirectoryOptions; complete:(message:string)=>void; refresh:()=>void;
  entry: CustomerEntry; customers: CustomerEntry[]; documents: WorkDocument[]; allDocuments: WorkDocument[];
  orders: WorkOrder[] | null; allOrders: WorkOrder[] | null;
  owner: string; openInquiry?: () => void; openQuote: () => void; select: (id: string) => void; edit: () => void;
}) {
  const [revealed,setRevealed]=useState(false);
  const [detail, setDetail] = useState<Customer>();
  const [historyError, setHistoryError] = useState("");
  const [historyAttempt, setHistoryAttempt] = useState(0);
  useEffect(() => {
    if (entry.unfiled || entry.poolTeam) return;
    let active = true;
    void readCustomer(entry.id).then(value => {
      if (active) { setDetail(value); setHistoryError(""); }
    }).catch(() => { if (active) setHistoryError("暂时无法读取档案变更。"); });
    return () => { active = false; };
  }, [entry.id, entry.revision, entry.unfiled, entry.poolTeam, historyAttempt]);
  const c = detail && detail.revision === entry.revision ? detail : entry;
  const main = defaultContact(c);
  const quotes=documents.filter(d=>d.kind.includes("报价"));
  const latestQuote=quotes.map(q=>q.date).filter(Boolean).sort().at(-1);
  const latestOrder = orders?.map(o=>o.confirmedOn).filter(Boolean).sort().at(-1);
  const address = c.addresses.find(item => item.kind === "delivery" && item.isDefault);
  const result = metrics(documents, orders);
  const relevant = documents.filter(item => item.drawingChanges);
  const followups = documents.filter(item => item.followup)
    .sort((a, b) => (b.followup?.recordedAt ?? b.date ?? "").localeCompare(a.followup?.recordedAt ?? a.date ?? ""));
  const next = followups.map(item => item.followup?.nextAt || "").filter(Boolean).sort()[0];
  const history: HistoryRow[] = [
    ...documents.map(item => ({ ...item, date: displayDate(item.date), amount: amountText(item.amount), status: item.status || "—" })),
    ...(orders ?? []).map(item => ({ key: "order:" + item.id, href: item.href, code: item.id, subject: item.name, kind: "销售订单",
      date: displayDate(item.confirmedOn), amount: amountText(item.amount), status: item.stageLabel || "—" })),
  ];
  const businessHistory = <section className="customer-profile-block"><h3>业务往来</h3>
    {tab==="business"&&history.length>0&&<dl className="customer-profile-metrics customer-metrics">
      <ReadField label="报价单数" value={String(new Set(quotes.map(q=>q.key)).size)}/>
      <ReadField label="最近报价" value={latestQuote&&displayDate(latestQuote)}/>
      <ReadField label="累计成交额" value={amountText(result.total)}/>
      <ReadField label="最近成交" value={latestOrder&&displayDate(latestOrder)}/>
    </dl>}
    {history.length ? <div className="customer-profile-table"><SortableDataTable rows={history} columns={historyColumns}
      rowKey="key" caption="业务往来" defaultSort={{ key: "date", direction: "desc" }}/></div> :
      <p className="customer-muted">暂无关联的询价、报价或订单</p>}
  </section>;
  const peers = customers.filter(item => !item.unfiled && !item.poolTeam && item.id !== c.id).map(item => ({ item, summary:
    metrics(allDocuments.filter(document => document.customerId === item.id), allOrders?.filter(order => order.customerId === item.id) ?? null) }));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const scrollArea=heading.current?.closest(".customer-profile")?.parentElement;
    if(scrollArea)scrollArea.scrollTop=0;
    heading.current?.focus({preventScroll:true});
  }, [c.id]);
  const average = (key: "total" | "conversion" | "average" | "changes") => {
    const values = peers.flatMap(item => item.summary[key] ?? []);
    return values.length ? values.reduce((sum, item) => sum + item, 0) / values.length : null;
  };
  const comparison = [
    ["累计成交额", amountText(result.total), amountText(average("total"))],
    ["报价转订单率", rateText(result.conversion), rateText(average("conversion"))],
    ["平均交付周期", daysText(result.average), daysText(average("average"))],
    ["图纸变更次数", String(result.changes), average("changes")?.toFixed(1) ?? "—"],
  ];
  const totalsByType = new Map<string, number>();
  for (const order of orders ?? []) {
    if (order.type && typeof order.amount === "number" && Number.isFinite(order.amount)) {
      totalsByType.set(order.type, (totalsByType.get(order.type) ?? 0) + order.amount);
    }
  }
  const byMonth = new Map<string, number>();
  const current = month.formatToParts(new Date());
  const year = Number(current.find(part => part.type === "year")?.value);
  const monthIndex = Number(current.find(part => part.type === "month")?.value) - 1;
  for (let offset = 5; offset >= 0; offset--) {
    byMonth.set(new Date(Date.UTC(year, monthIndex - offset, 1)).toISOString().slice(0, 7), 0);
  }
  const hasOrderDates = orders?.some(order => /^\d{4}-\d{2}/.test(order.confirmedOn ?? "") && Number.isFinite(order.amount));
  for (const order of orders ?? []) {
    const key = order.confirmedOn?.slice(0, 7);
    if (key && byMonth.has(key) && Number.isFinite(order.amount)) byMonth.set(key, byMonth.get(key)! + order.amount!);
  }
  const credit = c.credit;
  const actions=desk && !entry.unfiled && <CustomerActions customer={c} desk={desk} complete={complete} refresh={refresh}/>;
  return <section className="customer-card customer-profile" aria-label="客户档案">
    <header className="customer-profile-header">
      <div className="customer-profile-title">
        <div><h1 ref={heading} tabIndex={-1}>{c.name}</h1>
          <div className="customer-profile-meta"><span>{assignedStatus(c)}</span>{c.priority && <strong className="customer-priority">重点客户</strong>}
            {credit?.grade && <span>信用 {credit.grade}</span>}{c.code && <span>{c.code}</span>}
            {c.region && <span><MapPin size={13}/>{c.region}</span>}{!c.poolTeam && owner && <span>负责人 {owner}</span>}</div></div>
        <div className="crm-profile-tools">
        {customers.length>1 && <div className="customer-switch"><Combobox label="切换客户"
          value="" onValueChange={value=>{if(value)select(value);}} placeholder="名称、编号或联系人" emptyMessage="没有匹配的客户"
          options={customers.filter(item=>item.id!==c.id).map(item=>({value:item.id,keywords:searchTerms(item),
            label:[item.name,item.code || (item.unfiled?"待建档":"")].filter(Boolean).join(" · ")}))}/></div>}
        {remove&&<CustomerMore remove choose={remove}/>}
        </div>
      </div>
      {!c.poolTeam&&<div className="customer-profile-actions">
        {!c.paused && <>
        <Button type="button" className="customer-primary" size="sm" onClick={openQuote}><Plus size={15}/>新建报价</Button>
        {available(c) && openInquiry && <Button type="button" variant="secondary" size="sm" onClick={openInquiry}>新建询价</Button>}</>}
        {(entry.unfiled || c.canEdit !== false) && <Button type="button" variant="secondary" size="sm" onClick={edit}><Pencil size={14}/>{entry.unfiled ? "建立档案" : "编辑资料"}</Button>}
        {c.pendingOwner&&!c.paused&&<span className="customer-muted">可建报价草稿，提交前请先分配负责人</span>}
        {c.paused && <span className="customer-muted">已停用，仅保留历史业务</span>}
      </div>}
    </header>
    {c.poolTeam ? actions : <Tabs value={tab} onValueChange={onTabChange} className="customer-tabs">
      <TabsList aria-label="客户档案内容"><TabsTrigger value="overview">客户信息</TabsTrigger>
        <TabsTrigger value="contacts">联系人与地址</TabsTrigger><TabsTrigger value="credit">商务与开票</TabsTrigger><TabsTrigger value="business">业务往来</TabsTrigger>
        <TabsTrigger value="compare">对比</TabsTrigger><TabsTrigger value="changes">变更历史</TabsTrigger></TabsList>
      <TabsContent value="overview">
        {entry.unfiled && <p className="customer-muted">客户名称来自报价记录，档案资料待补充。</p>}
        {(orders?.length||result.sent||result.changes)?<dl className="customer-profile-metrics customer-metrics">
          <ReadField label="累计成交额" value={amountText(result.total)}/>
          <ReadField label="订单 / 已发报价" value={(result.orders ?? "—") + " / " + result.sent}/>
          <ReadField label="报价转订单率" value={rateText(result.conversion)}/>
          <ReadField label="平均交付周期" value={daysText(result.average)}/>
        </dl>:null}
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>客户基本资料</h3><dl className="customer-facts">
            <ReadField label="客户名称" value={c.name}/><ReadField label="客户简称" value={c.alias}/>
            <ReadField label="原客户编码" value={c.sourceCode}/><ReadField label="客户类别" value={c.category}/>
            <ReadField label="合作起始" value={c.profile?.since ?? orders?.map(item => item.confirmedOn ?? "").filter(Boolean).sort()[0]}/>
            <ReadField label="跟进状态" value={c.status}/>
            <ReadField label="联系人" value={main?.name}/><ReadField label="手机" value={main?.mobile}/><ReadField label="联系电话" value={main?.phone}/>
            <ReadField label="联系邮箱" value={main?.email}/><ReadField label="收货地址" value={address?.address}/>
            <ReadField label="最近报价" value={latestQuote && displayDate(latestQuote)}/>
          <ReadField label="最近成交" value={latestOrder && displayDate(latestOrder)}/></dl>
            {c.notes && <p className="customer-notes">{c.notes}</p>}
          </section>
          <div className="crm-side">
        {!entry.unfiled&&<section className="customer-info-panel customer-profile-block">
          <h3>客户归属</h3><dl className="customer-facts">
            <ReadField label="负责人" value={owner}/><ReadField label="归属状态" value={ownership(c)}/>
            <ReadField label="原所属部门" value={c.sourceDepartment}/><ReadField label="使用状态" value={c.paused?"已停用":"正常"}/>
            <ReadField label="协办人" value={c.assistants?.map(id=>memberLabel(desk,id)).join("、")}/>
            <ReadField label="销售内勤" value={memberLabel(desk,c.coordinator)}/>
            {c.originalStaff?.owner&&<ReadField label="原业务员" value={c.originalStaff.owner}/>}
            {Boolean(c.originalStaff?.assistants.length)&&<ReadField label="原协办人" value={c.originalStaff?.assistants.join("、")}/>}
            {c.originalStaff?.coordinator&&<ReadField label="原销售内勤" value={c.originalStaff.coordinator}/>}
          </dl>{actions}
        </section>}
          <section className="customer-info-panel"><h3>下一次联系与跟进</h3>
            {next&&<dl className="customer-facts"><ReadField label="下次联系" value={displayDate(next)}/></dl>}
            {followups.length ? <ul className="customer-history">{followups.slice(0, 3).map(item => <li key={item.key}>
              <a href={item.href}><div><strong>{item.code}</strong><p>{item.followup?.note}</p></div>
                <span>{displayDate(item.followup?.recordedAt)}</span><ChevronRight size={15}/></a>
            </li>)}</ul> : <p className="customer-muted">暂无跟进记录</p>}
          </section>
          </div>
        </div>
        {businessHistory}
      </TabsContent>
      <TabsContent value="contacts">
        <section className="customer-info-panel"><h3>联系人 · {c.contacts.length}</h3>
          {!c.contacts.length&&<p className="customer-muted">还没有联系人</p>}
          <ul className="customer-entries">{c.contacts.map(item=><li key={item.id}>
            <div><strong>{item.name}</strong>{item.department&&<span>{item.department}</span>}{item.role&&<span>{item.role}</span>}
              {item.isDefault&&<small>主联系人</small>}{item.needsName?<small>姓名待补</small>:item.paused&&<small>已停用</small>}</div>
            <dl className="customer-facts">
              <ReadField label="手机" value={item.mobile}/><ReadField label="电话" value={item.phone}/>
              <ReadField label="邮箱" value={item.email}/><ReadField label="传真" value={item.fax}/>
              {item.sourceId&&<ReadField label="原联系人 ID" value={item.sourceId}/>}
            </dl>{item.notes&&<p>{item.notes}</p>}
          </li>)}</ul>
        </section>
        <section className="customer-info-panel customer-profile-block"><h3>地址 · {c.addresses.length}</h3>
          {!c.addresses.length&&<p className="customer-muted">还没有地址</p>}
          <ul className="customer-entries">{c.addresses.map(item=><li key={item.id}>
            <div><strong>{addressTypes[item.kind]}</strong><span>{item.label}</span>{item.isDefault&&<small>默认</small>}</div>
            <p>{item.address}</p>{item.postalCode&&<p>邮编 {item.postalCode}</p>}
            {Boolean(item.contactIds?.length)&&<p>关联联系人　{c.contacts.filter(p=>item.contactIds?.includes(p.id)).map(p=>p.name).join("、")}</p>}
          </li>)}</ul>
        </section>
      </TabsContent>
      <TabsContent value="credit">
        <section className="customer-info-panel">
          <div className="crm-check-heading"><h3>商务与开票</h3>
            {(c.business?.bankAccount||c.taxId)&&<button type="button" className="customer-text-button"
              onClick={()=>setRevealed(!revealed)}>{revealed?"隐藏完整号码":"查看完整号码"}</button>}</div>
          <dl className="customer-facts">
            <ReadField label="税号" value={masked(c.taxId,revealed)}/>
            {(Object.keys(businessFields) as BusinessKey[]).map(k=><ReadField key={k} label={businessFields[k]}
              value={k==="bankAccount"?masked(c.business?.[k],revealed):c.business?.[k]}/>)}
          </dl>
        </section>
        {credit&&<>
        <dl className="customer-profile-metrics customer-metrics"><ReadField label="信用等级" value={credit?.grade}/>
          <ReadField label="授信额度" value={amountText(credit?.limit)}/><ReadField label="应收余额" value={amountText(credit?.receivable)}/>
          <ReadField label="逾期金额" value={amountText(credit?.overdue)}/></dl>
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>结算条款</h3><dl className="customer-facts">
            <ReadField label="账期" value={credit?.terms}/><ReadField label="付款方式" value={credit?.paymentMethod}/>
            <ReadField label="开票约定" value={credit?.invoiceTerms}/></dl></section>
          <section className="customer-info-panel"><h3>最近回款记录</h3>
            {credit?.payments?.length ? <ul className="customer-entries">{credit.payments.slice(0, 3).map((item, index) =>
              <li key={index}><strong>{amountText(item.amount)}</strong><p>{[displayDate(item.date), item.reference].filter(Boolean).join(" · ")}</p></li>)}</ul> :
              <p className="customer-muted">{credit ? "暂无回款记录" : "信用、应收及回款数据待接入。"}</p>}
          </section>
        </div>
        </>}
      </TabsContent>
      <TabsContent value="business">
        {businessHistory}
        {(c.profile?.industry || c.profile?.scale || c.profile?.purchasing || result.changes>0)&&
        <dl className="customer-profile-metrics customer-facts"><ReadField label="主营业务" value={c.profile?.industry}/>
          <ReadField label="企业规模" value={c.profile?.scale}/><ReadField label="采购模式" value={c.profile?.purchasing}/>
          <ReadField label="图纸变更" value={result.changes + " 次"}/></dl>}
        {(Boolean(totalsByType.size) || hasOrderDates)&&<div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>产品结构占比</h3>
            {totalsByType.size && result.total ? <dl className="customer-facts">{[...totalsByType].map(([label, value]) =>
              <ReadField key={label} label={label} value={rateText(value / result.total!) + " · " + amountText(value)}/>)}</dl> :
              <p className="customer-muted">暂无成交产品结构</p>}</section>
          <section className="customer-info-panel"><h3>近 6 个月成交趋势</h3>
            {hasOrderDates ? <dl className="customer-facts">{[...byMonth].map(([label, value]) => <ReadField key={label} label={label} value={amountText(value)}/>)}</dl> :
              <p className="customer-muted">暂无可核验的成交记录</p>}</section>
        </div>}
      </TabsContent>
      <TabsContent value="compare">
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>当前客户与同类档案对比</h3>
            <table className="customer-compare"><thead><tr><th>指标</th><th>当前客户</th><th>其他客户均值</th></tr></thead>
              <tbody>{comparison.map(([label, actual, mean]) => <tr key={label}><th scope="row">{label}</th><td>{actual}</td><td>{mean}</td></tr>)}</tbody></table></section>
          <section className="customer-info-panel"><h3>客户排行</h3>
            {(() => {
              const ranked = [...peers, ...(entry.unfiled ? [] : [{ item: entry, summary: result }])]
                .filter(item => item.summary.total !== null && item.summary.total > 0)
                .sort((a, b) => b.summary.total! - a.summary.total!);
              return ranked.length ? <ol className="customer-ranking">{ranked.map(({ item, summary }) => <li key={item.id}>
                <button type="button" className="customer-text-button" aria-current={item.id === c.id} onClick={() => select(item.id)}>{item.name}</button>
                <span className="tabular">{amountText(summary.total)}</span></li>)}</ol> : <p className="customer-muted">暂无可排行的成交记录</p>;
            })()}</section>
        </div>
      </TabsContent>
      <TabsContent value="changes">
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>客户信息变更历史</h3>
            {historyError ? <p className="customer-error" role="alert">{historyError} <button type="button" onClick={() => setHistoryAttempt(value => value + 1)}>重试</button></p> :
              c.changes?.length ? <ul className="customer-entries">{c.changes.map(change => <li key={change.revision}>
              <div><strong>{change.fields.join("、")}</strong><span>{displayDate(change.at)}</span></div></li>)}</ul> :
              <p className="customer-muted">暂无已记录的档案变更</p>}</section>
          <section className="customer-info-panel"><h3>关联图纸变更记录</h3>{relevant.length ?
            <ul className="customer-history">{relevant.map(item => <li key={item.key}><a href={item.href}>
              <div><strong>{item.code}</strong><p>{item.subject}</p></div><span>{item.drawingChanges} 份历史图纸</span>
              <ChevronRight size={15}/></a></li>)}</ul> : <p className="customer-muted">暂无关联改图记录</p>}</section>
        </div>
      </TabsContent>
    </Tabs>}
  </section>;
}
