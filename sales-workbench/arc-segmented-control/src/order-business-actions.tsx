import { contractCode } from "./contract-code";
import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight, FilePlus2, Files, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { useSalesError } from "./sales-error";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { useCustomers } from "./customers-api";
import { progressOrderTypes } from "./order-ledger/data";
import "./order-business-actions.css";

type DirectContract = { id: string; customer: string; project: string; origin: "direct" };
function CreationSteps({ contract = false }: { contract?: boolean }) {
  return <div className="quote-status-strip creation-steps">
    <ol aria-label="环节行">
      {contract && <li aria-current="step">合同单</li>}
      <li aria-current={contract ? undefined : "step"}>订单</li>
    </ol>
  </div>;
}

type Options = { opener: HTMLElement | null; created: (record: DirectContract) => void; merge: () => void };

const blankLine = (key: number) => ({ key, name: "", specification: "", quantity: "1", unit: "台", price: "", note: "" });
const cents = (value: string) => Math.round(Number(value) * 100);

type EntryLine = ReturnType<typeof blankLine>;
const lineAmount = (line: EntryLine) => cents(line.price) * Number(line.quantity);
const linePayload = (row: EntryLine) => ({
  name: row.name, specification: row.specification, quantity: Number(row.quantity),
  unit: row.unit, unitPriceCents: cents(row.price), note: row.note,
});

function DocumentLines({ lines, change, heading }: {
  lines: EntryLine[]; change: (lines: EntryLine[]) => void; heading: string;
}) {
  const next = useRef(1);
  const set = (key: number, field: Exclude<keyof EntryLine, "key">, value: string) =>
    change(lines.map(row => row.key === key ? { ...row, [field]: value } : row));
  return <>
    <div className="contract-items-heading"><strong>{heading}</strong>
      <button type="button" className="button" disabled={lines.length >= 100}
        onClick={() => change([...lines, blankLine(++next.current)])}><Plus size={15} />添加产品</button>
    </div>
    {lines.map((row, index) => <div className="contract-entry-line" key={row.key}>
      <div className="contract-item">
        <label className="field"><span>产品名称</span>
          <input required value={row.name} maxLength={200} onChange={event => set(row.key, "name", event.target.value)} /></label>
        <label className="field"><span>规格型号</span>
          <input value={row.specification} maxLength={300} onChange={event => set(row.key, "specification", event.target.value)} /></label>
        <label className="field"><span>数量</span>
          <input required type="number" min="1" max="1000000" value={row.quantity} onChange={event => set(row.key, "quantity", event.target.value)} /></label>
        <label className="field"><span>单位</span>
          <input required maxLength={20} value={row.unit} onChange={event => set(row.key, "unit", event.target.value)} /></label>
        <label className="field"><span>含税单价（元）</span>
          <input required type="number" min="0" step="0.01" value={row.price} onChange={event => set(row.key, "price", event.target.value)} /></label>
        <button type="button" className="button icon-button" disabled={lines.length === 1} aria-label={"移除第 " + (index + 1) + " 项"}
          onClick={() => change(lines.filter(item => item.key !== row.key))}><Trash2 size={15} /></button>
      </div>
      <div className="contract-entry-line-summary">
        <label className="field"><span>备注</span>
          <input value={row.note} maxLength={1000} onChange={event => set(row.key, "note", event.target.value)} /></label>
        <label className="field"><span>金额（元）</span>
          <input readOnly value={(lineAmount(row) / 100).toFixed(2)} /></label>
      </div>
    </div>)}
  </>;
}

