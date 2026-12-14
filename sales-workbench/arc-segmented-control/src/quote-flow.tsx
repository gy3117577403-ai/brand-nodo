import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import { QuoteSelectionScreen } from "./quote-selection";
import {
  convertQuoteToSalesOrder, formatQuoteTime, generateQuoteContract, quoteChannelLabels, quoteInputTime,
  quoteOutcomeLabels, quoteTimeInput, readQuoteVersion, saveQuoteFollowup,
  type QuoteDispatch, type QuoteFollowup, type QuoteVersion, type QuoteVersionSummary,
} from "./quote-flow-api";
import "./quote-flow.css";

type QuoteActions = {
  dispatch?: (attachment: string) => boolean; feedback?: () => void; contract?: () => void; order?: () => void;
};
type Simulation = Pick<QuoteVersion, "dispatch" | "followups" | "nextFollowup" | "versionOutcome" | "simulationAttachment">;

interface QuoteFlowOptions {
  version: QuoteVersionSummary;
  previewRecord?: QuoteVersion;
  readOnly?: boolean;
  allowSimulation?: boolean;
  versions: { label: string; href: string; current: boolean }[];
  focusFollowup: boolean;
  formatAmount: (amount: number) => string;
  onActions: (actions?: QuoteActions) => void;
  onChanged: (version: QuoteVersion) => void;
  onDestination: (kind: "contract" | "order", id: string) => void;
}

const outcomeOptions = Object.entries({ ...quoteOutcomeLabels, won: "客户已确认", lost: "报价失败" })
  .map(([value, label]) => ({ value, label }));
const actualChannels = Object.entries(quoteChannelLabels).filter(([value]) => value !== "wecom")
  .map(([value, label]) => ({ value, label }));
const simulationKey = (id: string) => "nodo.quote.wecom-simulation." + id;

export function restoreQuoteSimulation(version: QuoteVersion) {
  try {
    const stored: Simulation | null = JSON.parse(sessionStorage.getItem(simulationKey(version.id)) ?? "null");
    if (stored?.dispatch && Array.isArray(stored.followups)) {
      const { dispatch, followups, nextFollowup, versionOutcome, simulationAttachment } = stored;
      return { ...version, dispatch, followups, nextFollowup, versionOutcome, simulationAttachment, simulation: true };
    }
  } catch {
    // The simulation is optional and never changes the saved quote.
  }
  return version;
}

function saveSimulation(version: QuoteVersion) {
  const { dispatch, followups, nextFollowup, versionOutcome, simulationAttachment } = version;
  const state: Simulation = { dispatch, followups, nextFollowup, versionOutcome, simulationAttachment };
  try { sessionStorage.setItem(simulationKey(version.id), JSON.stringify(state)); } catch { /* Keep the open preview usable. */ }
  return { ...version, simulation: true };
}

function QuoteHistory({ detail, preview }: { detail: QuoteVersion; preview: boolean }) {
  return <section className="quote-flow-history" id="customer-followup" aria-labelledby="quote-flow-operation">
    <h3 id="quote-flow-operation">发出与客户反馈记录</h3>
    {(preview || detail.simulation) && <p className="quote-flow-empty">
      {detail.simulation ? "企业微信模拟记录 · 当前浏览器会话" : "本地演示报价"}
    </p>}
    {detail.dispatch && <dl className="quote-flow-facts">
      <div><dt>发出时间</dt><dd>{formatQuoteTime(detail.dispatch.occurredAt)}</dd></div>
      <div><dt>渠道</dt><dd>{quoteChannelLabels[detail.dispatch.channel]}</dd></div>
      <div><dt>收件人</dt><dd>{detail.dispatch.recipient}</dd></div>
      {detail.simulationAttachment && <div><dt>发送内容</dt><dd>
        <a href={"data:text/html;charset=utf-8," + encodeURIComponent(detail.simulationAttachment)}
          download={(detail.code + "-" + detail.version).replace(/[^a-z0-9._-]/gi, "_") + ".html"}>
          下载模拟发出的报价单
        </a>
      </dd></div>}
      {detail.nextFollowup?.nextAt && <div><dt>下次跟进</dt><dd>{formatQuoteTime(detail.nextFollowup.nextAt)}</dd></div>}
    </dl>}
    {detail.followups.length ? <ol aria-label="本版沟通记录" role="list">
      {detail.followups.map(item => <li key={item.id}>
        <div className="quote-flow-log-heading">
          <strong>{outcomeOptions.find(option => option.value === item.outcome)?.label}</strong>
          <time dateTime={item.recordedAt}>{formatQuoteTime(item.recordedAt)}</time>
        </div>
        {item.lineId && <p>{detail.lines.find(line => line.lineId === item.lineId)?.name}</p>}
        <p>{item.note}</p>
      </li>)}
    </ol> : <p className="quote-flow-empty">本版暂无客户反馈</p>}
  </section>;
}

