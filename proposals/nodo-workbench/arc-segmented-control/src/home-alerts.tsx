import { ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import "./home-alerts.css";

type BusinessAlert = { id: string; subject: string; href: string } & (
  { kind: "delivery"; due: string; overdueDays: number } |
  { kind: "quote-reply"; customer?: string; note: string } |
  { kind: "workflow"; note: string }
);

type CustomerAlert = { id: string; name: string; due: string; amount: number; order: string; overdueDays: number };
type AlertKind = BusinessAlert["kind"];
type AlertTab = "business" | "customer";
type AlertDetail = { tab: "business"; kind?: AlertKind } | { tab: "customer"; id?: string };

export interface HomeAlertData {
  business: BusinessAlert[];
  customers: CustomerAlert[];
}

const alertGroups: { kind: AlertKind; label: string; unit: string }[] = [
  { kind: "delivery", label: "交付逾期", unit: "单" },
  { kind: "quote-reply", label: "报价超时未回复", unit: "份" },
  { kind: "workflow", label: "流转异常", unit: "项" }
];
const dateLabel = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", timeZone: "UTC" });
const overdueLabel = (days: number) => `逾期 ${days} 天`;
const businessNote = (alert: BusinessAlert) => alert.kind === "delivery"
  ? `计划交期 ${dateLabel.format(new Date(alert.due))} · 仍在内部流转`
  : alert.note;

function AlertRow({ kind, title, subject, code, note, status, href, onOpen }: {
  kind: AlertKind | "customer"; title: string; subject: string; code?: string; note?: string; status?: string;
  href?: string; onOpen?: () => void;
}) {
  const content = <>
    <span className="home-alert-dot" aria-hidden="true" />
    <span className="home-alert-copy">
      <strong>{title}</strong>
      <span>{subject}{code && <> · <span className="home-alert-code">{code}</span></>}</span>
      {note && <span>{note}</span>}
    </span>
    <span className="home-alert-side">
      {status && <span className="home-alert-status tabular">{status}</span>}
      <ChevronRight size={13} aria-hidden="true" />
    </span>
  </>;
  return <li data-kind={kind}>
    {href ? <a className="home-alert-row" href={href}>{content}</a>
      : <button className="home-alert-row" type="button" aria-haspopup="dialog" onClick={onOpen}>{content}</button>}
  </li>;
}

export function HomeAlerts({ data, visible, formatAmount }: { data: HomeAlertData; visible: boolean; formatAmount: (amount: number) => string }) {
  const [tab, setTab] = useState<AlertTab>("business");
  const [detail, setDetail] = useState<AlertDetail | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const groups = alertGroups.map(group => ({ ...group, alerts: data.business.filter(alert => alert.kind === group.kind) }))
    .filter(group => group.alerts.length > 0);
  const dialogGroups = detail?.tab === "business" && detail.kind ? groups.filter(group => group.kind === detail.kind) : groups;
  const dialogCustomers = detail?.tab === "customer" && detail.id ? data.customers.filter(alert => alert.id === detail.id) : data.customers;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!visible && dialog.open) dialog.close();
    else if (visible && detail && !dialog.open) dialog.showModal();
  }, [detail, visible]);

  function closeBeforeNavigation(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) dialogRef.current?.close();
  }

  return <section className="home-quote-card home-alert-card" aria-label="工作台预警">
    <Tabs value={tab} onValueChange={value => setTab(value as AlertTab)} className="arc-workbench-theme home-alert-tabs">
      <header className="home-quote-heading home-alert-heading">
        <TabsList className="home-alert-tab-list" aria-label="预警类型">
          <TabsTrigger className="home-alert-tab" value="business">业务预警</TabsTrigger>
          <TabsTrigger className="home-alert-tab" value="customer">客户预警</TabsTrigger>
        </TabsList>
        <span className="home-alert-count tabular" aria-live="polite">{tab === "business" ? data.business.length : data.customers.length} 项</span>
      </header>
      <TabsContent className="home-alert-panel" value="business">
        {groups.length > 0 ? <>
          <ul className="home-alert-list" role="list">
            {groups.map(({ kind, label, unit, alerts }) => {
              const first = alerts[0];
              const single = alerts.length === 1;
              const subject = !single && kind === "quote-reply"
                ? alerts.slice(0, 2).map(alert => alert.kind === "quote-reply" ? alert.customer || alert.subject : alert.subject).join("、")
                : first.subject;
              const status = single ? (first.kind === "delivery" ? overdueLabel(first.overdueDays) : undefined) : `${alerts.length} ${unit}`;
              return <AlertRow key={kind} kind={kind} title={label} subject={subject} code={single ? first.id : undefined} note={businessNote(first)}
                status={status} href={single ? first.href : undefined} onOpen={() => setDetail({ tab: "business", kind })} />;
            })}
          </ul>
          <div className="home-alert-footer"><button type="button" aria-haspopup="dialog" onClick={() => setDetail({ tab: "business" })}>
            查看全部业务预警 <ChevronRight size={13} aria-hidden="true" />
          </button></div>
        </> : <p className="home-alert-empty">暂无业务预警</p>}
      </TabsContent>
      <TabsContent className="home-alert-panel" value="customer">
        {data.customers.length > 0 ? <>
          <ul className="home-alert-list" role="list">
            {data.customers.map(alert => <AlertRow key={alert.id} kind="customer" title={alert.name}
              subject="回款逾期 · 应收款超过约定账期" status={overdueLabel(alert.overdueDays)}
              onOpen={() => setDetail({ tab: "customer", id: alert.id })} />)}
          </ul>
          <div className="home-alert-footer"><button type="button" aria-haspopup="dialog" onClick={() => setDetail({ tab: "customer" })}>
            查看全部客户预警 <ChevronRight size={13} aria-hidden="true" />
          </button></div>
        </> : <p className="home-alert-empty">暂无客户预警</p>}
      </TabsContent>
    </Tabs>
    {detail && <dialog ref={dialogRef} className="home-alert-dialog" aria-labelledby="home-alert-dialog-title" onClose={() => setDetail(null)}>
      <header className="form-heading">
        <h2 id="home-alert-dialog-title">{detail.tab === "customer"
          ? detail.id && dialogCustomers[0] ? `${dialogCustomers[0].name} · 客户预警` : "客户预警"
          : alertGroups.find(group => group.kind === detail.kind)?.label ?? "业务预警"}</h2>
        <button type="button" className="button ghost icon-button" aria-label="关闭预警明细" onClick={() => dialogRef.current?.close()}>
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <div className="home-alert-dialog-body">
        {detail.tab === "business" ? dialogGroups.length > 0 ? dialogGroups.map(group => <section key={group.kind}>
          {!detail.kind && <h3>{group.label}</h3>}
          <ul className="home-alert-detail-list" role="list">
            {group.alerts.map(alert => <li key={alert.id}>
              <a href={alert.href} onClick={closeBeforeNavigation}>
                <span className="home-alert-copy"><strong>{alert.subject}</strong><span>{alert.id} · {businessNote(alert)}</span></span>
                <ChevronRight size={14} aria-hidden="true" />
              </a>
            </li>)}
          </ul>
        </section>) : <p className="home-alert-empty">暂无业务预警</p> : dialogCustomers.length > 0 ? dialogCustomers.map(alert => <section key={alert.id}>
          {!detail.id && <h3>{alert.name}</h3>}
          <dl className="home-alert-facts">
            <div><dt>应收单号</dt><dd>{alert.id}</dd></div>
            <div><dt>逾期应收</dt><dd className="tabular">{formatAmount(alert.amount)}</dd></div>
            <div><dt>约定回款日</dt><dd><time dateTime={alert.due}>{alert.due}</time></dd></div>
            <div><dt>逾期天数</dt><dd className="tabular">{alert.overdueDays} 天</dd></div>
            <div><dt>关联订单</dt><dd>{alert.order}</dd></div>
          </dl>
        </section>) : <p className="home-alert-empty">暂无客户预警</p>}
      </div>
    </dialog>}
  </section>;
}