function DirectContractForm({ created, close, busy, setBusy, customerInput }: Options & {
  close: () => void; busy: boolean; setBusy: (busy: boolean) => void; customerInput: Ref<HTMLInputElement>;
}) {
  const { items } = useCustomers(true);
  const [error, setError] = useSalesError();
  const [lines, setLines] = useState(() => [blankLine(1)]);
  const [requestId] = useState(() => crypto.randomUUID());
  const [number, setNumber] = useState("");
  const [numberError, setNumberError] = useSalesError();
  const [numberAttempt, setNumberAttempt] = useState(0);
  const saving = useRef(false);
  const total = lines.reduce((sum, line) => sum + lineAmount(line), 0);

  useEffect(() => {
    const controller = new AbortController();
    setNumberError("");
    async function loadNumber() {
      try {
        const response = await fetch("/api/contracts/direct-number", {
          method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
          body: JSON.stringify({ requestId }), signal: controller.signal
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || typeof result?.number !== "string" || !result.number) {
          throw new Error(result?.error || "暂时无法获取合同编号。");
        }
        if (!controller.signal.aborted) setNumber(result.number);
      } catch (problem) {
        if (!controller.signal.aborted) setNumberError(problem instanceof Error ? problem.message : "暂时无法获取合同编号。");
      }
    }
    void loadNumber();
    return () => controller.abort();
  }, [requestId, numberAttempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !number) return;
    const form = new FormData(event.currentTarget);
    const amountCents = total;
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 99999999999999) {
      setError("请核对合同金额，合计金额须大于零。");
      return;
    }
    const customer = String(form.get("customer") || "").trim();
    const matches = items.filter(entry => entry.name === customer);
    const body = {
      requestId,
      customer, ...(matches.length === 1 ? { customerId: matches[0].id } : {}),
      orderDue: form.get("orderDue"), terms: form.get("terms"), amountCents,
      clauseTerms: Object.fromEntries(["quality", "delivery", "acceptance", "payment"].map(key => [key, form.get(key)])),
      lines: lines.map(linePayload),
    };
    saving.current = true;
    setBusy(true);
    setError("");
    let saved: DirectContract;
    try {
      const response = await fetch("/api/contracts", {
        method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
        body: JSON.stringify(body)
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.contract?.id !== number) {
        setError(result?.error || "合同未能保存，请刷新合同资料后核对。");
        return;
      }
      saved = result.contract;
    } catch {
      setError("连接中断，可再次提交。系统会沿用当前合同编号。");
      return;
    } finally {
      saving.current = false;
      setBusy(false);
    }
    close();
    created(saved);
  }

  return <form onSubmit={submit}>
    <fieldset className="contract-form-fields" disabled={busy}>
      <div className="contract-fields">
        <label className="field"><span>需方</span>
          <input ref={customerInput} required name="customer" maxLength={200} list="direct-customers" placeholder="选择或填写需方名称" /></label>
        <datalist id="direct-customers">{items.map(c => <option key={c.id} value={c.name}>{c.code}</option>)}</datalist>
        <label className="field"><span>供方</span><input readOnly value="浙江京能电力设备有限公司" /></label>
        <label className="field"><span>合同编号</span>
          <input readOnly value={contractCode(number)} placeholder={numberError ? "获取编号失败" : "正在生成合同编号"} /></label>
        <label className="field"><span>交货日期</span><input name="orderDue" type="date" required /></label>
      </div>
      <DocumentLines lines={lines} change={setLines} heading="产品明细" />
      <label className="field"><span>合同金额（元） · 明细合计</span>
        <input readOnly inputMode="decimal" value={(total / 100).toFixed(2)} /></label>
      <div className="contract-fields">
        <label className="field"><span>质量标准</span><textarea name="quality" maxLength={500} rows={2} /></label>
        <label className="field"><span>交货方式</span><textarea name="delivery" maxLength={500} rows={2} /></label>
        <label className="field"><span>验收办法</span><textarea name="acceptance" maxLength={500} rows={2} /></label>
        <label className="field"><span>结算方式</span><textarea name="payment" maxLength={500} rows={2} /></label>
      </div>
      <label className="field"><span>补充合同条款</span><textarea name="terms" maxLength={4000} rows={3} /></label>
    </fieldset>
    {numberError && <p role="alert">{numberError} <Button type="button" size="sm" onClick={() => setNumberAttempt(attempt => attempt + 1)}>重新获取</Button></p>}
    {error && <p role="alert">{error}</p>}
    <footer className="quick-quote-actions contract-create-actions">
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" variant="primary" size="sm" disabled={!number} loading={busy}>提交审核</Button>
    </footer>
  </form>;
}

function ContractAction({ options, openRequest }: {
  options: Options;
  openRequest?: number;
}) {
  const customerInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [direct, setDirect] = useState(false);
  const [busy, setBusy] = useState(false);
  const openMerge = useRef(false);
  const handledRequest = useRef(0);
  useEffect(() => {
    if (openRequest === undefined || handledRequest.current === openRequest || busy) return;
    handledRequest.current = openRequest;
    setDirect(false);
    setOpen(true);
  }, [busy, openRequest]);
  const openDialog = (value: boolean) => {
    if (busy) return;
    if (value) setDirect(false);
    setOpen(value);
  };
  const dialogId = "contract-create-dialog";
  return <Dialog open={open} onOpenChange={openDialog}>
    <DialogContent id={dialogId} data-kind="order-contracts" data-mode={direct ? "direct" : "choice"}
      className="arc-workbench-theme business-action-dialog"
      title={direct ? "新建机柜购销合同" : "新建合同"} closeLabel="关闭新建合同" aria-describedby={undefined}
      onCloseAutoFocus={event => {
        event.preventDefault();
        options.opener?.focus({ preventScroll: true });
        if (openMerge.current) {
          openMerge.current = false;
          options.merge();
        }
      }}>
      <CreationSteps contract />
      {direct ? <DirectContractForm {...options} customerInput={customerInput} close={() => setOpen(false)}
        busy={busy} setBusy={setBusy} /> : <div className="contract-create-choices">
        <button type="button" className="contract-create-choice" aria-labelledby="contract-direct-label"
          aria-describedby="contract-direct-help" onClick={() => {
            setDirect(true);
            requestAnimationFrame(() => customerInput.current?.focus());
          }}>
          <span className="contract-choice-icon"><FilePlus2 size={20} strokeWidth={1.8} aria-hidden="true"/></span>
          <span className="contract-choice-copy">
            <strong id="contract-direct-label">按机柜购销合同模板填写</strong>
            <span id="contract-direct-help">在合同详情核验签章和账款后，由商务生成销售订单。</span>
          </span>
          <ChevronRight className="contract-choice-arrow" size={16} aria-hidden="true"/>
        </button>
        <button type="button" className="contract-create-choice" aria-labelledby="contract-merge-label"
          aria-describedby="contract-merge-help" onClick={() => {
            openMerge.current = true;
            setOpen(false);
          }}>
          <span className="contract-choice-icon"><Files size={20} strokeWidth={1.8} aria-hidden="true"/></span>
          <span className="contract-choice-copy">
            <strong id="contract-merge-label">选择已有订单生成合同</strong>
            <span id="contract-merge-help">将同一签约客户的未关联合同订单合并成一份合同。</span>
          </span>
          <ChevronRight className="contract-choice-arrow" size={16} aria-hidden="true"/>
        </button>
      </div>}
    </DialogContent>
  </Dialog>;
}

function DirectOrderEntry({ close, created }: { close: () => void; created: (id: string) => void }) {
  const { items } = useCustomers(true);
  const [requestId] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState(() => [blankLine(1)]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useSalesError();
  const locked = useRef(false);
  const total = lines.reduce((sum, row) => sum + lineAmount(row), 0);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    if (!Number.isSafeInteger(total) || total <= 0 || total > 99999999999999) {
      setError("请核对订货金额，订单合计须大于零。");
      return;
    }
    const form = new FormData(event.currentTarget);
    const customer = String(form.get("customer") || "").trim();
    const matches = items.filter(entry => entry.name === customer);
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/quote-flow/orders/direct", {
        method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
        body: JSON.stringify({
          requestId, customer, ...(matches.length === 1 ? { customerId: matches[0].id } : {}),
          type: form.get("type"), due: form.get("due"), notes: form.get("notes"), lines: lines.map(linePayload),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.id !== "string") {
        setError(result?.error || "订单未保存，请检查后重试。");
        return;
      }
      created(result.id);
      close();
    } catch {
      setError("连接中断。可再次提交，系统会核对是否已保存。");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !locked.current) close(); }}>
    <DialogContent title="直接下单" closeLabel="关闭直接下单" className="arc-workbench-theme business-action-dialog">
      <CreationSteps />
      <form onSubmit={submit}>
        <fieldset className="contract-form-fields" disabled={busy}>
          <div className="contract-fields">
            <label className="field"><span>客户</span>
              <input required name="customer" maxLength={200} list="direct-order-customers" placeholder="选择或填写客户名称" /></label>
            <datalist id="direct-order-customers">{items.map(entry => <option key={entry.id} value={entry.name}>{entry.code}</option>)}</datalist>
            <label className="field"><span>订单类型</span>
              <select required name="type" aria-label="订单类型" defaultValue="">
                <option value="" disabled>选择订单类型</option>
                {progressOrderTypes.map(type => <option key={type} value={type}>{type}</option>)}
              </select></label>
            <label className="field"><span>交货日期</span><input name="due" type="date" /></label>
          </div>
          <DocumentLines lines={lines} change={setLines} heading="订货明细" />
          <label className="field"><span>订单金额（元）</span><input readOnly value={(total / 100).toFixed(2)} /></label>
          <label className="field"><span>订单备注</span><textarea name="notes" maxLength={3000} rows={2} /></label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer className="quick-quote-actions contract-create-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" variant="primary" loading={busy}>生成销售订单</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

export function openDirectOrderEntry(host: HTMLElement, created: (id: string) => void) {
  const root = createRoot(host);
  root.render(<DirectOrderEntry created={created} close={() => root.unmount()} />);
}

export function mountBusinessAction(host: HTMLElement) {
  const root = createRoot(host);
  let options: Options | null = null;
  let serial = 0;
  let openRequest: number | undefined;

  function update() {
    root.render(options ? <ContractAction options={options} openRequest={openRequest} /> : null);
  }

  function render(next: Options | null) {
    options = next;
    if (!next) openRequest = undefined;
    update();
  }

  return Object.assign(render, {
    openContract() {
      if (!options) return;
      openRequest = ++serial;
      update();
    },
  });
}
