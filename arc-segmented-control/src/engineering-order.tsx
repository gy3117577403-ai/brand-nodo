import "./ae-unit-summary.css";
import {ChevronRight} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Box, Check, ClipboardCheck, FileText, GitPullRequest, MessageSquare, Scan, X } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import { Textarea } from "./arc/textarea/textarea";
import { engineeringSelectPopup } from "./engineering-project-picker";
import { OriginalTools, type DrawingCapture } from "./engineering-original-tools";
import { MessageCapture } from "./message-capture";
import { encode } from "./message-service";
import { explain } from "./selection-api";
import { actOnOrderModel, orderDrawingUrl, type EngineeringOrder, type OrderModelAction, type OrderModelProduct } from "./engineering-api";
import "./engineering-order.css";

export function orderTaskUrl(order: EngineeringOrder) {
  const url = new URL(location.pathname, location.origin);
  url.search = new URLSearchParams({view:"dashboard", workItem:order.number, workTask:order.task, workLine:String(order.line)}).toString();
  return url.href;
}

export function OrderElapsed({since, label}: {since?: string; label: string}) {
  const [opened] = useState(() => Date.now());
  const [now, setNow] = useState(opened);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, []);
  const start = since ? Date.parse(since) || opened : opened;
  return <span>{label} · {Math.max(0,(now-start)/1000).toFixed(1)} 秒</span>;
}

export function OrderOriginal({order, open, close, split, onSplit, onCapture, disabledReason}: {
  order: EngineeringOrder; open: boolean; close: () => void; split: boolean; onSplit: () => void;
  onCapture: (selection: DrawingCapture) => void; disabledReason?: string;
}) {
  const [opened, remember] = useState("");
  const id = order.fileId;
  const identity = [order.projectId, id, order.drawingVersion].join("/");
  useEffect(() => { if (open && id) remember(identity); }, [open, id, identity]);
  if (!id || (!open && opened !== identity)) return null;
  return <div hidden={!open} className="eng-order-original" data-split={split || undefined}>
    <OriginalTools key={identity} fileId={id} name={order.fileName || order.name + ".pdf"} url={orderDrawingUrl(id)}
      revision={order.drawingVersion || ""} active={open} split={split} onSplit={onSplit} onClose={close}
      onCapture={disabledReason ? undefined : onCapture} disabledReason={disabledReason} />
  </div>;
}

const labels: Record<string,string> = {
  AE_SINGLE:"AE-101", AE_DOUBLE:"AE-202", SINGLE:"单门", DOUBLE:"双开门", PANEL:"后背板",
  LEFT_SINGLE:"左单门", RIGHT_SINGLE:"右单门", left:"左侧", right:"右侧", stock:"标准锁",
  "MS813-pair":"MS813 双锁", none:"不装锁", stainless:"不锈钢板", galvanized:"镀锌板", cold_rolled:"冷轧板"
};
const describe = (value: string | number) => Object.hasOwn(labels, value) ? labels[value] : value;
const changeState = {pending:"待销售确认", approved:"变更已批准", returned:"变更已退回", applied:"变更已生效"};
const partsLabel: Record<string,string> = {standard:"标配", optional:"选配", linked:"联动"};

