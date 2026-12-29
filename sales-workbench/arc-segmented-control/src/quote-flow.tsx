import { type ComponentProps, useEffect, useRef, useState, type FormEvent } from "react";
import { TimedLoad } from "./quote-cost-progress";
import { trialPrefix } from "./trial-route";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Select } from "./arc/select/select";
import { useSalesError } from "./sales-error";
import { QuoteSelectionScreen } from "./quote-selection";
import { readContractPdf } from "./contract-pdf";
import { customerTemplateAccept, readTemplateFile, useCustomerTemplates } from "./customer-template-api";
import {
  convertQuoteToSalesOrder, formatQuoteTime, generateQuoteContract, quoteChannelLabels, quoteConfirmedForOrder, quoteInputTime,
  quoteOutcomeLabels, quoteTimeInput, readQuoteVersion, registerQuoteDispatch, saveQuoteFollowup, sentQuoteFilterStatuses,
  type QuoteDispatch, type QuoteFollowup, type QuoteVersion, type QuoteVersionSummary,
} from "./quote-flow-api";
import "./quote-flow.css";

type QuoteActions = {
  dispatch?: (attachment: string) => boolean; contract?: (upload?: boolean) => void; order?: () => void;
};
type Simulation = Pick<QuoteVersion, "dispatch" | "followups" | "nextFollowup" | "versionOutcome" | "simulationAttachment">;

interface QuoteFlowOptions {
  version: QuoteVersionSummary;
  previewRecord?: QuoteVersion;
  readOnly?: boolean;
  historical?: boolean;
  allowLinkedOrderContract?: boolean;
  orderLinked?: boolean;
  mountContract?: ComponentProps<typeof QuoteSelectionScreen>["mountContract"];
  onSelectionControls?: ComponentProps<typeof QuoteSelectionScreen>["onSelectionControls"];
  allowSimulation?: boolean;
  formatAmount: (amount: number) => string;
  onActions: (actions?: QuoteActions) => void;
  onSimulateDispatch: () => void;
  onChanged: (version: QuoteVersion) => void;
  onDestination: (kind: "contract" | "order", id: string) => void;
}

const followupLabels = {
  ...quoteOutcomeLabels,
  other: sentQuoteFilterStatuses.waiting,
  won: "客户确认",
  lost: "输单",
};
const feedbackOutcomes = (["other", "drawing_change", "negotiating", "won", "lost", "hold"] as const)
  .map(value => ({ value, label: followupLabels[value] }));
const dispatchOption = { value: "dispatch", label: "登记报价发出" };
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

function QuoteHistory({ detail, preview, busy, ownerOnly, onFollowup }: {
  detail: QuoteVersion; preview: boolean; busy: boolean; ownerOnly: boolean; onFollowup?: () => void;
}) {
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
          <strong>{followupLabels[item.outcome]}</strong>
          <time dateTime={item.recordedAt}>{formatQuoteTime(item.recordedAt)}</time>
        </div>
        {item.lineId && <p>{detail.lines.find(line => line.lineId === item.lineId)?.name}</p>}
        <p>{item.note}</p>
      </li>)}
    </ol> : <p className="quote-flow-empty">本版暂无客户反馈</p>}
    {onFollowup && ownerOnly && <p className="quote-flow-empty" id="quote-followup-owner">
      当前账号无跟进权限，请联系报价负责人「{detail.owner}」或指定管理员。
    </p>}
    {onFollowup && <button type="button" id="sales-output-followup" className={quoteConfirmedForOrder(detail) ? "button" : "button primary"}
      aria-haspopup="dialog" aria-describedby={ownerOnly ? "quote-followup-owner" : undefined}
      disabled={busy || ownerOnly} onClick={onFollowup}>
      {detail.customerOutcome === "lost" || detail.customerHold ? "恢复跟进" : "报价跟进"}
    </button>}
  </section>;
}

