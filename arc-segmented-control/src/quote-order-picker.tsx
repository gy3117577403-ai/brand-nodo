import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ChevronRight, Paperclip } from "lucide-react";
import * as Hint from "@radix-ui/react-tooltip";
import { Checkbox } from "./arc/checkbox/checkbox";
import Button from "./arc/button/button";
import { request } from "./customers-api";
import { IntakeProgress, ResultName, StartSearch } from "./quote-start-search";

type OrderLine={
  key:string; name:string; specification:string; quantity:number; unit:string; unitPriceCents:number|null;
  drawingNames:string[]; hasSelection:boolean; requiresKey?:string;
};
export type QuoteOrder={
  id:string; customerId:string; customer:string; confirmedOn:string; token:string; lines:OrderLine[];
};
type Page={orders:QuoteOrder[];hasMore:boolean};
export type HistoryChoice={orderId:string;token:string;lineKeys:string[]};
export const initialHistory={query:"", choice:null as HistoryChoice|null};
type Search=typeof initialHistory;
const amount=new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY"});
const empty:Page={orders:[],hasMore:false};

function productKeys(order:QuoteOrder, selected:string[], key:string, add:boolean) {
  const keys=new Set(selected);
  if(add) {
    let next:string|undefined=key;
    while(next && !keys.has(next)){
      keys.add(next);
      const current:string=next;
      next=order.lines.find(line=>line.key===current)?.requiresKey;
    }
  } else {
    keys.delete(key);
    // An independent accessory cannot be copied with a missing cabinet reference.
    for(const line of order.lines) if(line.requiresKey===key) keys.delete(line.key);
  }
  return order.lines.filter(line=>keys.has(line.key)).map(line=>line.key);
}

