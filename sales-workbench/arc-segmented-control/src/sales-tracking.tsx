import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { deadline, type Column, type Order } from "./order-ledger/data";
import { normalizeProgressTime, progressColumns } from "./order-ledger/progress";
import { parseTodoInstant } from "./sales-home-presentation";
import "./sales-tracking.css";

type Handoff = { id: string; label: string; owner?: string; assignee?: string; technicalProgress: string;
  technicalQuestions?: boolean; lineName?: string; next?: string; href?: string; waitingSince?: string };
type Link = { label: string; href: string };
type Assignment = { projects?: {line?: number; stage?: string; checked?:boolean; drawings?:boolean;
  holes?:boolean; assembly?:boolean; state?:string}[] };
type SalesOrder = Order & {
  cancelled?: boolean;
  work?: {
    phase?: string; active?: boolean; change?: unknown; externalChanges?: unknown[];
    operators?: Record<string,string>; operatorNames?: Record<string,string>;
    risks?: {kind?: string}[]; technicalApproval?: {state?: string; at?: string; reviewer?: string};
    production?: {state?: string; stepNames?: string[]; steps?: { at?: string; label: string; name?: string }[];
      started?: string; stockedOn?: string; stockedAt?: string; inspector?: string; qualityReceiver?: string;
      missingMaterials?: unknown[]; reworkNote?: string; receiver?: string; qualityStarted?: string};
  };
  delivery?: { hasShipped?: boolean; scale?: number; filters?: string[] };
  finance?: { paid?: number; total?: number; billed?: number; paymentStatus?: string };
};
export const stages = [
  ["all","全部订单"], ["sales","评审 / 转单"], ["technical","技术"], ["production","生产"], ["quality","质检"],
  ["delivery","待发货"], ["partial","部分发货"], ["shipped","已发货"], ["closed","已完成"], ["cancelled","已取消"]
] as const;
type Stage = typeof stages[number][0];
export type TrackOptions = { stage: Stage; warning: boolean; problem: boolean; mine: boolean; detail: boolean };
export const defaults: TrackOptions = {stage:"all", warning:false, problem:false, mine:false, detail:false};
const combine = (names: (string|undefined)[]) => Array.from(new Set(names.filter(Boolean))).join("、");
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone:"Asia/Shanghai", year:"numeric", month:"2-digit",
  day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
function moment(date?: string) {
  if (!date) return "未记录";
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const ms = parseTodoInstant(normalizeProgressTime(date));
  return Number.isFinite(ms) ? clock.format(ms) : "未记录";
}
const taskStates: Record<string,string> = { awaitingSupervisor:"待主管接收", awaitingAssignment:"待分派", waiting:"待技术员接收",
  active:"出图中", returned:"待补资料", done:"已提交" };

