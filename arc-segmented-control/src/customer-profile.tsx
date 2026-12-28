import { WorkbenchTable } from "./workbench-table";
import { CustomerRetention } from "./customer-retention";
import { useEffect, useRef, useState } from "react";
import { CustomerInsights } from "./customer-insights";
import { ActivityTools, Timeline, timeline } from "./customer-activity";
import { ChevronRight, MapPin } from "lucide-react";
import { CustomerBusiness, type BusinessReceipt, type PaymentPlan } from "./customer-business";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { CustomerAction } from "./customer-recycle";
import { amountText, customerProfileMetrics } from "./customer-profile-metrics";
import type { QuoteRecordFields } from "./quote-record-fields";
import { CustomerActions } from "./customer-tools";
import { assignedStatus, customerNextFollowup, readCustomer, type Customer, type DirectoryOptions } from "./customers-api";

export type WorkDocument = QuoteRecordFields & {
  key: string; customerId?: string; customerName: string; ownerId?: string; code: string; kind: string; subject: string; href: string;
  date?: string; amount?: number | null; status?: string; statusDetail?: string; sent?: boolean; drawingChanges?: number;
  channel?:string; dispatchedAt?:string; firstSentAt?: string; signedAt?: string;
  quoteDate?: string; projectName?: string;
  currency?: string; productName?: string;
  followup?: { note: string; nextAt: string | null; recordedAt?: string };
};
export type WorkOrder = {
  customerPayments?:{id:string; number:string; cents:number; date:string}[];
  work?:{entries?:{id:string; number:string; cents:number; date:string;kind:string;reversal?:unknown}[]};
  finance?:{receivedAmount?:number; collectionStatus?:string; overdueStatus?:string | null; payments?:PaymentPlan[]};
  id: string; customerId?: string; customer?: string; name?: string; amount?: number | null; confirmedOn?: string; href?: string; cancelled?: boolean;
  stage?: string; due?: string; currency?: string; grossProfit?: number; sourceQuoteHref?: string;
  contractNumber?: string;
  stageLabel?: string; statusDetail?: string; type?: string; sourceQuote?: { code?: string }; delivery?: { receivedOn?: string; complete?: boolean };
};
export type CustomerEntry = Customer & { unfiled?: true };
const day = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
export const displayDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : day.format(new Date(value)) : "—";
export { amountText } from "./customer-profile-metrics";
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

export const maskCustomerNumber=(v:string|undefined,revealed:boolean)=>!v||revealed?v:"•••• "+(v.length>4?v.slice(-4):"");

