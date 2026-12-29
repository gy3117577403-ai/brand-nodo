import { trialPrefix } from "./trial-route";
import { WorkbenchTable } from "./workbench-table";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { HomeQuoteFunnel } from "./home-quote-funnel";
import { HomeRecentQuotes } from "./home-recent-quotes";
import { HomeOrderFlow, type PlannedDeliveryRange } from "./home-order-flow";
import type { WorkbenchOrder, WorkbenchContract } from "./home-order-data";
import type { ProductionOrder } from "./home-pipeline-data";
import type { SentQuote } from "./home-quote-followup";
import { beijingQuoteDayKey, quoteDayMs } from "./recent-quote-data";
import { formatQuoteTime, type QuoteVersion, type QuoteVersionSummary } from "./quote-flow-api";
import type { Specs } from "./selection-api";
import { QuoteReport, type ReportQuote } from "./quote-report";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import "./supervisor-workbench.css";

type QueueItem = {
  id: string; code: string; ownerId: string; owner: string; customer: string; subject: string;
  version: string; round: number; submittedAt: string | null; returnedAt: string | null;
  reason: string; status: "approval" | "revision"; amountCents: number | null;
};
type Review = {
  code: string; customer: string; subject: string; version: string; round: number; reason: string; amountCents: number; freightCents?: number;
  lines: { key: string; name: string; fields: Specs; unitPriceCents: number;
    files: { id: string; name: string }[] }[];
};
type TeamQuote = Omit<ReportQuote, "amountCents">;
type Team = { reviews: QueueItem[]; versions: (QuoteVersionSummary & { ownerId: string })[]; quotes: TeamQuote[];
  teamOwners: string[]; orders: WorkbenchOrder[] | null };
type Options = {
  salesOrders: WorkbenchOrder[] | null; productionOrders: ProductionOrder[] | null; contracts: WorkbenchContract[] | null;
  people: Record<string, string>;
  report: boolean;
};
type Panel = { kind: "review" | "version" | "order" | "production"; id: string };
const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const amount = (value: number | null) => value === null ? "—" : currency.format(value);
const cents = (value: number | null) => value === null ? "—" : amount(value / 100);
const endpoint = trialPrefix + "/api/workspace";

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + path, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
      body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "工作台暂时无法读取，请重试。");
  return data;
}

type WorkspaceRole = "sales" | "supervisor" | "engineering" | "engineering-supervisor";

export async function switchWorkspaceRole(role: WorkspaceRole) {
  await request("/role", { role });
  location.assign("./project-workbench.html?view=dashboard");
}

export function decideQuoteReview(id: string, round: number, decision: "approve" | "return", reason?: string) {
  return request<{ status: "approved" | "revision" }>("/reviews/" + encodeURIComponent(id), { round, decision, reason });
}