function OrderFacts({order}: {order: EngineeringOrder}) {
  const c = order.config;
  const standards = order.parts?.filter(item=>item.included) ?? [];
  const rest = order.parts?.filter(item=>!item.included) ?? [];
  const renderPart = (item:EngineeringOrder["parts"][number],i:number) => <div key={i}>
    <small>{item.location || partsLabel[item.kind] || ""}</small>
    <span>{item.name}{item.parent && <small> · {item.parent}</small>}</span>
    <span>{item.quantity} {item.unit}</span>
  </div>;
  const facts: Array<[string, string | number | undefined]> = [
    ["客户",order.customer], ["销售",order.salesperson], ["型号",c.model || c.series], ["数量",order.quantity],
    ["宽 × 高 × 深",c.width && c.height && c.depth ? [c.width,c.height,c.depth].join(" × ")+" mm" : ""],
    ["图纸版本",order.drawingVersion], ["柜体材质",c.cabinetMaterial || c.material],
    ["箱体料厚",c.thickness ? String(c.thickness).replace(/\s*mm$/i,"")+" mm" : ""],
    ["安装板材质",c.mountMaterial], ["前门",c.frontDoor], ["后门",c.rearDoor],
    ["铰链方向",c.doorHinge], ["表面处理",c.finish], ["色号",c.color], ["外门锁",c.doorLock],
    ["门限位器",c.stayPosition], ["结构",c.structure], ["底座高度",c.baseHeight ? c.baseHeight+" mm" : ""], ["图号",c.drawingNo],
  ];
  return <>
    <dl className="eng-order-facts">
      {facts.map(([key,value]) => value != null && value !== "" && <div key={key}><dt>{key}</dt><dd>{describe(value)}</dd></div>)}
    </dl>
    {c.requirements && <p className="eng-order-notes">{c.requirements}</p>}
    {!!standards.length && <details className="ae-unit-summary" key={order.projectId}>
      <summary><ChevronRight size={14} aria-hidden/>标配 <b>{standards.length} 项</b><span>每台</span></summary>
      <div className="ae-unit-body"><div className="eng-order-parts">{standards.map(renderPart)}</div></div>
    </details>}
    {!!rest.length && <section className="eng-order-parts" aria-label="销售确认附件">
      <h4>{standards.length ? "选配及随件" : "销售确认附件"}<span>每台</span></h4>
      {rest.map(renderPart)}
    </section>}
  </>;
}

function steps(p: OrderModelProduct) {
  return [[p.assembly,"装配核对"],[!!p.holes,p.holes==="none"?"无需额外开孔":"孔位确认"],[p.drawings,"工程出图"],[p.checked,"自检"]] as const;
}

type OrderToolsProps = {
  order: EngineeringOrder;
  openOriginal: boolean;
  onOriginal: () => void;
  onSwitch: (id:string) => void;
  onReturn: () => void;
  onApplied: (order:EngineeringOrder) => void;
  summary?: string;
  onView: (view:"audit"|"holes"|"drawings") => void;
  issues: number;
  hasHoles: boolean;
  flush: () => Promise<number | null>;
  disabled: boolean;
  history: boolean;
  drafting: boolean;
  canChange: boolean;
  requestChange: number;
  modelBusy: boolean;
};

