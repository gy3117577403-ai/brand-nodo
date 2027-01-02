import { contractCode } from "./contract-code";
import { WorkbenchTable } from "./workbench-table";
import { CustomerRetention } from "./customer-retention";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CustomerInsights } from "./customer-insights";
import { ActivityTools, Timeline, timeline } from "./customer-activity";
import { ChevronRight, Copy, Eye, EyeOff, Plus, Star, X } from "lucide-react";
import { businessMoney, orderStatus, CustomerBusiness, type BusinessReceipt, type PaymentPlan } from "./customer-business";
import { amountText, customerProfileMetrics } from "./customer-profile-metrics";
import type { QuoteRecordFields } from "./quote-record-fields";
import { addressTypes, businessFields, defaultContact, followupDates, type BusinessKey, assignedStatus, customerNextFollowup, readCustomer, type Customer, type DirectoryOptions } from "./customers-api";

export type WorkDocument = QuoteRecordFields & {
  key: string; customerId?: string; customerName: string; ownerId?: string; code: string; kind: string; subject: string; href: string;
  date?: string; amount?: number | null; status?: string; statusDetail?: string; sent?: boolean; drawingChanges?: number;
  channel?:string; dispatchedAt?:string; firstSentAt?: string; signedAt?: string;
  quoteDate?: string; projectName?: string;
  currency?: string; productName?: string;
  followup?: { note: string; nextAt: string | null; recordedAt?: string };
};
export type WorkContract = {
  id: string; customerId: string; project?: string; date?: string; status?: string; href: string;
  currency?: string; amount?: number | null;
};
export type WorkOrder = {
  settlement?:{invoice:string; reconcile:string; receipts:string};
  customerPayments?:{id:string; number:string; cents:number; date:string}[];
  work?:{invoiceApproval?:{state:string}|null;entries?:{id:string; number:string; cents:number; date:string;kind:string;reversal?:unknown}[]};
  finance?:{total?:number; paid?:number; billed?:number; due?:string; receivedAmount?:number; collectionStatus?:string; overdueStatus?:string | null; payments?:PaymentPlan[]};
  id: string; customerId?: string; customer?: string; name?: string; amount?: number | null; confirmedOn?: string; href?: string; cancelled?: boolean;
  stage?: string; due?: string; currency?: string; grossProfit?: number; sourceQuoteHref?: string;
  contractNumber?: string;
  stageLabel?: string; statusDetail?: string; type?: string; sourceQuote?: { code?: string }; delivery?: { receivedOn?: string; complete?: boolean; hasShipped?: boolean };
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
  return <div><dt>{label}</dt><dd>{value || "—"}</dd></div>;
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

function CopyValue({value,label}:{value:string;label:string}){
  const [state,setState]=useState("");
  useEffect(()=>{if(state){const timer=setTimeout(()=>setState(""),1800);return ()=>clearTimeout(timer);}},[state]);
  async function copy(){
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(value);
      else {
        // The office workbench also runs on an HTTP intranet origin.
        const previous=document.activeElement;
        const field=document.createElement("textarea");
        field.value=value;field.readOnly=true;field.style.cssText="position:fixed;left:-9999px;top:0";
        document.body.append(field);
        try{field.select();if(!document.execCommand("copy"))throw Error();}
        finally{field.remove();if(previous instanceof HTMLElement)previous.focus({preventScroll:true});}
      }
      setState("已复制");
    }catch{setState("请手动复制");}
  }
  return value?<button type="button" className="hub-copy" aria-label={"复制"+label} title={"复制"+label} onClick={()=>void copy()}>
    {state?<small role="status">{state}</small>:<Copy size={14}/>}</button>:null;
}
function PrivateField({value,label,allowed}:{value?:string;label:string;allowed:boolean}){
  const [open,setOpen]=useState(false);
  if(!value)return <>—</>;
  const visible=allowed&&open;
  return <span className="hub-private">{maskCustomerNumber(value,visible)}
    {allowed&&<button className="hub-copy" aria-label={(visible?"隐藏":"查看")+label} title={visible?"隐藏":"查看"}
      onClick={()=>setOpen(!open)}>{visible?<EyeOff size={14}/>:<Eye size={14}/>}</button>}
    {visible&&<CopyValue value={value} label={label}/>}</span>;
}
function dealTotals(orders:WorkOrder[],balance:boolean){
  const totals=new Map<string,number>();
  for(const o of orders){
    const code=o.currency||"CNY";
    const cents=balance ? o.finance?.total!=null&&o.finance.paid!=null ? Math.max(0,o.finance.total-o.finance.paid) : NaN
      :o.amount==null?NaN:Math.round(o.amount*100);
    if(!Number.isFinite(cents))return "—";
    totals.set(code,(totals.get(code)||0)+cents);
  }
  return [...totals].map(([code,n])=>businessMoney(n/100,code)).join(" / ")||"—";
}
function Overview({c,orders,quotes,contracts,logs,invoiceOnly,next,edit,changeTab,pending,unavailable,stale}:{
  c:Customer;orders:WorkOrder[]|null;quotes:WorkDocument[];contracts?:WorkContract[]|null;logs:ReturnType<typeof timeline>;
  invoiceOnly:boolean;next:string;edit?:(section:string)=>void;changeTab:(tab:string)=>void;
  pending:boolean;unavailable?:boolean;stale?:boolean;
}){
  const contact=defaultContact(c)??c.contacts.find(p=>!p.paused);
  const addresses=c.addresses.filter(p=>p.kind==="delivery");
  const address=addresses.find(p=>p.isDefault)??addresses[0];
  const deals=(orders??[]).filter(o=>!o.cancelled);
  const current=[
    ...deals.filter(o=>o.stage!=="closed"&&o.stageLabel!=="已完成").map(o=>({
      kind:"销售订单",key:o.id,date:o.confirmedOn,href:o.href,title:o.name,state:orderStatus(o)
    })),
    ...(contracts??[]).filter(d=>!["已取消","已作废","作废","已撤销","已转订单","已签章","已签订"].includes(d.status||"")&&!deals.some(o=>o.contractNumber===d.id))
      .map(d=>({kind:"合同",key:contractCode(d.id),date:d.date,href:d.href,title:d.project,state:d.status||"—"})),
    ...quotes.filter(q=>!q.signedAt&&!["已转销售订单","已转订单","已签章","输单","搁置","作废","已取消"].includes(q.status||""))
      .map(q=>({kind:"报价",key:q.code,date:q.date,href:q.href,title:q.projectName||q.productName||q.subject,state:q.statusDetail||q.status||"—"}))
  ].sort((a,b)=>(b.date||"").localeCompare(a.date||""));
  return <div className="hub-overview">
    <section className="hub-panel hub-contact">
      <header><h3>{contact?.isDefault?"主联系人":"联系人"}</h3>
        {edit&&<button onClick={()=>edit("people")}>{contact?"编辑":"添加联系人"}</button>}</header>
      {contact?<><strong>{contact.name}</strong><span>{[contact.department,contact.role].filter(Boolean).join(" · ")}</span>
        <dl className="hub-lines">
          <div><dt>手机号</dt><dd><PrivateField label="手机号" value={contact.mobile} allowed={!!c.canEdit}/></dd></div>
          <div><dt>电话</dt><dd><PrivateField label="电话" value={contact.phone} allowed={!!c.canEdit}/></dd></div>
          {contact.email&&<ReadField label="邮箱" value={contact.email}/>}
        </dl></>:<p>暂无可用联系人</p>}
      <div className="hub-delivery"><h4>收货地址</h4>{address?<span>{address.address}<CopyValue label="收货地址" value={address.address}/></span>:
        edit?<button onClick={()=>edit("places")}>添加收货地址</button>:<p>暂无收货地址</p>}</div>
    </section>
    <section className="hub-panel hub-current"><header><h3>进行中的业务</h3>
      <button onClick={()=>changeTab("business")}>全部业务 <ChevronRight size={14}/></button></header>
      {(stale||unavailable||!orders||contracts===null)&&<small className="hub-warning">{stale?"订单暂未同步，显示上次进度":"部分单据尚未获取"}</small>}
      {current.length?<ul>{current.slice(0,5).map(row=><li key={row.kind+row.href+row.key}>
        <a href={row.href}><span>{row.kind}</span><strong>{row.key}</strong><span title={row.title}>{row.title}</span><b>{row.state}</b></a>
      </li>)}</ul>:<p>{pending?"正在读取业务…":"暂无可查看的进行中业务"}</p>}
      {deals.length>0&&<dl className="hub-totals">
        <ReadField label="累计成交额" value={dealTotals(deals,false)}/>
        <ReadField label="成交订单" value={deals.length+" 单"}/>
        <ReadField label="最近成交" value={displayDate(deals.map(o=>o.confirmedOn||"").sort().at(-1))}/>
        {!invoiceOnly&&<ReadField label="应收余额" value={dealTotals(deals,true)}/>}
      </dl>}
    </section>
    <section className="hub-panel hub-log">
      <header><h3>最近跟进</h3>{next&&<span>下次跟进 {next}</span>}<button onClick={()=>changeTab("communication")}>跟进记录 <ChevronRight size={14}/></button></header>
      <Timeline rows={logs} compact/>
    </section>
  </div>;
}