function SupervisorWorkbench({ salesOrders, productionOrders, contracts, people, report }: Options) {
  const [team, setTeam] = useState<Team>();
  const [owner, setOwner] = useState("");
  const [dueRange, setDueRange] = useState<PlannedDeliveryRange>();
  const [period, setPeriod] = useState(0);
  const [queue, setQueue] = useState<QueueItem["status"]>("approval");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [review, setReview] = useState<Review>();
  const [version, setVersion] = useState<QuoteVersion>();
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const panelTrigger = useRef<HTMLElement | null>(null);
  const load = (signal?: AbortSignal) => request<Team>("/supervisor", undefined, signal).then(result => {
    setTeam(result);
    setError("");
  }).catch((failure: Error) => {
    if (!signal?.aborted) setError(failure.message);
  });
  useEffect(() => {
    const abort = new AbortController();
    const refresh = () => void load(abort.signal);
    refresh();
    window.addEventListener("focus", refresh);
    return () => { abort.abort(); window.removeEventListener("focus", refresh); };
  }, []);
  useEffect(() => {
    if (!panel || (panel.kind !== "review" && panel.kind !== "version")) return;
    const abort = new AbortController();
    const path = "/" + (panel.kind === "review" ? "reviews" : "versions") + "/" + encodeURIComponent(panel.id);
    const detail = panel.kind === "review" ? request<Review>(path, undefined, abort.signal).then(setReview)
      : request<QuoteVersion>(path, undefined, abort.signal).then(setVersion);
    void detail.catch((failure: Error) => { if (!abort.signal.aborted) setActionError(failure.message); });
    return () => abort.abort();
  }, [panel]);

  const now = Date.now();
  const firstDay = beijingQuoteDayKey(now).slice(0, 7) + "-01";
  const canViewOwner = (key?: string) => Boolean(key && (owner ? owner === key : team?.teamOwners.includes(key)));
  const sourceOrders = team?.orders ?? salesOrders;
  const orders = sourceOrders?.filter(order => canViewOwner(order.owner)) ?? null;
  const production = productionOrders?.filter(order => orders?.some(sale => sale.id === order.salesOrderId)) ?? null;
  const versions = team?.versions.filter(item => canViewOwner(item.ownerId)) ?? [];
  const published: SentQuote[] = versions.flatMap(item => item.dispatch ? [{
    id: item.code, version: item.version, versionId: item.id, requestId: item.quoteId,
    customer: item.customer, subject: item.subject, ownerId: item.ownerId,
    owner: item.owner, issuedAt: item.dispatch.occurredAt, unitPrice: null, quantity: null,
    amountCents: item.amountCents, specification: item.firstLine.specification,
    nextFollowup: item.nextFollowup, customerOutcome: item.customerOutcome,
  }] : []);
  const reviews = team?.reviews.filter(item => canViewOwner(item.ownerId) && (!period ||
    Date.parse(item.submittedAt ?? item.returnedAt ?? "") >= now - period * quoteDayMs)) ?? [];
  const pending = reviews.filter(item => item.status === "approval");
  const returned = reviews.filter(item => item.status === "revision");
  const sent = published.filter(item => beijingQuoteDayKey(Date.parse(item.issuedAt)) >= firstDay);
  const visible = queue === "approval" ? pending : returned;
  const label = (id: string) => people[id] ?? team?.reviews.find(item => item.ownerId === id)?.owner
    ?? team?.versions.find(item => item.ownerId === id)?.owner ?? team?.quotes.find(item => item.ownerId === id)?.owner ?? id;
  const displayedOrder = panel?.kind === "order" ? orders?.find(item => item.id === panel.id) : undefined;
  const displayedProduction = panel?.kind === "production" ? production?.find(item => item.id === panel.id) : undefined;
  const panelPath = (kind: Panel["kind"], id: string) => "#workspace-" + kind + "/" + encodeURIComponent(id);
  const teamOrders = sourceOrders?.filter(order => order.owner && team?.teamOwners.includes(order.owner)) ?? null;
  const signedQuoteIds = new Set(contracts?.filter(contract => contract.signedOn).flatMap(contract =>
    contract.sourceQuote?.quoteId ? [contract.sourceQuote.quoteId] : []));
  const reportQuotes = report ? (team?.quotes ?? []).map(row => {
    const versions = team?.versions.filter(item => item.quoteId === row.key) ?? [];
    const latest = versions.reduce<(typeof versions)[number] | undefined>((prior, item) => !prior || item.number > prior.number ? item : prior, undefined);
    const first = versions.filter(item => item.dispatch)
      .sort((a, b) => Date.parse(a.dispatch!.occurredAt) - Date.parse(b.dispatch!.occurredAt))[0];
    const review = team?.reviews.find(item => item.id === row.key);
    return { ...row, sentAt: first?.dispatch?.occurredAt, sentAmountCents: first?.amountCents,
      amountCents: latest?.amountCents ?? review?.amountCents ?? null, approvedVersions: versions.length || undefined,
      outcome: latest?.customerOutcome ?? undefined,
      outcomeNote: latest?.customerOutcomeNote, firstFeedbackAt: latest?.firstFeedbackAt,
      nextFollowupAt: latest?.nextFollowup?.nextAt,
      stage: signedQuoteIds.has(row.key) ? "赢单" : latest?.customerOutcome === "lost" ? "输单"
        : latest ? latest.dispatch ? "已报价" : "已批准待发出" : review?.status === "approval" ? "待审批" : review ? "待修改" : row.stage,
      href: latest ? panelPath("version", latest.id) : review?.status === "approval" ? panelPath("review", row.key) : undefined };
  }) : [];

  function openPanel(next: Panel) {
    panelTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReview(undefined);
    setVersion(undefined);
    setReturning(false);
    setReason("");
    setActionError("");
    setPanel(next);
  }

  async function decide(decision: "approve" | "return") {
    if (!panel || !review || busy || (decision === "return" && !reason.trim())) return;
    setBusy(true);
    setActionError("");
    try {
      await request("/reviews/" + encodeURIComponent(panel.id), { round: review.round, decision, reason: reason.trim() });
      setPanel(null);
      setNotice(review.code + (decision === "approve" ? " 已批准，待销售发出。" : " 已退回，等待销售修改。"));
      await load();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "审批提交失败。");
      await load();
    } finally {
      setBusy(false);
    }
  }

  return <div className="supervisor-layout arc-workbench-theme" onClick={event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#workspace-"]');
    const match = link?.hash.match(/^#workspace-(review|version|order|production)\/(.+)$/);
    if (!match) return;
    event.preventDefault();
    openPanel({ kind: match[1] as Panel["kind"], id: decodeURIComponent(match[2]) });
  }}>
    {report ? <QuoteReport quotes={reportQuotes} orders={teamOrders} loading={!team && !error} unavailable={Boolean(error)} team
      customerOwners={team?.teamOwners ?? []} customerHref={id => "./project-workbench.html?" + new URLSearchParams({ role: "sales", view: "customers", customer: id })}
      customerOwnerName={label} contractsReady={contracts !== null} /> : <>
    <header className="supervisor-heading">
      <h1>销售主管工作台</h1>
      <label>按人员查看 <select aria-label="按人员查看" value={owner} onChange={event => setOwner(event.target.value)}>
        <option value="">全部人员</option>
        {team?.teamOwners.map(id => <option key={id} value={id}>{label(id)}</option>)}
      </select></label>
    </header>
    <dl className="supervisor-metrics">
      <div><dt>待我审批</dt><dd>{team ? pending.length : "—"}</dd></div>
      <div><dt>待销售修改</dt><dd>{team ? returned.length : "—"}</dd></div>
      <div><dt>本月已发报价</dt><dd>{team ? sent.length : "—"}</dd></div>
      <div><dt>已确认订单</dt><dd>{orders?.filter(order => order.confirmedOn).length ?? "—"}</dd></div>
    </dl>
    <section className="supervisor-card supervisor-queue" aria-labelledby="supervisor-queue-title">
      <header className="supervisor-card-heading">
        <h2 id="supervisor-queue-title" ref={heading} tabIndex={-1}>集中审批</h2>
        <div className="supervisor-controls">
          <SegmentedControl label="审批状态" variant="workbench" value={queue}
            options={[{ value: "approval", label: "待我审批" }, { value: "revision", label: "待销售修改" }]}
            onValueChange={value => setQueue(value as QueueItem["status"])} />
          <select aria-label="审批时间" value={period} onChange={event => setPeriod(Number(event.target.value))}>
            <option value={0}>全部时间</option><option value={7}>近 7 天</option><option value={30}>近 30 天</option>
          </select>
        </div>
      </header>
      {notice && <p className="supervisor-message" role="status">{notice}</p>}
      {error && <p className="supervisor-message" role="alert">{error} <Button variant="secondary" onClick={() => void load()}>重试</Button></p>}
      {visible.length ? <div className="supervisor-table-wrap"><WorkbenchTable className="supervisor-table">
        <thead><tr><th>报价编号</th><th>客户 / 项目</th><th>销售</th><th>{queue === "approval" ? "提交时间" : "退回时间"}</th>
          <th>{queue === "approval" ? "报价金额" : "退回意见"}</th><th>状态</th>{queue === "approval" && <th>操作</th>}</tr></thead>
        <tbody>{visible.map(item => <tr key={item.id}>
          <td><strong className="supervisor-code">{item.code}</strong><small>{item.version}</small></td>
          <td>{item.customer}<small>{item.subject}</small></td><td>{item.owner}</td>
          <td>{formatQuoteTime((item.submittedAt ?? item.returnedAt) || "")}</td>
          <td>{queue === "approval" ? cents(item.amountCents) : item.reason}</td>
          <td><Badge tone={queue === "approval" ? "neutral" : "warning"}>{queue === "approval" ? "待审批" : "待修改"}</Badge></td>
          {queue === "approval" && <td><Button variant="secondary" onClick={() => openPanel({ kind: "review", id: item.id })}>审核</Button></td>}
        </tr>)}</tbody>
      </WorkbenchTable></div> : !error && <p className="supervisor-empty">{team ? (queue === "approval" ? "暂无待审批报价" : "暂无退回待修改报价") : "正在读取审批队列…"}</p>}
    </section>
    <div className="supervisor-insights">
      <HomeQuoteFunnel key={owner} quotes={published} now={now} unavailable={!team} orders={orders} contracts={contracts}
        salespeople={(owner ? [owner] : team?.teamOwners ?? []).map(id => ({ id, name: label(id) }))} team={!owner}
        formatAmount={amount} quoteHref={quote => panelPath("version", quote.versionId ?? "")} />
      <HomeRecentQuotes quotes={published} available={Boolean(team)} orders={orders} byOwner
        salesperson={owner ? label(owner) : ""} formatAmount={amount}
        detailsHref={() => "#supervisor-sent"} orderDetailsHref={() => "#supervisor-orders"} />
    </div>
    <section className="supervisor-card" id="supervisor-sent">
      <header className="supervisor-card-heading"><h2>已发报价明细</h2></header>
      {published.length ? <ul className="supervisor-sent-list">{published.map(item => <li key={item.versionId}>
        <a href={panelPath("version", item.versionId ?? "")}>{item.id} · {item.version} · {item.subject}</a>
        <span>{item.owner} · {formatQuoteTime(item.issuedAt)} · {cents(item.amountCents ?? 0)}</span>
      </li>)}</ul> : <p className="supervisor-empty">{team ? "暂无已发报价" : "正在读取已发报价…"}</p>}
    </section>
    <div id="supervisor-orders">
      <HomeOrderFlow sales={orders} production={production} formatAmount={amount} dueRange={dueRange} onDueChange={setDueRange}
        orderHref={id => panelPath("order", id)} productionLink={id => ({ href: panelPath("production", id) })} />
    </div>
    </>}
    <Dialog open={Boolean(panel)} onOpenChange={open => { if (!open && !busy) setPanel(null); }}>
      <DialogContent className="arc-workbench-theme supervisor-dialog"
        title={panel?.kind === "review" ? "审核报价" : panel?.kind === "version" ? "已批准报价" : "订单详情"}
        description={review ? [review.code, review.version, review.customer].join(" · ") :
          version ? [version.code, version.version, version.customer].join(" · ") : displayedOrder?.name ?? displayedProduction?.subject}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (panelTrigger.current?.isConnected) panelTrigger.current.focus();
          else heading.current?.focus();
        }}>
        {actionError && <p role="alert">{actionError}</p>}
        {!actionError && (panel?.kind === "review" || panel?.kind === "version") && !review && !version && <p role="status">正在读取报价明细…</p>}
        {review && <div className="supervisor-dialog-body">
          {review.reason && <p className="supervisor-return-note">上次退回意见　{review.reason}</p>}
          {review.lines.map(line => <section className="supervisor-review-line" key={line.key}>
            <h3>{line.name}</h3>
            <p>{[line.fields.series, [line.fields.width, line.fields.depth, line.fields.height].filter(Boolean).join(" × "),
              line.fields.material].filter(Boolean).join(" · ")}</p>
            <p>{line.fields.quantity} {line.fields.unit} × {cents(line.unitPriceCents)}</p>
            {line.fields.quoteRemark && <p>{line.fields.quoteRemark}</p>}
            {line.files.map(file => <a key={file.id} href={endpoint + "/reviews/" + panel?.id + "/drawings/" + file.id} download={file.name}>{file.name}</a>)}
          </section>)}
          {Boolean(review.freightCents) && <p className="supervisor-total">运费 <strong>{cents(review.freightCents ?? 0)}</strong></p>}
          <p className="supervisor-total">报价总额 <strong>{cents(review.amountCents)}</strong></p>
          {returning && <label className="supervisor-reason">退回意见<textarea required autoFocus maxLength={2000} rows={4}
            value={reason} onChange={event => setReason(event.target.value)} placeholder="填写需要销售修改的内容" /></label>}
          <div className="supervisor-actions">
            <Button variant="secondary" disabled={busy} onClick={() => returning ? setReturning(false) : setPanel(null)}>取消</Button>
            {returning ? <Button variant="primary" disabled={busy || !reason.trim()} onClick={() => void decide("return")}>确认退回</Button> : <>
              <Button variant="secondary" disabled={busy} onClick={() => setReturning(true)}>退回修改</Button>
              <Button variant="primary" disabled={busy} onClick={() => void decide("approve")}>批准</Button>
            </>}
          </div>
        </div>}
        {version && <div className="supervisor-dialog-body">
          {version.lines.map(line => <section className="supervisor-review-line" key={line.lineId}>
            <h3>{line.name}</h3><p>{line.specification}</p><p>{line.quantity} {line.unit} × {cents(line.unitPriceCents)}</p>
            {line.note && <p>{line.note}</p>}
          </section>)}
          {Boolean(version.freightCents) && <p className="supervisor-total">运费 <strong>{cents(version.freightCents ?? 0)}</strong></p>}
          <p className="supervisor-total">报价总额 <strong>{cents(version.amountCents)}</strong></p>
        </div>}
        {displayedOrder && <p>{[displayedOrder.id, displayedOrder.customer, displayedOrder.currentNode, displayedOrder.due, amount(displayedOrder.amount ?? null)].filter(Boolean).join(" · ")}</p>}
        {displayedProduction && <p>{[displayedProduction.id, displayedProduction.customer, displayedProduction.steps[displayedProduction.completed],
          displayedProduction.due, amount(displayedProduction.amount)].filter(Boolean).join(" · ")}</p>}
      </DialogContent>
    </Dialog>
  </div>;
}

export function mountSupervisorWorkbench(host: HTMLElement, options: Options) {
  createRoot(host).render(<SupervisorWorkbench {...options} />);
}