function QuoteFlow({ version, previewRecord, versions, focusFollowup, formatAmount, onChanged, onActions,
  onDestination, allowSimulation = false, readOnly = false }: QuoteFlowOptions) {
  const [detail, setDetail] = useState<QuoteVersion | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const feedbackId = useRef<string | null>(null);
  const active = useRef(true);
  const pending = useRef(false);
  const demonstration = Boolean(previewRecord || version.isExample);
  const needsActualDispatch = Boolean(detail && !demonstration && (!detail.dispatch || detail.simulation));
  const customerConfirmed = Boolean(detail?.dispatch && !detail.simulation && detail.versionOutcome === "won" && !demonstration);

  useEffect(() => {
    active.current = true;
    const scope = new AbortController();
    const ready = (value: QuoteVersion) => {
      if (scope.signal.aborted) return;
      const loaded = allowSimulation && !readOnly && (previewRecord || !value.dispatch) ? restoreQuoteSimulation(value) : value;
      const current = loaded.simulation && !demonstration ? {
        ...loaded, followups: value.followups, nextFollowup: value.nextFollowup, versionOutcome: value.versionOutcome,
      } : loaded;
      setDetail(current);
      if (current.simulation) onChanged(current);
    };
    setLoadError("");
    if (previewRecord) ready(previewRecord);
    else void readQuoteVersion(version.id, scope.signal).then(ready, failure => {
      if (!scope.signal.aborted) setLoadError(failure.message);
    });
    return () => { active.current = false; scope.abort(); };
  }, [version.id, previewRecord, attempt, allowSimulation, readOnly]);

  useEffect(() => {
    if (!detail || readOnly || busy) {
      onActions();
      return;
    }
    onActions({
      dispatch: !detail.dispatch && allowSimulation ? simulateDispatch : undefined,
      feedback: (!demonstration || allowSimulation && detail.dispatch) && !detail.contractId ? () => {
        setError("");
        setOutcome("");
        setFeedbackOpen(true);
      } : undefined,
      contract: customerConfirmed && !detail.contractId ? generateContract : undefined,
      order: customerConfirmed ? () => {
        setError("");
        setOrderOpen(true);
      } : undefined
    });
    return () => onActions();
  }, [detail, busy, readOnly, allowSimulation, demonstration, customerConfirmed]);

  async function update<T>(action: () => Promise<T>, onSaved: (saved: T) => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const saved = await action();
      if (active.current) onSaved(saved);
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  function saveVersion(action: () => Promise<QuoteVersion>, message: string) {
    void update(action, saved => {
      setDetail(saved);
      onChanged(saved);
      setStatus(message);
      feedbackId.current = null;
      setFeedbackOpen(false);
    });
  }

  function simulateDispatch(attachment: string) {
    if (!detail || detail.dispatch || !allowSimulation || readOnly || !attachment) return false;
    const saved = saveSimulation({
      ...detail, dispatch: { channel: "wecom", occurredAt: new Date().toISOString(), recipient: "企业微信模拟会话" },
      simulationAttachment: attachment,
    });
    setDetail(saved);
    onChanged(saved);
    setStatus("企业微信模拟发出成功。");
    return true;
  }

  function followup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || readOnly || demonstration && !detail.dispatch) return;
    const fields = new FormData(event.currentTarget);
    const note = String(fields.get("note") ?? "").trim();
    if (!note) {
      setError("请填写客户反馈。");
      return;
    }
    const next = String(fields.get("nextAt") ?? "");
    const line = String(fields.get("lineId") ?? "");
    feedbackId.current ??= crypto.randomUUID();
    const payload = {
      id: feedbackId.current, previousId: detail.nextFollowup?.id ?? null,
      outcome: String(fields.get("outcome") ?? "") as QuoteFollowup["outcome"],
      note,
      lineId: line === "all" || !line ? null : line,
      nextAt: next ? quoteInputTime(next) : null,
    };
    const channel = String(fields.get("channel") ?? "") as QuoteDispatch["channel"];
    if (needsActualDispatch && !actualChannels.some(item => item.value === channel)) {
      setError("请选择实际发出渠道。");
      return;
    }
    const actualDispatch = needsActualDispatch ? {
      occurredAt: quoteInputTime(String(fields.get("occurredAt"))),
      recipient: String(fields.get("recipient") ?? "").trim(), channel,
    } : undefined;
    saveVersion(async () => {
      if (!demonstration) return saveQuoteFollowup(version.id, { ...payload, actualDispatch });
      const entry = { ...payload, recordedAt: new Date().toISOString() };
      return saveSimulation({
        ...detail, followups: [entry, ...detail.followups], nextFollowup: entry,
        versionOutcome: entry.outcome === "won" || entry.outcome === "lost" ? entry.outcome : detail.versionOutcome
      });
    }, "客户反馈已登记。");
  }

  function generateContract() {
    if (!customerConfirmed || readOnly) return;
    void update(() => generateQuoteContract(version.id), saved => {
      if (saved.contractId) onDestination("contract", saved.contractId);
    });
  }

  function convertOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || !customerConfirmed || readOnly) return;
    const values = new FormData(event.currentTarget);
    const quantities = Object.fromEntries(detail.lines.flatMap(line => {
      const quantity = Number(values.get(line.lineId));
      return quantity > 0 ? [[line.lineId, quantity]] : [];
    }));
    if (!Object.keys(quantities).length) {
      setError("请填写至少一项实际订货数量。");
      return;
    }
    void update(() => convertQuoteToSalesOrder(version.id, {
      id: String(values.get("orderId") ?? "").trim(),
      confirmedOn: quoteInputTime(String(values.get("confirmedOn"))),
      quantities,
    }), order => onDestination("order", order.id));
  }

  return <>
    {!detail && <div className="quote-flow-message">
      <p role={loadError ? "alert" : "status"}>{loadError || "正在读取报价版本…"}</p>
      {loadError && <Button size="sm" variant="secondary" onClick={() => retry(value => value + 1)}>重新读取</Button>}
    </div>}
    {detail && <QuoteSelectionScreen approved={detail} readOnly initialLine={detail.lines[0].lineId}
      focusHistory={focusFollowup} formatAmount={formatAmount} discountScope={"approved-" + detail.id}
      versions={versions} flowHistory={<QuoteHistory detail={detail} preview={Boolean(previewRecord)} />}
      onChanged={() => {}} onLine={() => {}} />}
    <p className={status || error && !feedbackOpen && !orderOpen ? "quote-flow-message" : "sr-only"} role="status">
      {error && !feedbackOpen && !orderOpen ? error : status}
    </p>
    {detail && <Dialog open={feedbackOpen} onOpenChange={open => { if (!busy) setFeedbackOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title="客户反馈"
        description={detail.code + " · " + detail.version + (demonstration ? " · 本地演示" : "")}>
        <form className="quote-flow-form" onSubmit={followup}>
          {needsActualDispatch && <>
            <p className="quote-flow-empty">请补充这版报价的实际发出信息。</p>
            <div className="quote-flow-fields">
              <label className="quote-flow-field">实际发出时间（北京时间）
                <input name="occurredAt" type="datetime-local" step="1" required disabled={busy} />
              </label>
              <Select label="实际发出渠道" name="channel" placeholder="选择渠道" options={actualChannels} disabled={busy} />
            </div>
            <label className="quote-flow-field">实际收件人
              <input name="recipient" required maxLength={200} disabled={busy} />
            </label>
          </>}
          <div className="quote-flow-fields">
            <Select label="客户反馈" name="outcome" placeholder="选择反馈" options={outcomeOptions} disabled={busy}
              onValueChange={setOutcome} />
            {outcome === "won" || outcome === "lost" ? <span className="quote-flow-field">关联明细<strong>整版报价</strong></span> :
              <Select label="关联明细" name="lineId" defaultValue="all" disabled={busy}
                options={[{ value: "all", label: "整版报价" }, ...detail.lines.map(line => ({ value: line.lineId, label: line.name }))]} />}
          </div>
          <label className="quote-flow-field">
            {outcome === "lost" ? "失败原因" : "沟通记录"}
            <textarea name="note" required rows={3} maxLength={2000} disabled={busy} />
          </label>
          {outcome !== "won" && outcome !== "lost" && <label className="quote-flow-field">
            下次跟进时间（北京时间）
            <input type="datetime-local" name="nextAt" defaultValue={detail.nextFollowup?.nextAt ? quoteTimeInput(detail.nextFollowup.nextAt) : ""}
              disabled={busy} />
          </label>}
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setFeedbackOpen(false)}>取消</Button>
            <Button type="submit" variant="primary" disabled={!outcome || busy}>{busy ? "正在保存…" : "保存反馈"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
    {detail && <Dialog open={orderOpen} onOpenChange={open => { if (!busy) setOrderOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title="转为销售订单"
        description={detail.code + " · " + detail.version + "。请填写来源系统已生成的订单信息。"}>
        <form className="quote-flow-form" onSubmit={convertOrder}>
          <div className="quote-flow-fields">
            <label className="quote-flow-field">来源订单编号
              <input name="orderId" required maxLength={100} disabled={busy} />
            </label>
            <label className="quote-flow-field">订单确认时间（北京时间）
              <input name="confirmedOn" type="datetime-local" step="1" required disabled={busy} />
            </label>
          </div>
          <div className="quote-flow-fields">
            {detail.lines.map(line => <label className="quote-flow-field" key={line.lineId}>
              {line.name}
              <span className="quote-flow-empty">可转数量 {line.quantity} {line.unit}</span>
              <input name={line.lineId} type="number" min="0" max={line.quantity} step="any"
                placeholder="实际订货数量" disabled={busy} />
            </label>)}
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setOrderOpen(false)}>取消</Button>
            <Button type="submit" variant="primary" disabled={busy}>{busy ? "正在转单…" : "确认转单"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
  </>;
}

export function mountQuoteFlow(host: HTMLElement, options: QuoteFlowOptions) {
  const root = createRoot(host);
  root.render(<QuoteFlow {...options} />);
  return () => root.unmount();
}