export function OrderPicker({ input, customerId, customerName, search, disabled, update, current }: {
  input:RefObject<HTMLInputElement|null>; customerId?:string; customerName?:string; search:Search; disabled:boolean;
  update:(search:Search,order:QuoteOrder|null)=>void; current:QuoteOrder|null;
}) {
  const [page,setPage]=useState<Page>(empty);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(true);
  const [attempt,retry]=useState(0);
  const [offset,setOffset]=useState(0);
  const {query,choice}=search;
  const id=choice?.orderId;
  const token=choice?.token;
  const key=id||query.trim();
  const selected=current && choice && current.id===id && current.token===token ? current : null;
  const back=useRef<HTMLButtonElement>(null);
  const latest=useRef({update,search});
  latest.current={update,search};
  useEffect(()=>{
    if(selected) {back.current?.focus({preventScroll:true});return;}
    const controller=new AbortController();
    const params=new URLSearchParams({q:key,offset:String(offset)});
    if(customerId) params.set("customerId",customerId);
    if(customerName) params.set("customerName",customerName);
    setPending(true);setError("");
    if(!offset) setPage(empty);
    const timer=window.setTimeout(async()=>{
      try {
        const result=await request<Page>("/quote-orders?"+params,"GET",undefined,controller.signal);
        if(controller.signal.aborted)return;
        const {orders}=result;
        if(id) {
          // Recovery stores only identifiers, never a stale order, prices or customer details.
          const restored=orders.find(o=>o.id===id && o.token===token);
          if(!restored)throw new Error("原订单已更新或不可用，请重新选择。");
          latest.current.update(latest.current.search,restored);
        } else {
          setPage(prev=>({orders:offset ? [...prev.orders,...orders.filter(o=>!prev.orders.some(item=>item.id===o.id))] : orders,
            hasMore:result.hasMore}));
        }
      } catch(e) {
        if(!controller.signal.aborted)setError(e instanceof Error?e.message:"读取订单失败");
      } finally {if(!controller.signal.aborted)setPending(false);}
    },key && !id && !offset ? 180 : 0);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[key,offset,customerId,customerName,attempt,selected,id,token]);
  function reset(next:string) {
    setOffset(0);setPending(true);setError("");setPage(empty);
    update({query:next,choice:null},null);
    requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  }
  if(!selected || !choice) {
    const rows=page.orders.map(order=>({
      key:order.id,label:order.id+" "+order.customer,
      content:<><span className="start-row-copy"><ResultName text={order.customer} query={query}/>
        <small>{order.id} · {order.lines.length} 项</small></span>
        <time>{order.confirmedOn?.slice(0,10)}</time><ChevronRight size={16} aria-hidden/></>
    }));
    return <StartSearch id="quote-order" input={input} label="历史订单" disabled={disabled}
      value={query} placeholder="搜索客户、订单号、产品名称或图号" change={next=>{
        if(next.trim()===query.trim() && !id) update({query:next,choice:null},null);
        else reset(next);
      }} resetKey={key} rows={rows}
      choose={value=>{
        const order=page.orders.find(o=>o.id===value);
        if(order)update({query,choice:{orderId:order.id,token:order.token,lineKeys:order.lines.map(line=>line.key)}},order);
      }}
      more={page.hasMore && !error ? ()=>{
        if(!pending){setPending(true);setOffset(page.orders.length);}
      } : undefined}
      loadingMore={pending} status={error ? <div role="alert">{error} <button type="button" className="customer-text-button"
        onClick={()=>id?reset(query):retry(x=>x+1)}>{id?"更换订单":"重新读取"}</button></div> :
        pending ? <IntakeProgress label="读取订单"/> : !rows.length ?
        <span role="status">{query.trim()?"没有匹配的订单，试试其他关键词":"暂无可复用的历史订单"}</span> : null}/>;
  }
  const {lines}=selected;
  const keys=new Set(choice.lineKeys);
  const check=(lineKeys:string[])=>update({query,choice:{...choice,lineKeys}},selected);
  return <section className="start-products" aria-label="选择订单产品">
    <Hint.Provider delayDuration={1000} skipDelayDuration={0}>
      <div className="start-order-head">
        <Button type="button" variant="ghost" size="sm" ref={back} disabled={disabled} onClick={()=>reset(query)}>
          <ArrowLeft size={15} aria-hidden/>更换订单
        </Button>
        <div className="start-row-copy"><ResultName text={selected.customer}/><small>{selected.id}</small></div>
      </div>
      <div className="start-product-heading">
        <Checkbox label="整单" disabled={disabled} checked={keys.size===lines.length?true:keys.size?"indeterminate":false}
          onCheckedChange={all=>check(all?lines.map(line=>line.key):[])}/>
        <span aria-live="polite">已选 {keys.size} / {lines.length} 项</span><span>原成交单价</span>
      </div>
      <div className="start-results" role="group" aria-label="产品明细">
        {lines.map((line,index)=>{
          const boxId="quote-order-line-"+index;
          const parent=lines.find(it=>it.key===line.requiresKey);
          const details=[line.specification,String(line.quantity)+(line.unit||"件"),parent?"随 "+parent.name:"",
            !line.hasSelection?"待选型":""].filter(Boolean).join(" · ");
          return <div className="start-product" key={line.key} data-checked={keys.has(line.key)||undefined}>
            <Checkbox id={boxId} aria-label={line.name} checked={keys.has(line.key)} disabled={disabled}
              onCheckedChange={yes=>check(productKeys(selected,choice.lineKeys,line.key,!!yes))}/>
            <label htmlFor={boxId}><span className="start-row-copy"><ResultName text={line.name}/>
              <small>{details}{line.drawingNames.length>0 && <span className="start-files" title={line.drawingNames.join("\n")}>
                <Paperclip size={12} aria-hidden/>{line.drawingNames.length} 份图纸</span>}</small>
            </span><span className="start-amount">{line.unitPriceCents==null?"—":amount.format(line.unitPriceCents/100)}</span></label>
          </div>;
        })}
      </div>
    </Hint.Provider>
  </section>;
}