export function project(order: SalesOrder, jobs: Handoff[], actor: string, seller: string, me: string, today: string,
  links: Link[], mine: boolean) {
  const { work, delivery, finance } = order;
  const production = work?.production;
  const tech = jobs.filter(job => job.technicalProgress !== "complete");
  const tasks = work?.tasks?.filter(task => task.type === "handoff") ?? [];
  const partial = delivery?.filters?.includes("partial") || delivery?.items?.some(x=>x.sent > 0) &&
    delivery.items.some(x=>x.sent < x.ordered);
  const stage: Stage = order.cancelled ? "cancelled" : delivery?.complete || delivery?.status === "全部发货" ? "shipped" :
    order.stage === "closed" ? "closed" : partial ? "partial" :
    order.stage === "technical" || order.stage === "production" || order.stage === "delivery" || order.stage === "quality" ? order.stage : "sales";
  const ended = ["cancelled","closed","shipped"].includes(stage);
  const changed = work?.change || work?.externalChanges?.length;
  const steps = production?.steps ?? [];
  const sequence = production?.stepNames;
  const current = production?.state === "working" ? sequence?.[steps.length] : undefined;
  const node = ended ? stages.find(([key])=>key===stage)![1] : changed ? (order.currentNode || "变更处理中") :
    stage === "partial" ? "部分发货" : stage === "technical" && jobs.length ? combine((tech.length ? tech : jobs).map(j=>j.label)) :
    stage === "production" && current ? (current === "喷涂" && production?.coatingDispatchedAt ? "喷涂已送出" : current + "中") :
    order.currentNode || order.businessStatus?.label || "未记录";
  const role = stage === "quality" ? "inspector" : stage === "production" ? "factory" :
    stage === "delivery" || stage === "partial" ? "dispatcher" : "";
  const handler = ended ? "—" : combine(tech.map(j=>j.owner)) || actor || work?.operatorNames?.[role] || "待分配";
  const alerts = [...new Set([...(work?.risks ?? []).map(r=>r.kind),
    tech.some(j=>j.technicalProgress === "supplement") && "待补资料",
    tech.some(j=>j.technicalQuestions) && "技术疑问", tech.some(j=>j.label === "建模失败") && "建模失败",
    !!production?.missingMaterials?.length && "缺料", production?.state === "working" && production.reworkNote && "返工",
    changed && "变更中"].filter((v):v is string => !!v && typeof v === "string"))];
  const due = ended ? { text:"", tone:"" } : deadline(order, today);
  const entries: { title:string; date:string; name?:string }[] = [];
  function add(title:string, date?:string, name?:string) {
    if (date && moment(date) !== "未记录") entries.push({ title, date, name });
  }
  add("下单",order.confirmedOn,seller);
  const drawing = progressColumns.find(col=>col.key==="drawingCompleted")?.value?.(order,()=>"");
  if (typeof drawing === "string") add("出图完成",drawing);
  if (work?.technicalApproval?.state === "approved") add("审图通过",work.technicalApproval.at,work.technicalApproval.reviewer);
  add("齐套复核", production?.materialVerifiedAt);
  add("生产接收",production?.started,production?.receiver);
  add("喷涂送出",production?.coatingDispatchedAt);
  steps.forEach(step=>add(step.label + "完成",step.at,("name" in step && typeof step.name === "string") ? step.name : undefined));
  add("质检接收",production?.qualityStarted,production?.qualityReceiver);
  add("质检通过",production?.qualified || production?.qualifiedOn,production?.inspector);
  add("入库",production?.stockedAt || production?.stockedOn);
  delivery?.shipments?.forEach((shipment,i)=>add("发货 · 第 " + (i+1) + " 批",shipment.sent));
  entries.sort((x,y)=>parseTodoInstant(normalizeProgressTime(y.date))-parseTodoInstant(normalizeProgressTime(x.date)));
  const latest = entries[0];
  const lines = (order.lines ?? []).map((line,i)=>{
    const records = tasks.filter(task=>task.lines?.includes(i));
    const info = combine(records.map(t=>{
      const part = (t as Assignment).projects?.find(item=>item.line===i);
      const actual = t.state === "active" && part ?
        part.state==="failed" ? "建模失败" : part.checked ? "已自检" : part.drawings ? "待自检" :
        part.holes ? "待出图" : part.assembly ? "待核对孔位" : part.stage : undefined;
      return [t.personName,actual || taskStates[t.state || ""]].filter(Boolean).join(" · ");
    }));
    const counts = delivery?.items?.[i];
    return { name:line.name || line.code || "未命名", spec:line.specification, info,
      quantity:[line.quantity,line.unit].filter(x=>x!=null).join(""),
      shipment: counts && delivery?.scale ? "已发 " + counts.sent / delivery.scale + " / " + counts.ordered / delivery.scale : "" };
  });
  const invoice = finance?.total && typeof finance.billed === "number" ?
    finance.billed >= finance.total ? "已开票" : finance.billed > 0 ? "部分开票" : "未开票" : finance?.invoiceStatus;
  const financeText = [invoice,finance?.paymentStatus].filter(Boolean).join(" · ");
  return { id:order.id, customer:order.customer, seller, node, handler, stage, due, date:order.due, jobs, entries,
    lines, links, alerts, financeText, latest:latest ? latest.title + " · " + moment(latest.date) : "",
    products: lines.length ? lines[0].name + (lines.length > 1 ? " 等 " + lines.length + " 项" : "") : order.name,
    detail: stage === "technical" && tasks.length ? "技术任务 " + tasks.filter(t=>t.state==="done").length + "/" + tasks.length :
      stage === "production" && sequence?.length ? "工序 " + steps.length + "/" + sequence.length : delivery?.status,
    plan: production?.start && production.end ? production.start + " 至 " + production.end : "",
    warning:["late","soon"].includes(due.tone), problem:alerts.length > 0,
    mine:!ended && (mine || tech.some(job=>job.assignee === me && ["supplement","engineering-change"].includes(job.technicalProgress))) };
}
export type Tracker = ReturnType<typeof project>;
export function matches(row:Tracker, state: TrackOptions, exceptStage = false) {
  return (exceptStage || state.stage === "all" || state.stage === row.stage) &&
    (!state.warning || row.warning) && (!state.problem || row.problem) && (!state.mine || row.mine);
}
export function columns(rows:Map<string,Tracker>): Column[] {
  const col = (key:string,label:string,width:number,read:(row:Tracker)=>string|undefined):Column =>
    ({ key,label,width,value:order=>{const row=rows.get(order.id); return row ? read(row) : undefined;} });
  return [{key:"due",label:"交货日期",width:120},
    col("trackNode","当前环节",172,row=>row.node),col("trackHandler","当前处理人",130,row=>row.handler),
    col("trackInfo","进度 / 异常",170,row=>row.alerts.join("、") || row.detail),
    col("trackProducts","产品",196,row=>row.products),
    col("trackLast","最近记录",250,row=>row.latest),col("trackBill","开票与回款",176,row=>row.financeText),
    col("owner","商务负责人",130,row=>row.seller)];
}
export interface Tracking {
  options:TrackOptions; counts:Record<string,number>; visible:Tracker[]; open:string;
}
export type Change = (options:Partial<TrackOptions>, open?:string) => void;
export function TrackingControls({ data, change }: {data:Tracking; change: Change}) {
  const { options, counts, visible, open } = data;
  const index = visible.findIndex(item=>item.id===open);
  const row = visible[index];
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(()=>{ if(viewport.current) viewport.current.scrollTop=0; },[open]);
  useEffect(()=>{ if (open && !row) change({}, ""); },[open,row,change]);
  return <>
    <div className="flow-tools">
      <div role="group" aria-label="订单阶段">{stages.map(([key,label])=>
        (key==="all" || key===options.stage || !["cancelled","closed"].includes(key) || counts[key]>0) &&
        <button type="button" key={key} aria-pressed={options.stage===key} onClick={()=>change({stage:key})}>{label}
          <small>{counts[key] ?? 0}</small></button>)}</div>
      <div>{([["mine","待我处理"],["warning","交期预警"],["problem","异常订单"]] as const).map(([key,label])=>
        <button key={key} type="button" aria-pressed={options[key]} onClick={()=>change({[key]:!options[key]})}>{label}</button>)}
        {(options.mine || options.warning || options.problem || options.stage!=="all") &&
          <button type="button" onClick={()=>change({...defaults,detail:options.detail})}>清除条件</button>}
        <button type="button" aria-pressed={options.detail} onClick={()=>change({detail:!options.detail})}>{options.detail?"进度概览":"工序明细"}</button>
      </div>
    </div>
    <Dialog.Root open={!!row} onOpenChange={on=>{if(!on)change({},"");}}>
      {row && <Dialog.Portal><Dialog.Overlay className="flow-mask"/>
        <Dialog.Content className="flow-drawer desk-drawer arc-workbench-theme" aria-describedby={undefined}
          onCloseAutoFocus={event=>{event.preventDefault();document.querySelector<HTMLElement>('[data-track="'+CSS.escape(row.id)+'"]')?.focus({preventScroll:true});}}>
          <header><Dialog.Title>{row.id}</Dialog.Title>
            <button disabled={!index} aria-label="上一单" onClick={()=>change({},visible[index-1].id)}><ChevronLeft size={16}/></button>
            <span>{index+1} / {visible.length}</span>
            <button disabled={index===visible.length-1} aria-label="下一单" onClick={()=>change({},visible[index+1].id)}><ChevronRight size={16}/></button>
            <Dialog.Close aria-label="关闭进度"><X size={16}/></Dialog.Close></header>
          <div ref={viewport} className="flow-scroll">
            <p>{row.customer}　·　商务 {row.seller || "未记录"}</p>
            <section className="flow-current"><h3>{row.node}</h3>
              <p>当前处理人　{row.handler}</p>
              <p>交期　{row.date || "待确认"}　<strong data-tone={row.due.tone}>{row.due.text}</strong></p>
              {row.plan && <p>计划生产　{row.plan}</p>}
              {row.alerts.length>0 && <strong data-tone="late">{row.alerts.join(" · ")}</strong>}
            </section>
            <nav className="desk-links" aria-label="关联单据">{row.links.map(link=><a key={link.href} href={link.href}>{link.label}</a>)}</nav>
            {row.financeText && <p>{row.financeText}</p>}
            {!!row.jobs.length && <section><h3>技术交接</h3>{row.jobs.map(job=>
              <div key={job.id}><b>{job.label}　{job.owner}</b>
                <p>{[job.next!==job.label ? job.next : job.lineName, job.waitingSince && moment(job.waitingSince)].filter(Boolean).join(" · ")}</p>
                {job.href && <a href={job.href}>{job.technicalProgress==="supplement"?"补充资料":job.technicalQuestions?"查看疑问":"查看交接"}</a>}
              </div>)}</section>}
            <section><h3>产品明细　{row.lines.length}</h3>{row.lines.map((line,i)=>
              <div key={i}><b>{line.name}　{line.quantity}</b><p>{[line.spec,line.info,line.shipment].filter(Boolean).join(" · ")}</p></div>)}</section>
            <section><h3>实际记录</h3>{row.entries.length ? row.entries.map((entry,i)=>
              <div className="flow-event" key={i}><b>{entry.title}</b><span>{entry.name}</span><time>{moment(entry.date)}</time></div>) : <p>暂未记录</p>}</section>
          </div>
        </Dialog.Content></Dialog.Portal>}
    </Dialog.Root>
  </>;
}

export type Sync = {failed:boolean; loading:boolean; last:number; stale:boolean};
export function SalesSync({sync,retry}:{sync:Sync;retry:()=>void}) {
  const at = sync.last ? clock.format(sync.last) : "";
  return <div className="flow-sync" data-failed={sync.failed || undefined}>
    {sync.failed && <span role="status">{sync.stale ? "更新失败 · 上次同步 " + at : "订单未连接"}</span>}
    <button type="button" disabled={sync.loading} aria-label="同步订单进度及开票回款" title={at?"上次同步 "+at:"同步订单"}
      onClick={retry}><RefreshCw size={14}/>{sync.failed?"重试":""}</button>
  </div>;
}