function QuoteFlow({ version, previewRecord, formatAmount, onChanged, onActions,
  onDestination, onSimulateDispatch, allowSimulation = false, readOnly = false, historical = readOnly,
  mountContract, onSelectionControls, orderLinked, allowLinkedOrderContract = false }: QuoteFlowOptions) {
  const [detail, setDetail] = useState<QuoteVersion | null>(null);
  const [loadError, setLoadError] = useSalesError();
  const [error, setError] = useSalesError();
  const [status, setStatus] = useState("");
  const [followupOpen, setFollowupOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const [contractTemplate, setContractTemplate] = useState<"company" | "customer" | "upload">("company");
  const [templateSource, setTemplateSource] = useState("local");
  const archivedTemplates = useCustomerTemplates(contractOpen && contractTemplate === "customer" ? detail?.customerId : undefined);
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const feedbackId = useRef<string | null>(null);
  const active = useRef(true);
  const pending = useRef(false);
  const demonstration = Boolean(previewRecord || version.isExample);
  const simulateOnly = Boolean(detail && allowSimulation && !detail.dispatch);
  const showFollowup = detail && !historical && (!demonstration || allowSimulation) && !orderLinked
    && !detail.contractId && !detail.salesOrderId && !detail.priceRevision?.pending;
  const ownerOnly = !(detail?.canFollowup ?? detail?.isQuoteOwner ?? !readOnly);
  const dispatchOnly = outcome === "dispatch";
  const needsActualDispatch = Boolean(detail && !demonstration && (!detail.dispatch || detail.simulation));
  const customerConfirmed = !demonstration && quoteConfirmedForOrder(detail);
  const canUseContract = !readOnly || allowLinkedOrderContract;
  const restoreOutcome = detail?.customerOutcome === "lost" ? "reopen" : detail?.customerHold ? "resume" : "";
  const wholeQuote = ["won", "lost", "hold", "resume", "reopen"].includes(outcome);
  const availableOutcomes = feedbackOutcomes.filter(({ value }) =>
    value !== "hold" || (!demonstration && !detail?.salesOrderId));
  const feedbackOptions = restoreOutcome ? [{ value: restoreOutcome, label: followupLabels[restoreOutcome] }]
    : needsActualDispatch ? [dispatchOption, ...availableOutcomes] : availableOutcomes;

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
    if (!detail || busy) {
      onActions();
      return;
    }
    onActions({
      dispatch: !readOnly && !detail.dispatch && allowSimulation ? simulateDispatch : undefined,
      contract: !canUseContract ? undefined : detail.contractId
        ? () => onDestination("contract", detail.contractId!)
        : customerConfirmed ? (upload = false) => {
          setContractTemplate(upload ? "upload" : "company");
          setTemplateSource("local");
          setError("");
          setContractOpen(true);
        } : undefined,
      order: !readOnly && customerConfirmed ? () => {
        setError("");
        setOrderOpen(true);
      } : undefined
    });
    return () => onActions();
  }, [detail, busy, readOnly, allowSimulation, demonstration, customerConfirmed, canUseContract]);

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

  function saveVersion(action: () => Promise<QuoteVersion>, message = "") {
    void update(action, saved => {
      setDetail(saved);
      onChanged(saved);
      setStatus(message);
      feedbackId.current = null;
      setFollowupOpen(false);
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
    if (!detail || !showFollowup || ownerOnly || busy) return;
    if (simulateOnly) {
      setFollowupOpen(false);
      onSimulateDispatch();
      return;
    }
    if (!outcome || (demonstration && !detail.dispatch)) return;
    const fields = new FormData(event.currentTarget);
    const channel = String(fields.get("channel") ?? "") as QuoteDispatch["channel"];
    if (needsActualDispatch && !actualChannels.some(item => item.value === channel)) {
      setError(trialPrefix ? "请选择模拟发出渠道。" : "请选择实际发出渠道。");
      return;
    }
    const actualDispatch = needsActualDispatch ? {
      occurredAt: quoteInputTime(String(fields.get("occurredAt"))),
      recipient: String(fields.get("recipient") ?? "").trim(), channel,
    } : undefined;
    if (dispatchOnly) {
      if (actualDispatch) saveVersion(() => registerQuoteDispatch(version.id, actualDispatch));
      return;
    }
    const note = String(fields.get("note") ?? "").trim();
    const reason = String(fields.get("reason") ?? "");
    if (!note && !reason) {
      setError("请填写客户反馈。");
      return;
    }
    const next = String(fields.get("nextAt") ?? "");
    const line = String(fields.get("lineId") ?? "");
    feedbackId.current ??= crypto.randomUUID();
    const payload = {
      id: feedbackId.current, previousId: detail.nextFollowup?.id ?? null,
      outcome: outcome as QuoteFollowup["outcome"],
      note, reason,
      lineId: line === "all" || !line ? null : line,
      nextAt: next ? quoteInputTime(next) : null,
    };
    saveVersion(async () => {
      if (!demonstration) return saveQuoteFollowup(version.id, { ...payload, actualDispatch });
      const entry = { ...payload, recordedAt: new Date().toISOString() };
      return saveSimulation({
        ...detail, followups: [entry, ...detail.followups], nextFollowup: entry,
        versionOutcome: entry.outcome === "won" || entry.outcome === "lost" ? entry.outcome : detail.versionOutcome
      });
    }, outcome === "won" ? "" : restoreOutcome ? "已恢复跟进。" : "客户反馈已登记。");
  }

  function generateContract(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerConfirmed || !canUseContract) return;
    const selected = new FormData(event.currentTarget).get("customerTemplate");
    void update(async () => {
      if (contractTemplate === "company") return generateQuoteContract(version.id, { template: "company" });
      if (contractTemplate === "customer" && templateSource !== "local") {
        return generateQuoteContract(version.id, { template: "customer", customerTemplateId: templateSource });
      }
      return generateQuoteContract(version.id, { template: "customer", customerTemplate: selected instanceof File && /\.pdf$/i.test(selected.name)
        ? await readContractPdf(selected) : await readTemplateFile(selected) });
    }, saved => {
      setDetail(saved);
      onChanged(saved);
      setContractOpen(false);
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
      confirmedOn: quoteInputTime(String(values.get("confirmedOn"))),
      due: String(values.get("due") ?? ""),
      quantities,
    }), order => onDestination("order", order.id));
  }

  return <>
    {!detail && <div className="quote-flow-message">
      <p role={loadError ? "alert" : undefined}>{loadError || <TimedLoad compact label="正在读取报价版本" />}</p>
      {loadError && <Button size="sm" variant="secondary" onClick={() => retry(value => value + 1)}>重新读取</Button>}
    </div>}
    {detail && <QuoteSelectionScreen key={detail.id} mountContract={mountContract} canRevise={!readOnly && !previewRecord && !orderLinked} approved={detail} orderLinked={orderLinked} onSelectionControls={onSelectionControls} readOnly initialLine={detail.lines[0].lineId}
      formatAmount={formatAmount} discountScope={"approved-" + detail.id}
      flowHistory={<QuoteHistory detail={detail} preview={Boolean(previewRecord)} busy={busy}
        ownerOnly={ownerOnly} onFollowup={showFollowup ? () => {
            setError("");
            setOutcome(restoreOutcome || (needsActualDispatch ? "dispatch" : ""));
            setFollowupOpen(true);
          } : undefined} />}
      onChanged={() => {}} onLine={() => {}} />}
    <p className={status || error && !followupOpen && !orderOpen && !contractOpen ? "quote-flow-message" : "sr-only"} role="status">
      {error && !followupOpen && !orderOpen && !contractOpen ? error : status}
    </p>
    {detail && <Dialog open={followupOpen} onOpenChange={open => { if (!busy) setFollowupOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title={restoreOutcome ? "恢复跟进" : "报价跟进"}
        description={detail.code + " · " + detail.version + (demonstration ? " · 本地演示" : "")}>
        <form className="quote-flow-form" onSubmit={followup}>
          {simulateOnly ? <p className="quote-flow-empty">通过企业微信模拟发出这版报价单，记录仅保存在当前浏览器会话中。</p> : <>
            <Select label="跟进事项" name="outcome" placeholder="选择客户反馈" value={outcome}
              options={feedbackOptions} disabled={busy}
              onValueChange={value => { setOutcome(value); setError(""); }} />
            {needsActualDispatch && <>
              <p className="quote-flow-empty">{trialPrefix ? "仅作模拟登记。请使用虚构收件人，无需联系客户。" : "请补充这版报价的实际发出信息。"}</p>
              <div className="quote-flow-fields">
                <label className="quote-flow-field">{trialPrefix ? "模拟发出时间（北京时间）" : "实际发出时间（北京时间）"}
                  <input name="occurredAt" type="datetime-local" step="1" required disabled={busy} />
                </label>
                <Select label={trialPrefix ? "模拟发出渠道" : "实际发出渠道"} name="channel" placeholder="选择渠道" options={actualChannels} disabled={busy} />
              </div>
              <label className="quote-flow-field">{trialPrefix ? "模拟收件人" : "实际收件人"}
                <input name="recipient" required maxLength={200} disabled={busy} />
              </label>
            </>}
            {!dispatchOnly && <>
              {wholeQuote ? <span className="quote-flow-field">关联明细<strong>整版报价</strong></span> :
                <Select label="关联明细" name="lineId" defaultValue="all" disabled={busy}
                  options={[{ value: "all", label: "整版报价" }, ...detail.lines.map(line => ({ value: line.lineId, label: line.name }))]} />}
              <label className="quote-flow-field">
                {restoreOutcome ? "恢复原因" : "沟通记录"}
                <textarea name="note" required={outcome !== "hold" && outcome !== "lost"} rows={3} maxLength={1950} disabled={busy} />
              </label>
              {(outcome === "lost" || outcome === "hold") && <label className="quote-flow-field">
                {outcome === "lost" ? "输单原因" : "搁置原因"}
                <select name="reason" required disabled={busy}><option value="">请选择</option>
                  {(outcome === "lost" ? ["价格偏高", "交期不满足", "技术不符", "竞品低价", "客户预算取消", "无回应", "其他"]
                    : ["价格", "交期", "技术不符", "竞争对手", "无预算", "联系不上"]).map(value => <option key={value}>{value}</option>)}
                </select>
              </label>}
              {!wholeQuote && <label className="quote-flow-field">
                下次跟进时间（北京时间）
                <input type="datetime-local" name="nextAt" defaultValue={detail.nextFollowup?.nextAt ? quoteTimeInput(detail.nextFollowup.nextAt) : ""}
                  disabled={busy} />
              </label>}
            </>}
          </>}
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setFollowupOpen(false)}>取消</Button>
            <Button type="submit" variant="primary" disabled={busy || (!simulateOnly && !outcome)}>
              {busy ? "正在保存…" : simulateOnly ? "模拟发出报价" : dispatchOnly ? "登记发出"
                : outcome === "won" ? "登记客户确认" : restoreOutcome ? "恢复跟进" : "保存反馈"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
    {detail && <Dialog open={contractOpen} onOpenChange={open => { if (!pending.current) setContractOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title={contractTemplate === "upload" ? "上传合同" : "生成合同"}
        closeLabel={contractTemplate === "upload" ? "关闭上传合同" : "关闭生成合同"} description={detail.code + " · " + detail.version}>
        <form className="quote-flow-form" onSubmit={generateContract}>
          {contractTemplate !== "upload" && <Select label="合同模板" value={contractTemplate} disabled={busy}
            options={[{ value: "company", label: "公司模板" }, { value: "customer", label: "客户模板" }]}
            onValueChange={value => { setContractTemplate(value === "customer" ? "customer" : "company"); setError(""); }} />}
          {contractTemplate === "customer" && <>
            {archivedTemplates.templates.length > 0 && <Select label="客户模板来源" value={templateSource} disabled={busy}
              options={[{ value: "local", label: "上传本地模板" },
                ...archivedTemplates.templates.map(item => ({
                  value: item.id, label: item.name + " · " + formatQuoteTime(item.uploadedAt),
                }))]}
              onValueChange={value => { setTemplateSource(value); setError(""); }} />}
            {archivedTemplates.loading && <p className="quote-flow-empty" role="status">正在读取客户合同模板…</p>}
            {archivedTemplates.error && <p role="alert">{archivedTemplates.error}</p>}
          </>}
          {(contractTemplate === "upload" || (contractTemplate === "customer" && templateSource === "local")) &&
            <label className="quote-flow-field">
              {contractTemplate === "upload" ? "合同文件" : "客户模板原件"}
              <input type="file" name="customerTemplate" accept={customerTemplateAccept} required disabled={busy} />
              <span className="quote-flow-empty">支持 DOCX、XLSX 或 PDF，限 10 MB</span>
            </label>}
          {contractTemplate === "company" && <p className="quote-flow-empty">使用京能通用销售合同模板，按本版报价生成合同草稿。</p>}
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setContractOpen(false)}>取消</Button>
            <Button type="submit" variant="primary" loading={busy}>{contractTemplate === "upload" ? "确认上传" : contractTemplate === "customer" ? "使用客户合同" : "生成合同草稿"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
    {detail && <Dialog open={orderOpen} onOpenChange={open => { if (!busy) setOrderOpen(open); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title="生成销售订单"
        description={detail.code + " · " + detail.version + "。确认转单后，系统自动生成订单编号。"}>
        <form className="quote-flow-form" onSubmit={convertOrder}>
          <div className="quote-flow-fields">
            <label className="quote-flow-field">订单确认时间（北京时间）
              <input name="confirmedOn" type="datetime-local" step="1" required disabled={busy} />
            </label>
            <label className="quote-flow-field">交货日期
              <input name="due" type="date" required disabled={busy} />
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
