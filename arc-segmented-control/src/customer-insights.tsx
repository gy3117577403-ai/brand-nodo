import { WorkbenchTable } from "./workbench-table";
import { useState } from "react";
import { confirmedOrderDay } from "./home-order-data";
import { beijingQuoteDayKey } from "./recent-quote-data";
import type { WorkDocument, WorkOrder } from "./customer-profile";
import { amountText } from "./customer-profile-metrics";
import { signedQuoteCounts, signedQuoteFormula } from "./signed-quote-rate";

export function CustomerInsights({orders,documents,ready}:{orders:WorkOrder[]|null;documents:WorkDocument[];ready:boolean}){
  const [quarter,setQuarter]=useState(false);
  const today=beijingQuoteDayKey(Date.now());
  const year=Number(today.slice(0,4)), month=Number(today.slice(5,7));
  const step=quarter?3:1;
  const total=(y:number,start:number)=>{
    if(!orders || (y===year && start>month)) return null;
    let cents=0;
    for(const order of orders){
      const d=confirmedOrderDay(order), m=Number(d.slice(5,7));
      if(order.cancelled || d>today || Number(d.slice(0,4))!==y || m<start || m>=start+step) continue;
      if(!Number.isFinite(order.amount))return null;
      cents+=Math.round(order.amount!*100);
    }
    return cents/100;
  };
  const points=Array.from({length:12/step},(_,i)=>({label:(i+1)+(quarter?"季度":"月"),
    current:total(year,i*step+1),prior:total(year-1,i*step+1)}));
  const peak=Math.max(1,...points.flatMap(p=>[p.current||0,p.prior||0]));
  const values=points.filter(p=>p.current!==null);
  const average=values.length===Math.ceil(month/step)?values.reduce((sum,p)=>sum+p.current!,0)/values.length:null;
  const x=(i:number)=>26+496*i/(points.length-1), y=(n:number)=>145-115*n/peak;
  function line(key:"current"|"prior"){
    return points.map((p,i)=>{
      const n=p[key],last=points[i-1]?.[key];
      return n===null ? null : <g key={i} className={"ci-"+key}>
        {last!=null && <>{key==="current"&&<polygon points={[x(i-1),145,x(i-1),y(last),x(i),y(n),x(i),145].join(" ")} fill="currentColor" opacity=".1"/>}
          <line x1={x(i-1)} y1={y(last)} x2={x(i)} y2={y(n)} stroke="currentColor" strokeWidth="2" strokeDasharray={key==="prior"?"5 4":undefined}/></>}
        <circle cx={x(i)} cy={y(n)} r="3" fill="currentColor"><title>{year-(key==="prior"?1:0)} 年 {p.label}　{amountText(n)}</title></circle>
      </g>;
    });
  }
  const { sent, won: signed } = signedQuoteCounts(documents, "0000-01-01", today);
  const won=ready?signed:null;
  const orderCount = orders && new Set(orders.filter(order => {
    const confirmed = confirmedOrderDay(order);
    return !order.cancelled && confirmed && confirmed <= today;
  }).map(order => order.id)).size;
  const rate=(n:number|null,d:number)=>n===null||!d?"—":(n/d*100).toFixed(1)+"%";
  const success=rate(won,sent);
  return <div className="ci-grid">
    <section className="ci-panel">
      <header><h3>订单趋势</h3><div className="ci-period">{["月度","季度"].map((label,i)=>
        <button key={label} aria-pressed={quarter===!!i} onClick={()=>setQuarter(!!i)}>{label}</button>)}</div></header>
      <p>本年对比去年 · 虚线表示本年{quarter?"季":"月"}均金额</p>
      {orders?<><svg viewBox="0 0 550 177" role="img" aria-label="订单金额同比趋势">
        {[30,87,145].map(h=><line key={h} x1="26" y1={h} x2="522" y2={h} stroke="var(--line)"/>)}
        {line("prior")}{line("current")}
        {average!==null && <line x1="26" x2="522" y1={y(average)} y2={y(average)} stroke="#ca740a" strokeDasharray="3 4"/>}
        {points.map((p,i)=><text key={i} x={x(i)} y="166" textAnchor="middle" fontSize="11" fill="var(--secondary)">{p.label}</text>)}
      </svg>
      <div className="ci-legend"><span>本年金额</span><span>去年金额</span><span>本年平均 {amountText(average)}</span></div>
      <details><summary>查看金额明细</summary><WorkbenchTable><thead><tr><th>周期</th><th>本年</th><th>去年</th></tr></thead>
        <tbody>{points.map(p=><tr key={p.label}><td>{p.label}</td><td>{amountText(p.current)}</td><td>{amountText(p.prior)}</td></tr>)}</tbody></WorkbenchTable></details>
      </>:<p>暂未获取订单数据</p>}
    </section>
    <section className="ci-panel ci-funnel-panel"><h3>报价 → 赢单 → 订单</h3><p>{signedQuoteFormula}</p>
      <div className="ci-funnel">
        <div><strong>报价 {sent}</strong></div>
        <div><strong>赢单 {won ?? "—"}</strong></div>
        <div><strong>订单 {orderCount ?? "—"}</strong></div>
      </div>
      <div className="ci-rates">签章成交率 <b>{success}</b>（{won ?? "—"}/{sent}）</div>
      <p className="ci-tip">截至今天，报价和赢单按原报价单去重，订单按已确认订单编号计数。</p>
    </section>
  </div>;
}
