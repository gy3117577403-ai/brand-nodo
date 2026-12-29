import { contractCode } from "../contract-code";
import { workspaceUrl } from "../trial-route";
import { Avatar } from "../portrait";
import { useLayoutEffect, useRef, useState } from "react";
import { workspaceMotion } from "../workspace-motion";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Copy, PackageOpen } from "lucide-react";
import { Dialog, DialogContent } from "../arc/dialog/dialog";
import { Drawer, DrawerContent, useDrawerItem } from "../arc/drawer/drawer";
import { activeOwner, deadline, deliveryInfo, type Order } from "./data";
import type { TableContext } from "./table";

export interface PreviewState {
  order: Order;
  index: number;
  count: number;
  today: string;
}
interface Props {
  context: TableContext;
  centered?: boolean;
  item: PreviewState | null;
  move: (index: number) => void;
  close: () => void;
  restore: () => void;
  open: (id: string) => void;
}

function CopyNumber({ id }: { id: string }) {
  const [label, setLabel] = useState("");
  return <button className="ol-copy" type="button" aria-label="复制订单编号" title="复制订单编号" onClick={async () => {
    try {
      await navigator.clipboard.writeText(id);
      setLabel("已复制");
    } catch { setLabel("请选中编号复制"); }
  }}>
    {label === "已复制" ? <Check size={15}/> : <Copy size={15}/>}<span role="status">{label}</span>
  </button>;
}

function QuickWork({ order }: { order: Order }) {
  const [commenting, setCommenting] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const work = order.work!;
  const service = (window as Window & { NodoOrders?: {
    save: (order: Order, action: string, values: Record<string, string>) => Promise<void>
  }}).NodoOrders;
  if (!service) return null;
  return <section className="ow-preview">
    {work.reason && <p>{work.reason}</p>}
    {work.files?.filter(file => file.current).map(file =>
      <a key={file.id} href={workspaceUrl("/api/workspace/order-work?file=" + encodeURIComponent(file.id))}>{file.name}</a>)}
    <div className="ow-row">
      {work.actions.includes("comment") && <button className="ow-link" disabled={busy} onClick={() => setCommenting(true)}>添加评论</button>}
    </div>
    {commenting && <form onSubmit={async e => {
      e.preventDefault();
      const value = String(new FormData(e.currentTarget).get("value") || "").trim();
      if (!value || busy) return;
      setBusy(true);
      try {
        await service.save(order, "comment", { note: value });
        setCommenting(false); setMessage("已发送评论");
      } catch (error) { setMessage((error as Error).message); }
      finally { setBusy(false); }
    }}>
      <input type="text" name="value" required maxLength={1500}
        aria-label="内部评论" placeholder="添加内部评论" autoFocus />
      <button className="ow-link" type="submit" disabled={busy}>保存</button>
      <button className="ow-link" type="button" disabled={busy} onClick={() => setCommenting(false)}>取消</button>
    </form>}
    {message && <small role="status">{message}</small>}
  </section>;
}