export function CustomerProfile({ tagHost, boardOwner, entry, customers, documents, allDocuments, orders, allOrders,
  owner, select, desk, complete, refresh, tab, onTabChange, remove, contractsReady }: {
  tagHost?:HTMLElement|null; boardOwner?:string; contractsReady?: boolean;
  remove?:()=>void;
  tab: string; onTabChange: (tab: string) => void;
  desk?:DirectoryOptions; complete:(message:string)=>void; refresh:()=>void;
  entry: CustomerEntry; customers: CustomerEntry[]; documents: WorkDocument[]; allDocuments: WorkDocument[];
  orders: WorkOrder[] | null; allOrders: WorkOrder[] | null;
  owner: string; select: (id: string) => void;
}) {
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
  }, [entry, historyAttempt]);
  const c = detail && detail.id === entry.id && detail.revision === entry.revision ? detail : entry;
  const logs=timeline(c.activity?.records??[],documents);
  const quotes=documents.filter(d=>d.kind.includes("报价"));
  const result = metrics(documents, orders);
  const relevant = documents.filter(item => item.drawingChanges);
  const next = customerNextFollowup(c, quotes.map(item => item.followup?.nextAt));
  const peers = customers.filter(item => !item.unfiled && !item.poolTeam && item.id !== c.id).map(item => ({ item, summary:
    metrics(allDocuments.filter(document => document.customerId === item.id), allOrders?.filter(order => order.customerId === item.id) ?? null) }));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const scrollArea=heading.current?.closest(".customer-page");
    if(scrollArea)scrollArea.scrollTop=0;
    if(!document.activeElement?.closest("#customer-record-bar") || document.activeElement.matches(":disabled")){
      heading.current?.focus({preventScroll:true});
    }
  }, [c.id]);
  const average = (key: "total" | "conversion" | "average" | "changes") => {
    const values = peers.flatMap(item => item.summary[key] ?? []);
    return values.length ? values.reduce((sum, item) => sum + item, 0) / values.length : null;
  };
  const comparison = [
    ["累计订单额", amountText(result.total), amountText(average("total"))],
    ["报价转订单率", rateText(result.conversion), rateText(average("conversion"))],
    ["平均交付周期", daysText(result.average), daysText(average("average"))],
    ["图纸变更次数", String(result.changes), average("changes")?.toFixed(1) ?? "—"],
  ];
  const credit = c.credit;
  const invoiceOnly = document.documentElement.dataset.invoiceOnly === "true";
  const kpis = customerProfileMetrics(orders, contractsReady ? documents : null);
  const receivable = invoiceOnly ? undefined : credit?.receivable;
  const overdue = invoiceOnly ? undefined : credit?.overdue;
  const actions=desk && !entry.unfiled && <CustomerActions customer={c} desk={desk} complete={complete} refresh={refresh}/>;
  return <section className="customer-card customer-profile" aria-label="客户档案">
    <header className="customer-profile-header">
      <div className="customer-profile-title">
        <div><h1 ref={heading} tabIndex={-1}>{c.name}</h1>
          <div className="customer-profile-meta"><span>{assignedStatus(c)}</span>{c.priority && <strong className="customer-priority">重点客户</strong>}
            {credit?.grade && <span>信用 {credit.grade}</span>}{c.code && <span>客户 ID {c.code}</span>}
            {c.activity?.tags.map(tag=><span key={tag} className="ci-chip">{tag}</span>)}
            {c.region && <span><MapPin size={13}/>{c.region}</span>}{!c.poolTeam && owner && <span>负责人 {owner}</span>}</div></div>
        <div className="customer-profile-header-actions">
          {!c.poolTeam && actions}
          {remove && <CustomerAction remove choose={remove}/>}
        </div>
      </div>
      {!c.poolTeam&&((c.pendingOwner&&!c.canAssignPending)||c.paused)&&<div className="customer-profile-actions">
        {c.pendingOwner&&!c.paused&&<span className="customer-muted">销售人员为此客户创建报价草稿后，将自动成为负责人</span>}
        {c.paused && <span className="customer-muted">已停用，仅保留历史业务</span>}
      </div>}
    </header>
    {!c.poolTeam && contractsReady !== undefined &&
      <dl className="customer-detail-kpis" aria-label="客户经营指标">
        {[...kpis, { label: "应收余额", value: amountText(receivable),
          detail: overdue != null && overdue > 0 ? "逾期 " + amountText(overdue) :
            receivable == null ? "暂无应收数据" : undefined }].map(({ label, value, detail }) =>
          <div key={label}>
            <dt>{label}</dt>
            <dd><strong>{value}</strong>{detail && <small>{detail}</small>}</dd>
          </div>)}
      </dl>}
    <CustomerRetention key={c.id} customer={c} onConfirmed={message => { complete(message); refresh(); }} />
    {c.poolTeam ? actions : <Tabs value={tab} onValueChange={onTabChange} className="customer-tabs">
      <TabsList variant="workbench" aria-label="客户档案内容"><TabsTrigger value="overview">客户概览</TabsTrigger>
        <TabsTrigger value="archive">客户档案</TabsTrigger><TabsTrigger value="business">业务往来</TabsTrigger>
        <TabsTrigger value="communication">沟通记录</TabsTrigger>
        <TabsTrigger value="compare">对比</TabsTrigger><TabsTrigger value="changes">变更历史</TabsTrigger></TabsList>
      <TabsContent value="overview">
        <CustomerInsights orders={orders} documents={documents} ready={contractsReady===true}/>
        <section className="ci-panel customer-profile-block">
          <header><h3>最近动态</h3><button className="customer-text-button" onClick={()=>onTabChange("communication")}>全部沟通记录 ›</button></header>
          <p>来自沟通记录，按时间倒序</p><Timeline rows={logs} compact/>
        </section>
      </TabsContent>
      <TabsContent value="archive">
        {contractsReady === undefined && (orders?.length || result.sent || result.changes) ?
          <dl className="customer-profile-metrics customer-metrics">
            <ReadField label="累计订单额" value={amountText(result.total)}/>
            <ReadField label="订单 / 已发报价" value={(result.orders ?? "—") + " / " + result.sent}/>
            <ReadField label="报价转订单率" value={rateText(result.conversion)}/>
            <ReadField label="平均交付周期" value={daysText(result.average)}/>
          </dl> : null}
          <Tabs key={c.id} defaultValue="basic" className="customer-archive-cards">
            <TabsList variant="workbench" aria-label="档案卡片">
              <TabsTrigger value="basic">基本信息</TabsTrigger>
              <TabsTrigger value="contacts">联系人</TabsTrigger>
            </TabsList>
            <TabsContent value="basic" className="customer-info-panel customer-archive-basic">
              <header className="customer-basic-heading"><h3>基本信息</h3><p>客户主体与归属</p></header>
              <dl className="customer-facts customer-basic-fields">
                <ReadField label="客户名称" value={c.name}/>
                <ReadField label="客户简称" value={c.alias}/>
                <ReadField label="客户类型" value={c.category}/>
                <ReadField label="集团名称" value={c.groupName}/>
                <ReadField label="所属行业" value={c.profile?.industry}/>
                <ReadField label="所在地区" value={c.region}/>
                <ReadField label="客户等级" value={c.customerGrade}/>
                <ReadField label="客户状态" value={assignedStatus(c)}/>
                <ReadField label="负责人" value={owner}/>
                <ReadField label="下次跟进" value={next}/>
              </dl>
            </TabsContent>
            <TabsContent value="contacts" className="customer-info-panel">
              <h3>联系人</h3>
              <div className="customer-profile-table">
                <table aria-label="联系人明细" data-workbench-table-off="">
                  <thead><tr>{["姓名", "职位", "决策角色", "联系方式"].map(label =>
                    <th scope="col" key={label}>{label}</th>)}</tr></thead>
                  <tbody>{c.contacts.length ? c.contacts.map(contact => <tr key={contact.id}>
                    <td>{contact.name || "姓名待补"}{contact.isDefault && <small> · 主联系人</small>}
                      {contact.paused && <small> · 已停用</small>}</td>
                    <td>{contact.role || "—"}</td>
                    <td>{contact.decisionRole || "—"}</td>
                    <td>{maskCustomerNumber(contact.mobile || contact.phone, false) || contact.email || "—"}</td>
                  </tr>) : <tr><td colSpan={4}>暂无联系人</td></tr>}</tbody>
                </table>
              </div>
            </TabsContent>
          </Tabs>
        {credit&&<>
        <dl className="customer-profile-metrics customer-metrics"><ReadField label="信用等级" value={credit?.grade}/>
          <ReadField label="授信额度" value={amountText(credit?.limit)}/>{!invoiceOnly && <><ReadField label="应收余额" value={amountText(credit?.receivable)}/>
          <ReadField label="逾期金额" value={amountText(credit?.overdue)}/></>}</dl>
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>结算条款</h3><dl className="customer-facts">
            <ReadField label="账期" value={credit?.terms}/><ReadField label="付款方式" value={credit?.paymentMethod}/>
            <ReadField label="开票约定" value={credit?.invoiceTerms}/></dl></section>
        </div>
        </>}
      </TabsContent>
      <TabsContent value="business">
        <CustomerBusiness key={c.id} documents={quotes} orders={orders} cancelledOrders={c.cancelledOrders} communications={logs}/>
      </TabsContent>
      <TabsContent value="communication" forceMount hidden={tab!=="communication"}>
        <ActivityTools key={c.id} c={c} customers={customers.filter(item=>!item.poolTeam&&!item.unfiled)}
          owner={boardOwner||desk?.me||c.ownerId} host={tagHost??null} show={tab==="communication"} rows={logs}
          activity={c.activity} onSaved={activity=>setDetail({...c,activity})}/>
      </TabsContent>
      <TabsContent value="compare">
        <div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>当前客户与其他客户对比</h3>
            <div className="customer-compare-scroll"><WorkbenchTable className="customer-compare"><thead><tr><th>指标</th><th>当前客户</th><th>其他客户均值</th></tr></thead>
              <tbody>{comparison.map(([label, actual, mean]) => <tr key={label}><th scope="row">{label}</th><td>{actual}</td><td>{mean}</td></tr>)}</tbody></WorkbenchTable></div></section>
          <section className="customer-info-panel"><h3>客户排行</h3>
            {(() => {
              const ranked = [...peers, ...(entry.unfiled ? [] : [{ item: entry, summary: result }])]
                .filter(item => item.summary.total !== null && item.summary.total > 0)
                .sort((a, b) => b.summary.total! - a.summary.total!);
              return ranked.length ? <ol className="customer-ranking">{ranked.map(({ item, summary }) => <li key={item.id}>
                <button type="button" className="customer-text-button" aria-current={item.id === c.id} onClick={() => select(item.id)}>{item.name}</button>
                <span className="tabular">{amountText(summary.total)}</span></li>)}</ol> : <p className="customer-muted">暂无可排行的订单记录</p>;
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
