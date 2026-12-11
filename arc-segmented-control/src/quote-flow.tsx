import { ArrowUpRight, FileText } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { Select } from "./arc/select/select";
import { selectionFileUrl } from "./selection-api";
import { QuoteDetailTabs } from "./quote-detail-tabs";
import {
  formatQuoteTime, quoteChannelLabels, quoteInputTime, quoteOutcomeLabels, quoteTimeInput,
  readQuoteVersion, registerQuoteDispatch, saveQuoteFollowup,
  type QuoteDispatch, type QuoteFollowup, type QuoteVersion, type QuoteVersionSummary,
} from "./quote-flow-api";
import "./quote-flow.css";

interface QuoteFlowOptions {
  version: QuoteVersionSummary;
  previewRecord?: QuoteVersion;
  readOnly?: boolean;
  versions: { label: string; href: string; current: boolean }[];
  focusFollowup: boolean;
  formatAmount: (amount: number) => string;
  onChanged: (version: QuoteVersionSummary) => void;
}

const channelOptions = Object.entries(quoteChannelLabels).map(([value, label]) => ({ value, label }));
const outcomeOptions = Object.entries(quoteOutcomeLabels).map(([value, label]) => ({ value, label }));

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value} className="tabular">{formatQuoteTime(value)}</time>;
}

function QuoteLines({ version, formatAmount }: { version: QuoteVersion; formatAmount: QuoteFlowOptions["formatAmount"] }) {
  return <section className="quote-flow-card" aria-labelledby="quote-version-lines">
    <h2 id="quote-version-lines">报价明细</h2>
    <ul className="quote-flow-lines" role="list">
      {version.lines.map(line => <li key={line.lineId}>
        <div className="quote-flow-line-heading">
          <strong>{line.name}</strong>
          <strong className="tabular">{formatAmount(line.amountCents / 100)}</strong>
        </div>
        {line.specification && <p>{line.specification}</p>}
        <p className="tabular">{line.quantity} {line.unit} × {formatAmount(line.unitPriceCents / 100)}</p>
        {line.drawing && <div className="quote-flow-drawing">
          <FileText size={14} aria-hidden="true" />
          {line.fileId ? <a href={selectionFileUrl(line.fileId)} download>{line.drawing}</a> : <span>{line.drawing}</span>}
          {line.revision && <span className="tabular">图版 {line.revision}</span>}
        </div>}
      </li>)}
    </ul>
    <dl className="quote-flow-facts">
      <div><dt>{version.approvalRequired === false ? "定稿记录" : "批准记录"}</dt><dd>{version.approvalRef} · {version.approvedBy}</dd></div>
      <div><dt>{version.approvalRequired === false ? "定稿时间" : "批准时间"}</dt><dd><Timestamp value={version.approvedAt} /></dd></div>
      {version.validUntil && <div><dt>报价有效期</dt><dd><Timestamp value={version.validUntil} /></dd></div>}
    </dl>
    {version.dispatch && <div className="quote-flow-dispatch-receipt">
      <h3>发出记录</h3>
      <dl className="quote-flow-facts">
        <div><dt>实际发出</dt><dd><Timestamp value={version.dispatch.occurredAt} /></dd></div>
        <div><dt>渠道</dt><dd>{quoteChannelLabels[version.dispatch.channel]}</dd></div>
        <div><dt>收件人</dt><dd>{version.dispatch.recipient}</dd></div>
      </dl>
    </div>}
  </section>;
}