export function Preview({ context, centered, item, close, restore, open, move }: Props) {
  const saved = useDrawerItem(item);
  const scroll = useRef<HTMLDivElement>(null);
  const opening = useRef(false);
  const previous = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = item?.order.id;
    if (id && previous.current && previous.current !== id) workspaceMotion.change(scroll.current);
    previous.current = id;
  }, [item?.order.id]);
  if (!saved) return null;
  const { order, count, index, today } = saved;
  const { person, stages, money } = context;
  const actor = activeOwner(order, stages);
  const due = deadline(order, today);
  const delivery = deliveryInfo(order);
  const stage = stages[order.stage].label;
  const go = (position: number) => {
    if (position < 0 || position >= count) return;
    if (scroll.current) scroll.current.scrollTop = 0;
    move(position);
  };
  const Root = centered ? Dialog : Drawer;
  const Content = centered ? DialogContent : DrawerContent;
  return <Root open={!!item} onOpenChange={value => { if (!value) close(); }}>
    <Content className={centered ? "arc-workbench-theme ol-drawer ol-preview-dialog" : "arc-workbench-theme ol-drawer"} title={order.id}
      description={order.customer || "未记录客户"} closeLabel="关闭详情"
      onOpenAutoFocus={event => {
        opening.current = false;
        event.preventDefault();
        scroll.current?.focus({ preventScroll: true });
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        if (!opening.current) restore();
      }} onKeyDown={event => {
        if ((event.target as HTMLElement).matches("input,textarea,select") || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey) return;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          go(index + (event.key === "ArrowUp" ? -1 : 1));
        }
      }}>
      <div className="ol-drawer-content" tabIndex={0} ref={scroll} aria-label="订单快览">
        <header><h3>{order.name}</h3><CopyNumber key={order.id} id={order.id} />
          <span className="ol-stage" data-stage={order.stage}>{stage}</span>
        </header>
        <div className="ol-highlight">
          <div><span>订单金额</span><strong>{money(order.amount ?? null)}</strong></div>
          <div data-tone={due.tone}><span>交货日期</span>
            <b>{order.due || due.text || "未记录"}</b>{order.due && <small>{due.text}</small>}
          </div>
        </div>
        <dl>
          <div><dt>当前节点</dt><dd>{order.currentNode || (order.stage === "closed" ? "已结束" : "未记录")}</dd></div>
          <div><dt>当前负责人</dt><dd>{actor ? <span className="np-person"><Avatar size={24} id={actor} name={person(actor,actor===order.owner?order.ownerName:undefined)}/>{person(actor, actor === order.owner ? order.ownerName : undefined)}</span> : "未记录"}</dd></div>
          <div><dt>销售负责人</dt><dd><span className="np-person">{order.owner && <Avatar size={24} id={order.owner} name={person(order.owner,order.ownerName)}/>}{person(order.owner, order.ownerName) || "未记录"}</span></dd></div>
          <div><dt>订单类型</dt><dd>{order.type || "未记录"}</dd></div>
          <div><dt>来源报价</dt><dd>{[order.sourceQuote.code, order.sourceQuote.version].filter(Boolean).join(" · ")}</dd></div>
          <div><dt>合同编号</dt><dd>{contractCode(order.contractNumber) || "未关联"}</dd></div>
        </dl>
        {order.work && <QuickWork key={order.id} order={order} />}
        <section className="ol-progress">
          <h4>交付进度</h4>
          <div><span>{delivery.label}</span>{delivery.detail && <span>{delivery.detail}</span>}{delivery.signed && <span>{delivery.signed}</span>}</div>
          {delivery.percent != null && <progress aria-label="已发货比例" value={delivery.percent} max={100}/>}
        </section>
        <section>
          <h4>订货明细 <small>{order.lines?.length || 0} 项</small></h4>
          {!order.lines?.length && <p>暂无订货明细</p>}
          {order.lines?.map((line, i) => <div className="ol-product" key={i}>
            <PackageOpen size={17} aria-hidden="true"/>
            <div>{line.name || line.code || "未记录名称"}<small>{line.specification}</small></div>
            <div>{line.quantity ?? "—"} {line.unit}<small>{money(line.amount ?? null)}</small></div>
          </div>)}
        </section>
      </div>
      <footer>
        <button className="button" aria-label="上一张订单" title="上一张（↑）" disabled={!index} onClick={() => go(index - 1)}><ChevronLeft size={16}/></button>
        <span role="status" aria-label="预览位置">{index + 1} / {count}</span>
        <button className="button" aria-label="下一张订单" title="下一张（↓）" disabled={index + 1 >= count} onClick={() => go(index + 1)}><ChevronRight size={16}/></button>
        <small>↑ ↓ 切单</small>
        <button className="button primary" onClick={() => { opening.current = true; open(order.id); }}>
          打开订单详情 <ArrowUpRight size={15}/>
        </button>
      </footer>
    </Content>
  </Root>;
}