export function OrderTools({ order, openOriginal, onOriginal, onSwitch, onReturn, onApplied, summary,
  onView, flush, disabled, history, drafting, requestChange, canChange, modelBusy, issues, hasHoles }: OrderToolsProps) {
  const [dialog, setDialog] = useState<"change" | "check">();
  const [reason, setReason] = useState("");
  const [impacts, setImpacts] = useState<string[]>([]);
  const [capture, setCapture] = useState(false);
  const [attachment, setAttachment] = useState<File>();
  const [thumbnail, setThumbnail] = useState("");
  useEffect(()=>{
    if (!attachment) {setThumbnail(""); return;}
    const url = URL.createObjectURL(attachment);
    setThumbnail(url);
    return ()=>URL.revokeObjectURL(url);
  },[attachment]);
  useEffect(()=>{
    setReason(""); setImpacts([]); setAttachment(undefined); setCapture(false);
  },[order.projectId]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const guard = useRef(false);
  const product = order.products.find(item=>item.projectId===order.projectId);
  const waiting = product?.state === "queued" || product?.state === "waiting";
  const promoted = useRef("");
  useEffect(() => {
    if (requestChange) {
      setError("");
      setDialog("change");
    }
  }, [requestChange]);
  useEffect(() => {
    if (!waiting || !product || !order.canEdit || promoted.current === product.projectId) return;
    promoted.current = product.projectId;
    // Opening a tab can reprioritize an existing queue entry, never enqueue a new model.
    void actOnOrderModel(product.projectId, product.revision || 0, {action:"priority"}).catch(()=>{});
  }, [order.canEdit, product?.projectId, waiting]);
  if (!product) return null;
  const change = product.change;
  const changeLabel = change?.withdrawn ? "变更已撤回"
    : change?.state==="pending" && change.stage==="supervisor" ? "待销售主管复核"
    : change ? changeState[change.state] : "";
  const locked = change?.state==="pending" || change?.state==="approved";
  const editable = order.canEdit && !history && !modelBusy;
  const verify = editable && order.editable && !drafting && !locked && product.state === "ready" && !product.checked;
  const available = !disabled && !sending;
  const next = history ? "查看订单" : product.state === "failed" ? "建模失败"
    : locked || change?.state==="returned" && drafting ? changeLabel : product.checked ? "已自检"
    : !verify ? "订单信息" : !product.assembly ? "核对装配" : !product.holes ? "确认孔位"
    : !product.drawings ? "查看进度" : "图纸自检";
  function show(which: "change" | "check") {
    setError("");
    setDialog(which);
  }
  async function submit(value: OrderModelAction) {
    if (guard.current || !product) return;
    guard.current = true;
    setSending(true);
    setError("");
    try {
      if (value.action === "change") {
        const version = await flush();
        if (version===null) throw new Error("草稿暂存失败，请先重试暂存。");
        value = {...value,version,impacts,attachment:attachment ? await encode(attachment) : undefined};
      }
      const latest = await actOnOrderModel(product.projectId, product.revision || 0, value);
      onApplied(latest);
      setReason(""); setAttachment(undefined); setImpacts([]);
      setDialog(undefined);
    } catch (cause) { setError(explain(cause)); }
    finally { guard.current = false; setSending(false); }
  }
  const confirm = (action: OrderModelAction, label: string, primary = true) =>
    <Button type="button" size="sm" variant={primary?"primary":"secondary"} disabled={!available}
      onClick={()=>void submit(action)}>{label}</Button>;
  const openView = (view:"audit"|"holes"|"drawings") => {
    setDialog(undefined);
    onView(view);
  };
  return <div className="eng-order-tools">
    <Button type="button" size="sm" variant="ghost" title="返回技术任务" disabled={!available} onClick={onReturn}>
      <ArrowLeft size={16} aria-hidden="true"/>{order.number}
    </Button>
    <Select label="切换订单产品" hideLabel className="eng-cabinet-control" popupClassName={engineeringSelectPopup}
      value={order.projectId} disabled={!available || order.products.length<2}
      options={order.products.map(item=>({value:item.projectId || "line-"+item.line, disabled:!item.projectId,
        label:(item.line+1)+" · "+item.name+(item.projectId===order.projectId?"":item.checked?" · 已自检":
          item.state==="ready"?"":" · "+item.stage)}))} onValueChange={onSwitch}/>
    {order.fileId && <Button type="button" size="sm" variant="secondary" className="eng-order-original-button" disabled={!available} onClick={onOriginal}
      aria-pressed={openOriginal} title={order.fileName}>
      {openOriginal?<><Box size={15} aria-hidden="true"/>返回工程</>:<><FileText size={15} aria-hidden="true"/>核对原图</>}
    </Button>}
    <Button type="button" size="sm" variant="secondary" className="eng-order-next" disabled={!available}
      title="订单信息与核对进度" data-failed={product.state==="failed"||undefined} onClick={()=>show("check")}>
      <ClipboardCheck size={15} aria-hidden="true"/>
      {waiting ? <OrderElapsed label={product.stage || "等待建模"} since={product.started}/> : next}
    </Button>
    {capture && <MessageCapture canAsk={false} insertLabel="附到申请" onCancel={()=>setCapture(false)}
      onFinish={file=>{setAttachment(file);setCapture(false);}}/>}
    <Dialog open={!!dialog&&!capture} onOpenChange={open=>{if(!open&&!sending)setDialog(undefined);}}>
      <DialogContent className="arc-workbench-theme eng-theme eng-order-dialog" closeLabel="关闭"
        title={dialog==="change"?"申请配置变更":"订单与工程核对"}
        description={[order.number, order.name, product.revision ? "V"+String(product.revision).padStart(2,"0") : ""].filter(Boolean).join(" · ")}>
        {dialog==="change" ? <div className="eng-change-form">
          {summary && <div className="eng-order-change" aria-label="装配变化">
            {summary.split("；").map((line,i)=><p key={i}>{line}</p>)}
          </div>}
          <Textarea label="变更原因" value={reason} disabled={sending} rows={3}
            maxLength={1000} placeholder="请填写变更依据或图纸要求" onChange={e=>setReason(e.target.value)}/>
          <div className="eng-change-tools">
            {attachment && thumbnail && <img src={thumbnail} alt="变更标注缩略图"/>}
            <Button type="button" size="sm" variant="secondary" disabled={sending} onClick={()=>setCapture(true)}>
              <Scan size={15} aria-hidden="true"/>{attachment ? "重新截图" : "截图标注"}
            </Button>
            {attachment && <Button type="button" size="sm" variant="ghost" disabled={sending}
              onClick={()=>setAttachment(undefined)} aria-label="移除截图"><X size={15}/></Button>}
          </div>
          <fieldset disabled={sending}>
            <legend>涉及以下变更时，需销售主管复核</legend>
            {([["price","成交金额"],["due","交期"],["agreement","客户约定"]] as const).map(([key,label])=>
              <label key={key}><input type="checkbox" checked={impacts.includes(key)}
                onChange={e=>setImpacts(e.target.checked?[...impacts,key]:impacts.filter(k=>k!==key))}/>{label}</label>)}
          </fieldset>
        </div> : <>
          <div className="eng-order-steps">
            {steps(product).map(([done,label])=><span key={label} data-done={done||undefined}>
              {done && <Check size={14} aria-label="已完成"/>}{label}
            </span>)}
          </div>
          {waiting && <p role="status"><OrderElapsed label={product.stage || "后台建模"} since={product.started}/></p>}
          {product.error && <p className="eng-config-error" role="alert">{product.error}</p>}
          {change && <div className="eng-order-change">
            <b>{changeLabel}</b>
            <p>{change.summary}</p>
            {change.reason && <p>{change.reason}</p>}
            {change.id && <Button type="button" size="sm" variant="ghost" onClick={()=>{
              setDialog(undefined);
              window.dispatchEvent(new CustomEvent("nodo:order-chat",{detail:{
                ref:order.number,task:order.task,line:order.line,change:change.id
              }}));
            }}><MessageSquare size={14} aria-hidden="true"/>订单群</Button>}
            {change.note && <p>{change.note}</p>}
          </div>}
          {history ? <p>正在查看历史修订，请返回当前修订后核对。</p> :
           drafting && !locked && <p>{canChange ? "配置变更需由销售确认后生效。" : "请先保存修订或放弃草稿，再核对本版工程。"}</p>}
          <OrderFacts order={order}/>
        </>}
        {error && <p className="eng-config-error" role="alert">{error}</p>}
        <div className="eng-config-dialog-actions">
          {sending ? <OrderElapsed label="正在提交"/> : dialog==="change" ?
            <Button type="button" variant="primary" size="sm" disabled={!reason.trim()||!canChange}
              onClick={()=>void submit({action:"change",reason:reason.trim(),version:0})}>提交给销售确认</Button> : <>
              {editable && product.state==="failed" && product.canRetry && confirm({action:"retry"},"重试建模")}
              {editable && order.editable && drafting && !locked && canChange && <Button type="button" size="sm" variant="primary"
                disabled={!available} onClick={()=>show("change")}><GitPullRequest size={15} aria-hidden="true"/>申请变更</Button>}
              {editable && (change?.state==="pending" || change?.state==="approved" && product.state==="failed") &&
                confirm({action:"withdraw",changeId:change.id},"撤销变更",false)}
              {editable && product.checked && confirm({action:"unlock"},"取消自检",false)}
              {verify && (!product.assembly ? <>
                <Button type="button" variant="secondary" size="sm" onClick={()=>openView("audit")}>
                  整柜检查{issues ? " · "+issues+" 项待核对" : ""}
                </Button>
                {confirm({action:"assembly"},"确认装配无误")}
              </> :
                !product.holes ? <>
                  <Button type="button" variant="ghost" size="sm" onClick={()=>openView("holes")}>查看板面</Button>
                  {!hasHoles && confirm({action:"holes",mode:"none"},"无需额外开孔",false)}
                  {confirm({action:"holes",mode:"done"},"已核对孔位")}
                </> : !product.drawings ?
                  <Button type="button" variant="primary" size="sm" onClick={()=>openView("drawings")}>进入工程出图</Button>
                : <>
                  <Button type="button" variant="secondary" size="sm" onClick={()=>openView("drawings")}>复看工程图</Button>
                  {confirm({action:"check"},"确认自检完成")}
                </>)}
              {(!verify && !locked && !product.checked && !product.canRetry || !editable) &&
                <Button type="button" size="sm" variant="secondary" onClick={()=>setDialog(undefined)}>关闭</Button>}
            </>}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
