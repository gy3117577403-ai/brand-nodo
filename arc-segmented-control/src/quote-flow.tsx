import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import { QuoteSelectionScreen } from "./quote-selection";
import {
  formatQuoteTime, generateQuoteContract, quoteChannelLabels, quoteInputTime, quoteOutcomeLabels, quoteTimeInput,
  readQuoteVersion, saveQuoteFollowup, type QuoteFollowup, type QuoteVersion, type QuoteVersionSummary,
} from "./quote-flow-api";
import "./quote-flow.css";

type QuoteActions = { dispatch?: (attachment: string) => boolean; feedback?: () => void; contract?: () => void };
type Simulation = Pick<QuoteVersion, "dispatch" | "followups" | "nextFollowup" | "versionOutcome" | "contractId" | "simulationAttachment">;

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
}

const outcomeOptions = Object.entries({ ...quoteOutcomeLabels, won: "客户已确认", lost: "报价失败" })
  .map(([value, label]) => ({ value, label }));
const simulationKey = (id: string) => "nodo.quote.wecom-simulation." + id;

export function restoreQuoteSimulation(version: QuoteVersion) {
  try {
    const stored: Simulation | null = JSON.parse(sessionStorage.getItem(simulationKey(version.id)) ?? "null");
    if (stored && Array.isArray(stored.followups)) return { ...version, ...stored, simulation: true };
  } catch {
    // The simulation is optional and never changes the saved quote.
  }
  return version;
}

function saveSimulation(version: QuoteVersion) {
  const { dispatch, followups, nextFollowup, versionOutcome, contractId, simulationAttachment } = version;
  const state: Simulation = { dispatch, followups, nextFollowup, versionOutcome, contractId, simulationAttachment };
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
  allowSimulation = false, readOnly = false }: QuoteFlowOptions) {
  const [detail, setDetail] = useState<QuoteVersion | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const feedbackId = useRef<string | null>(null);
  const active = useRef(true);
  const pending = useRef(false);

  useEffect(() => {
    active.current = true;
    const scope = new AbortController();
    const ready = (value: QuoteVersion) => {
      if (scope.signal.aborted) return;
      const loaded = allowSimulation && !readOnly && (previewRecord || !value.dispatch) ? restoreQuoteSimulation(value) : value;
      setDetail(loaded);
      if (loaded.simulation) onChanged(loaded);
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
    const writable = !previewRecord || allowSimulation;
    onActions({
      dispatch: !detail.dispatch && allowSimulation ? simulateDispatch : undefined,
      feedback: writable && detail.dispatch && !detail.contractId ? () => {
        setError("");
        setOutcome("");
        setFeedbackOpen(true);
      } : undefined,
      contract: writable && detail.versionOutcome === "won" && !detail.contractId ? generateContract : undefined
    });
    return () => onActions();
  }, [detail, busy, readOnly, allowSimulation, previewRecord]);

  async function update(action: () => Promise<QuoteVersion>, message: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const saved = await action();
      if (!active.current) return;
      setDetail(saved);
      onChanged(saved);
      setStatus(message);
      feedbackId.current = null;
      setFeedbackOpen(false);
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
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
    if (!detail?.dispatch || readOnly) return;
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
    void update(async () => {
      if (!detail.simulation && !previewRecord) return saveQuoteFollowup(version.id, payload);
      const entry = { ...payload, recordedAt: new Date().toISOString() };
      return saveSimulation({
        ...detail, followups: [entry, ...detail.followups], nextFollowup: entry,
        versionOutcome: entry.outcome === "won" || entry.outcome === "lost" ? entry.outcome : detail.versionOutcome
      });
    }, "客户反馈已登记。");
  }

  function generateContract() {
    if (!detail || detail.versionOutcome !== "won" || readOnly) return;
    const simulated = Boolean(detail.simulation || previewRecord);
    void update(async () => simulated ? saveSimulation({ ...detail, contractId: "模拟合同" }) : generateQuoteContract(version.id),
      simulated ? "模拟合同已生成。" : "合同草稿已生成，待核对。");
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
    <p className={status || error && !feedbackOpen ? "quote-flow-message" : "sr-only"} role="status">
      {error && !feedbackOpen ? error : status}
    </p>
    {detail && <Dialog open={feedbackOpen} onOpenChange={open => { if (!busy) setFeedbackOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title="登记客户反馈"
        description={detail.code + " · " + detail.version + (detail.simulation || previewRecord ? " · 本地演示" : "")}>
        <form className="quote-flow-form" onSubmit={followup}>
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
  </>;
}

export function mountQuoteFlow(host: HTMLElement, options: QuoteFlowOptions) {
  const root = createRoot(host);
  root.render(<QuoteFlow {...options} />);
  return () => root.unmount();
}