function Archive({c,edit,owner,invoiceOnly,next}:{c:Customer;edit?:(part:string)=>void;owner:string;invoiceOnly:boolean;next:string}){
  const [show,setShow]=useState(false);
  const revealed=!!c.canEdit&&show;
  const credit=c.credit;
  const heading=(label:string,part:string)=><header><h3>{label}</h3>
    {edit&&<button onClick={()=>edit(part)} aria-label={"编辑"+label}>编辑</button>}</header>;
  const invoice=[["开票抬头",c.business?.invoiceTitle],["税号",c.taxId],["开票电话",c.business?.invoicePhone],
    ["开票地址",c.addresses.find(a=>a.kind==="invoice"&&a.isDefault)?.address||c.addresses.find(a=>a.kind==="invoice")?.address],
    ["开户银行",c.business?.bank],["银行账号",c.business?.bankAccount]].filter(([,value])=>value);
  return <div className="hub-archive">
    <section className="hub-panel">{heading("基本信息","base")}<dl className="customer-facts">
      <ReadField label="客户名称" value={c.name}/><ReadField label="客户简称" value={c.alias}/>
      <ReadField label="原客户编码" value={c.sourceCode}/><ReadField label="客户类别" value={c.category}/>
      <ReadField label="集团名称" value={c.groupName}/><ReadField label="所属行业" value={c.profile?.industry}/>
      <ReadField label="所在地区" value={c.region}/><ReadField label="客户等级" value={c.customerGrade}/>
      <ReadField label="客户状态" value={assignedStatus(c)}/><ReadField label="负责人" value={owner}/>
      <ReadField label="下次跟进" value={next}/><ReadField label="商务备注" value={c.notes}/>
    </dl></section>
    <section className="hub-panel">{heading("联系人","people")}
      {c.contacts.length?c.contacts.map(p=><div className="hub-archive-item" key={p.id}>
        <strong>{p.name||"姓名待补"}{p.isDefault&&" · 主联系人"}{p.paused&&" · 已停用"}</strong>
        <span>{[p.department,p.role,p.decisionRole].filter(Boolean).join(" · ")}</span>
        <dl className="hub-lines">{[["手机号",p.mobile],["电话",p.phone]].map(([key,value])=>value?
          <div key={key}><dt>{key}</dt><dd><PrivateField value={value} label={key!} allowed={!!c.canEdit}/></dd></div>:null)}
          {p.email&&<ReadField label="邮箱" value={p.email}/>}</dl></div>):<p>暂无联系人</p>}
    </section>
    <section className="hub-panel">{heading("地址","places")}
      {c.addresses.length?c.addresses.map(a=><div className="hub-archive-item" key={a.id}>
        <strong>{addressTypes[a.kind]}{a.isDefault&&" · 默认"}</strong><span>{a.label}</span>
        <p>{a.address}<CopyValue label="地址" value={a.address}/></p>
      </div>):<p>暂无地址</p>}
    </section>
    <section className="hub-panel">{heading("商务与开票","payment")}
      {c.canEdit&&invoice.length>0&&<div className="hub-invoice-copy"><button onClick={()=>setShow(!show)}>{revealed?"隐藏":"查看"}开票资料</button>
        {revealed&&<CopyValue label="开票资料" value={invoice.map(row=>row.join("　")).join("\n")}/>}</div>}
      <dl className="customer-facts"><ReadField label="税号" value={maskCustomerNumber(c.taxId,revealed)}/>
        {(Object.keys(businessFields) as BusinessKey[]).map(key=>{
          const value=c.business?.[key];
          return value?<ReadField key={key} label={businessFields[key]}
            value={["bankAccount","invoicePhone"].includes(key)?maskCustomerNumber(value,revealed):value}/>:null;
        })}
        {credit&&<><ReadField label="信用等级" value={credit.grade}/><ReadField label="授信额度" value={amountText(credit.limit)}/>
          <ReadField label="账期" value={credit.terms}/><ReadField label="开票约定" value={credit.invoiceTerms}/>
          <ReadField label="付款方式" value={credit.paymentMethod}/>
          {!invoiceOnly&&<><ReadField label="档案应收余额" value={amountText(credit.receivable)}/>
            <ReadField label="档案逾期金额" value={amountText(credit.overdue)}/></>}</>}
      </dl>
    </section>
  </div>;
}
export function CustomerProfile({ boardOwner, entry, customers, documents, allDocuments, orders, allOrders,
  owner, select, desk, complete, tab, onTabChange, contractsReady, contracts, menu, quote, edit,
  quick, documentsPending, quotesUnavailable, orderStale }: {
  boardOwner?:string; contractsReady?:boolean; contracts?:WorkContract[]|null;
  menu:ReactNode;quote?:()=>void;edit?:(part:string)=>void;quick?:boolean;documentsPending:boolean;quotesUnavailable?:boolean;orderStale?:boolean;
  tab: string; onTabChange: (tab: string) => void;
  desk?:DirectoryOptions; complete:(message:string)=>void;
  entry: CustomerEntry; customers: CustomerEntry[]; documents: WorkDocument[]; allDocuments: WorkDocument[];
  orders: WorkOrder[] | null; allOrders: WorkOrder[] | null;
  owner: string; select: (id: string) => void;
}) {
  const [detail,setDetail]=useState<Customer>();
  const [host,setHost]=useState<HTMLSpanElement|null>(null);
  const [historyError,setHistoryError]=useState("");
  const [historyAttempt,setHistoryAttempt]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if(entry.unfiled||entry.poolTeam)return;
    let active=true;
    void readCustomer(entry.id).then(value=>{
      if(active){setDetail(value);setHistoryError("");}
    }).catch(()=>{if(active){setDetail(undefined);setHistoryError("暂时无法读取完整档案。");}});
    return ()=>{active=false;};
  },[entry,historyAttempt]);
  useEffect(()=>{
    const page=heading.current?.closest(".customer-page");
    if(page)page.scrollTop=0;
    heading.current?.focus({preventScroll:true});
  },[entry.id]);
  const c=detail&&detail.id===entry.id&&detail.revision===entry.revision&&!entry.poolTeam&&
    entry.canEdit===detail.canEdit&&entry.ownerId===detail.ownerId?detail:entry;
  const quotes=[...new Map(documents.filter(d=>d.kind.includes("报价")).map(d=>[d.key,d])).values()];
  const logs=timeline(c.activity?.records??[],quotes);
  const next=customerNextFollowup(c,followupDates(quotes));
  const invoiceOnly=document.documentElement.dataset.invoiceOnly==="true";
  const failure=historyError&&<p className="customer-error" role="alert">{historyError}
    <button onClick={()=>setHistoryAttempt(n=>n+1)}>重试</button></p>;
  const panels=[["overview","客户概览"],["archive","客户资料"],["business","业务往来"],["communication","跟进记录"]];
  const extra=tab==="compare"?"经营分析":tab==="changes"?"变更历史":"";
  const body=entry.unfiled?"business":tab;
  function analysis(){
    const result=metrics(quotes,orders);
    const kpis=customerProfileMetrics(orders,contractsReady?quotes:null);
    const byCustomer=<T extends {customerId?:string},>(rows:T[])=>{
      const groups=new Map<string,T[]>();
      for(const row of rows)if(row.customerId){
        if(!groups.has(row.customerId))groups.set(row.customerId,[]);
        groups.get(row.customerId)!.push(row);
      }
      return groups;
    };
    const byQuote=byCustomer(allDocuments),byOrder=byCustomer((allOrders||[]).filter(o=>!o.cancelled));
    const peers=customers.filter(item=>!item.unfiled&&!item.poolTeam&&item.id!==c.id).map(item=>({item,summary:
      metrics(byQuote.get(item.id)||[],allOrders?byOrder.get(item.id)||[]:null)}));
    const average=(key:"total"|"conversion"|"average"|"changes")=>{
      const samples=peers.flatMap(item=>item.summary[key]??[]);
      return samples.length?samples.reduce((sum,v)=>sum+v,0)/samples.length:null;
    };
    const comparison=[
      ["累计订单额",amountText(result.total),amountText(average("total"))],
      ["报价转订单率",rateText(result.conversion),rateText(average("conversion"))],
      ["平均交付周期",daysText(result.average),daysText(average("average"))],
      ["图纸变更次数",String(result.changes),average("changes")?.toFixed(1)??"—"],
    ];
    return <>
      <dl className="customer-detail-kpis" aria-label="客户经营指标">
        {[...kpis,...(invoiceOnly?[]:[{label:"应收余额",value:dealTotals(orders||[],true),detail:undefined}])].map(({label,value,detail})=>
          <div key={label}><dt>{label}</dt><dd><strong>{value}</strong>{detail&&<small>{detail}</small>}</dd></div>)}
      </dl>
      <CustomerInsights orders={orders} documents={quotes} ready={contractsReady===true}/>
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
    </>;
  }
  const relevant=quotes.filter(item=>item.drawingChanges);
  return <section className="customer-card customer-profile" aria-label="客户详情">
    <header className="hub-profile-head">
      <div className="hub-identity"><div>
        <h1 ref={heading} tabIndex={-1}>{c.name}</h1>
        {!c.poolTeam&&<CopyValue value={c.name} label="客户名称"/>}
        {c.priority&&<Star size={15} fill="currentColor" aria-label="重点客户"/>}
        <span className="crm-state" data-tone={c.paused?"muted":c.pendingOwner||entry.unfiled?"amber":"green"}>{assignedStatus(c)}</span>
      </div>
      <div className="customer-profile-meta">
        {c.code&&<span>{c.code}</span>}{c.region&&<span>{c.region}</span>}
        {!c.poolTeam&&owner&&<span>负责人　{owner}</span>}
        {c.credit?.grade&&<span>信用 {c.credit.grade}</span>}
        {c.activity?.tags.map(tag=><span className="ci-chip" key={tag}>{tag}</span>)}
      </div></div>
      <div className="hub-actions">
        {quote&&<button className="hub-button hub-primary" onClick={quote}><Plus size={15}/>发起报价</button>}
        {entry.unfiled&&edit&&<button className="hub-button hub-primary" onClick={()=>edit("base")}>建立档案</button>}
        <span ref={setHost}/>{menu}
      </div>
    </header>
    {c.poolTeam?<section className="hub-panel hub-pool">
      <h3>{c.paused?"客户已停用":c.mine?"申请已提交":c.requested?"认领待审批":"等待认领"}</h3>
      <p>{c.claimant&&c.claimant+" · "+c.requestedAt?.slice(0,10)+"　"}办理组 {c.poolTeam} · 分配前隐藏联系人、地址和商务资料。</p>
    </section>:<>
      {c.paused?<p className="hub-hint">客户已停用，仅可查阅历史业务。</p>:
        c.pendingOwner?<p className="hub-hint">待分配 · 销售成功建立首份报价草稿后，按现有归属规则确定负责人。</p>:
        entry.unfiled?<p className="hub-hint">以下为同名且未关联档案的历史报价。建档不会改写原单据。</p>:null}
      {failure}
      {!entry.unfiled&&<nav className="hub-sections" aria-label="客户详情栏目">
        {panels.map(([value,label])=><button key={value} aria-pressed={body===value} onClick={()=>onTabChange(value)}>{label}</button>)}
        {extra&&<button aria-pressed="true" onClick={()=>onTabChange("overview")}>{extra} <X size={13}/></button>}
      </nav>}
      <div className="hub-body" key={body}>
        {body==="overview"&&<>
          <Overview c={c} orders={orders} quotes={quotes} contracts={contracts} logs={logs} invoiceOnly={invoiceOnly} next={next}
            edit={edit} changeTab={onTabChange} pending={documentsPending} unavailable={quotesUnavailable} stale={orderStale}/>
          <CustomerRetention customer={c} onConfirmed={complete}/>
        </>}
        {body==="archive"&&<Archive c={c} owner={owner} next={next} invoiceOnly={invoiceOnly} edit={edit}/>}
        {body==="business"&&<CustomerBusiness documents={quotes} orders={orders} cancelledOrders={c.cancelledOrders} communications={logs}
          contracts={contracts} pending={documentsPending} unavailable={quotesUnavailable} orderStale={orderStale} unfiled={entry.unfiled}/>}
        {body==="compare"&&analysis()}
        {body==="changes"&&<><div className="customer-profile-grid">
          <section className="customer-info-panel"><h3>客户信息变更历史</h3>
            {c.changes?.length ? <ul className="customer-entries">{c.changes.map(change => <li key={change.revision}>
              <div><strong>{change.fields.join("、")}</strong><span>{displayDate(change.at)}</span></div></li>)}</ul> :
              <p className="customer-muted">暂无已记录的档案变更</p>}</section>
          <section className="customer-info-panel"><h3>关联图纸变更记录</h3>{relevant.length ?
            <ul className="customer-history">{relevant.map(item => <li key={item.key}><a href={item.href}>
              <div><strong>{item.code}</strong><p>{item.subject}</p></div><span>{item.drawingChanges} 份历史图纸</span>
              <ChevronRight size={15}/></a></li>)}</ul> : <p className="customer-muted">暂无关联改图记录</p>}</section>
        </div></>}
      </div>
      {c.activity?<ActivityTools c={c} customers={customers.filter(item=>!item.poolTeam&&!item.unfiled)} quick={quick}
        owner={boardOwner||desk?.me||c.ownerId} host={host} show={body==="communication"} rows={logs}
        activity={c.activity} onSaved={activity=>{setDetail({...c,activity});complete("跟进资料已保存");}}/>:
        body==="communication"&&<section className="hub-panel">
          {c.pendingOwner?<p>分配负责人后可记录跟进。</p>:!detail&&!historyError?<p>正在读取跟进记录…</p>:null}<Timeline rows={logs}/>
        </section>}
    </>}
  </section>;
}