function QuoteFlow({ version, previewRecord, versions, focusFollowup, formatAmount, onChanged, readOnly = false }: QuoteFlowOptions) {
  const [detail, setDetail] = useState<QuoteVersion | null>(previewRecord ?? null);
  const [loading, setLoading] = useState(!previewRecord);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formRevision, setFormRevision] = useState(0);
  const [outcome, setOutcome] = useState("");
  const [dispatchTime] = useState(() => quoteTimeInput(Date.now(), 19));
  const heading = useRef<HTMLHeadingElement>(null);
  const followupHeading = useRef<HTMLHeadingElement>(null);
  const followed = useRef(false);
  const pending = useRef(false);
  const active = useRef(true);
  const followupId = useRef<string | null>(null);
  const current = detail ?? version;

  useEffect(() => {
    active.current = true;
    heading.current?.focus({ preventScroll: true });
    if (previewRecord) return;
    const scope = new AbortController();
    void readQuoteVersion(version.id, scope.signal).then(setDetail, failure => {
      if (!scope.signal.aborted) setError(failure.message);
    }).finally(() => { if (!scope.signal.aborted) setLoading(false); });
    return () => { active.current = false; scope.abort(); };
  }, [version.id, previewRecord]);

  useEffect(() => {
    if (!focusFollowup || !detail?.dispatch || followed.current) return;
    followed.current = true;
    followupHeading.current?.focus({ preventScroll: true });
    followupHeading.current?.scrollIntoView({ block: "nearest" });
  }, [detail, focusFollowup]);

  async function update(action: () => Promise<QuoteVersion>, message: string, resetForm = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const saved = await action();
      onChanged(saved);
      if (!active.current) return;
      setDetail(saved);
      setNotice(message);
      followupId.current = null;
      if (resetForm) {
        setOutcome("");
        setFormRevision(previous => previous + 1);
      }
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  function dispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const channel = String(fields.get("channel") ?? "") as QuoteDispatch["channel"];
    const occurredAt = quoteInputTime(String(fields.get("occurredAt")));
    void update(() => registerQuoteDispatch(version.id, {
      occurredAt, channel, recipient: String(fields.get("recipient") ?? ""),
    }), "已登记发出");
  }

  function followup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = String(fields.get("nextAt") ?? "");
    const line = String(fields.get("lineId") ?? "");
    followupId.current ??= crypto.randomUUID();
    const payload = {
      id: followupId.current, previousId: detail?.nextFollowup?.id ?? null,
      outcome: String(fields.get("outcome") ?? "") as QuoteFollowup["outcome"],
      note: String(fields.get("note") ?? ""),
      lineId: line === "all" || !line ? null : line,
      nextAt: next ? quoteInputTime(next) : null,
    };
    void update(() => saveQuoteFollowup(version.id, payload), "跟进记录已保存", true);
  }

  return <article className="quote-flow arc-workbench-theme">
    <header className="quote-flow-heading">
      <div>
        <div className="quote-flow-reference">
          <span className="tabular">{current.code} / {current.version}</span>
          <Badge className={`status quote-flow-status ${current.dispatch ? "teal" : "gray"}`}
            tone={current.dispatch ? "success" : "neutral"} size="sm">
            {current.dispatch ? "已发出" : current.approvalRequired === false ? "已定稿待发出" : "已批准待发出"}
          </Badge>
        </div>
        <h1 ref={heading} tabIndex={-1}>{current.subject}</h1>
        <p>{previewRecord && "本地演示 · "}{current.customer} · {current.owner}</p>
      </div>
      <div className="quote-flow-total">
        <span>含税报价</span>
        <strong className="tabular">{formatAmount(current.amountCents / 100)}</strong>
      </div>
    </header>
    {versions.length > 1 && <nav className="quote-flow-versions" aria-label="报价版本">
      {versions.map(item => <a key={item.label} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</a>)}
    </nav>}
    {loading && <p className="quote-flow-message" role="status">正在读取报价版本…</p>}
    {!detail && error && <div className="quote-flow-message">
      <p role="alert">{error}</p>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update(() => readQuoteVersion(version.id), "")}>重新读取</Button>
    </div>}
    {detail && <div className="quote-flow-grid">
      <QuoteLines version={detail} formatAmount={formatAmount} />
      <section className="quote-flow-card" aria-labelledby="quote-flow-operation" id="customer-followup">
        <h2 id="quote-flow-operation" ref={followupHeading} tabIndex={-1}>
          {detail.dispatch ? "客户跟进" : "登记发出"}
        </h2>
        {detail.dispatch ? <>
          {detail.nextFollowup?.nextAt && <p className="quote-flow-appointment">
            <span>下次跟进</span><strong><Timestamp value={detail.nextFollowup.nextAt} /></strong>
          </p>}
          {!readOnly && !previewRecord && <form className="quote-flow-form" key={formRevision} onSubmit={followup}>
            <div className="quote-flow-fields">
              <Select label="客户反馈" name="outcome" placeholder="选择反馈" options={outcomeOptions} disabled={busy}
                onValueChange={setOutcome} />
              {outcome === "won" || outcome === "lost" ? <span className="quote-flow-field">关联明细<strong>整版报价</strong></span> :
              <Select label="关联明细" name="lineId" defaultValue="all" disabled={busy}
                options={[{ value: "all", label: "整版报价" }, ...detail.lines.map(line => ({ value: line.lineId, label: line.name }))]} />}
            </div>
            <label className="quote-flow-field">
              沟通记录
              <textarea name="note" required rows={2} maxLength={2000} placeholder="记录客户的要求或沟通结果" disabled={busy} />
            </label>
            <label className="quote-flow-field">
              下次跟进时间（北京时间）
              <input type="datetime-local" name="nextAt" defaultValue={detail.nextFollowup?.nextAt ? quoteTimeInput(detail.nextFollowup.nextAt) : ""}
                disabled={busy} />
            </label>
            <div className="quote-flow-actions">
              <Button type="submit" size="sm" variant="primary" disabled={busy}>{busy ? "正在保存…" : "保存跟进"}</Button>
            </div>
          </form>}
          <div className="quote-flow-history">
            <h3>沟通记录</h3>
            {detail.followups.length ? <ol aria-label="本版沟通记录" role="list">
              {detail.followups.map(item => <li key={item.id}>
                <div className="quote-flow-log-heading">
                  <strong>{quoteOutcomeLabels[item.outcome]}</strong>
                  <Timestamp value={item.recordedAt} />
                </div>
                {item.lineId && <span className="quote-flow-line-ref">
                  {detail.lines.find(line => line.lineId === item.lineId)?.name}
                </span>}
                <p>{item.note}</p>
              </li>)}
            </ol> : <p className="quote-flow-empty">本版暂无沟通记录</p>}
          </div>
        </> : readOnly || previewRecord ? <p className="quote-flow-empty">等待报价负责人登记发出。</p> : <form className="quote-flow-form" onSubmit={dispatch}>
          <label className="quote-flow-field">
            实际发出时间（北京时间）
            <input type="datetime-local" name="occurredAt" required step="1" defaultValue={dispatchTime} disabled={busy} />
          </label>
          <Select label="发出渠道" name="channel" placeholder="选择渠道" options={channelOptions} disabled={busy} />
          <label className="quote-flow-field">
            收件人
            <input name="recipient" required maxLength={200} placeholder="客户联系人或收件地址" disabled={busy} />
          </label>
          <div className="quote-flow-actions">
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {busy ? "正在登记…" : "登记已发出"}<ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          </div>
        </form>}
        {previewRecord && <p className="quote-flow-empty">本地演示报价，可查看明细与流程记录。</p>}
        {error && <div className="quote-flow-message">
          <p role="alert">{error}</p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update(() => readQuoteVersion(version.id), "")}>重新读取</Button>
        </div>}
        <p className={notice ? "quote-flow-saved" : "sr-only"} role="status">{notice}</p>
      </section>
    </div>}
    {detail && <QuoteDetailTabs formatAmount={formatAmount} total={detail.amountCents / 100}
      lines={detail.lines.map(line => ({
        id: line.lineId, name: line.name, specification: line.specification, unit: line.unit, quantity: line.quantity,
        unitPrice: line.unitPriceCents / 100, amount: line.amountCents / 100,
      }))} />}
  </article>;
}

export function mountQuoteFlow(host: HTMLElement, options: QuoteFlowOptions) {
  const root = createRoot(host);
  root.render(<QuoteFlow {...options} />);
  return () => root.unmount();
}
