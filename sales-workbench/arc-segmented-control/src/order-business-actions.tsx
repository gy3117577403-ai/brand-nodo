import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight, FilePlus2, Files, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { useCustomers } from "./customers-api";
import "./order-business-actions.css";

type DirectContract = { id: string; customer: string; project: string; origin: "direct" };
type Options = { today: string; opener: HTMLElement | null; created: (record: DirectContract) => void; merge: () => void };

const blankLine = (key: number) => ({ key, name: "", specification: "", quantity: "1", unit: "台", price: "" });
const cents = (value: string) => Math.round(Number(value) * 100);

function DirectContractForm({ today, created, close, busy, setBusy, customerInput }: Options & {
  close: () => void; busy: boolean; setBusy: (busy: boolean) => void; customerInput: Ref<HTMLInputElement>;
}) {
  const { items } = useCustomers(true);
  const [error, setError] = useState("");
  const [lines, setLines] = useState(() => [blankLine(1)]);
  const [number] = useState(() => "HT-" + today.replaceAll("-", "") + "-" + crypto.randomUUID().slice(0, 8).toUpperCase());
  const next = useRef(1);
  const saving = useRef(false);
  const total = lines.reduce((sum, line) => sum + cents(line.price) * Number(line.quantity), 0);
  const update = (key: number, field: string, value: string) =>
    setLines(all => all.map(row => row.key === key ? {...row, [field]: value} : row));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const form = new FormData(event.currentTarget);
    const amountCents = total;
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 99999999999999) {
      setError("请核对合同金额，合计金额须大于零。");
      return;
    }
    const customer = String(form.get("customer") || "").trim();
    const matches = items.filter(entry => entry.name === customer);
    const body = {
      id: String(form.get("id") || "").trim() || number,
      customer, ...(matches.length === 1 ? { customerId: matches[0].id } : {}),
      project: form.get("project"), signedOn: form.get("signedOn"), orderDue: form.get("orderDue"),
      terms: form.get("terms"), amountCents,
      lines: lines.map(row => ({name: row.name, specification: row.specification, quantity: Number(row.quantity),
        unit: row.unit, unitPriceCents: cents(row.price)}))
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
      if (!response.ok || result?.contract?.id !== body.id) {
        setError(result?.error || "合同未能保存，请刷新合同资料后核对。");
        return;
      }
      saved = result.contract;
    } catch {
      setError("连接中断，请先核对合同编号是否已入账。");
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
        <label className="field"><span>客户</span>
          <input ref={customerInput} required name="customer" maxLength={200} list="direct-customers" placeholder="选择或填写客户名称" /></label>
        <datalist id="direct-customers">{items.map(c => <option key={c.id} value={c.name}>{c.code}</option>)}</datalist>
        <label className="field"><span>合同项目</span><input name="project" required maxLength={300} placeholder="例如：装配线电控柜扩建" /></label>
        <label className="field"><span>合同编号</span><input name="id" maxLength={100} defaultValue={number} /></label>
        <label className="field"><span>签订日期（选填）</span><input name="signedOn" type="date" max={today} /></label>
        <label className="field"><span>承诺交期</span><input name="orderDue" type="date" required /></label>
      </div>
      <div className="contract-items-heading"><strong>合同明细</strong>
        <button type="button" className="button" disabled={lines.length >= 100}
          onClick={() => setLines([...lines, blankLine(++next.current)])}><Plus size={15} />添加产品</button>
      </div>
      {lines.map((row, index) => <div className="contract-item" key={row.key}>
        <label className="field"><span>产品名称</span>
          <input required value={row.name} maxLength={200} onChange={e => update(row.key, "name", e.target.value)} /></label>
        <label className="field"><span>规格型号</span>
          <input value={row.specification} maxLength={300} onChange={e => update(row.key, "specification", e.target.value)} /></label>
        <label className="field"><span>数量</span>
          <input required type="number" min="1" max="1000000" value={row.quantity} onChange={e => update(row.key, "quantity", e.target.value)} /></label>
        <label className="field"><span>单位</span>
          <input required maxLength={20} value={row.unit} onChange={e => update(row.key, "unit", e.target.value)} /></label>
        <label className="field"><span>含税单价（元）</span>
          <input required type="number" min="0" step="0.01" value={row.price} onChange={e => update(row.key, "price", e.target.value)} /></label>
        <button type="button" className="button icon-button" disabled={lines.length===1} aria-label={"移除第 " + (index+1) + " 项"}
          onClick={() => setLines(lines.filter(item => item.key !== row.key))}><Trash2 size={15} /></button>
      </div>)}
      <label className="field"><span>合同金额（元） · 明细合计</span>
        <input readOnly inputMode="decimal" value={(total / 100).toFixed(2)} /></label>
      <label className="field"><span>合同条款（选填）</span>
        <textarea name="terms" maxLength={4000} rows={3} placeholder="填写交付要求、验收标准等" /></label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer className="quick-quote-actions contract-create-actions">
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" variant="primary" size="sm" loading={busy}>提交审核</Button>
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
      title={direct ? "直签并生成销售订单" : "新建合同"} closeLabel="关闭新建合同" aria-describedby={undefined}
      onCloseAutoFocus={event => {
        event.preventDefault();
        options.opener?.focus({ preventScroll: true });
        if (openMerge.current) {
          openMerge.current = false;
          options.merge();
        }
      }}>
      {direct ? <DirectContractForm {...options} customerInput={customerInput} close={() => setOpen(false)}
        busy={busy} setBusy={setBusy} /> : <div className="contract-create-choices">
        <button type="button" className="contract-create-choice" aria-labelledby="contract-direct-label"
          aria-describedby="contract-direct-help" onClick={() => {
            setDirect(true);
            requestAnimationFrame(() => customerInput.current?.focus());
          }}>
          <span className="contract-choice-icon"><FilePlus2 size={20} strokeWidth={1.8} aria-hidden="true"/></span>
          <span className="contract-choice-copy">
            <strong id="contract-direct-label">直签并生成销售订单</strong>
            <span id="contract-direct-help">填写合同明细，审核通过后自动生成一张订单。</span>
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
