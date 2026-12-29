import { useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { useCustomers } from "./customers-api";
import { progressOrderTypes } from "./order-ledger/data";
import { explain, startDirectSelection, type SelectionDoc } from "./selection-api";
import "./order-business-actions.css";

type Options = {
  kind: "contract" | "order";
  alternate: () => void;
  created: (doc: SelectionDoc) => void;
  drafts: { id: string; label: string; href: string }[];
};

function DirectEntry({ options, close }: { options: Options; close: () => void }) {
  const { items, loaded, error: loadError, reload } = useCustomers(true);
  const [requestId] = useState(() => crypto.randomUUID());
  const [customerId, setCustomerId] = useState("");
  const [orderType, setOrderType] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const contract = options.kind === "contract";
  const title = contract ? "新建合同" : "新建订单";
  const choices = items.filter(item => !item.paused && (!item.pendingOwner || item.canOrderPending) && !item.poolTeam)
    .map(item => ({ value: item.id, label: item.name, keywords: [item.code, item.alias || ""] }));
  const ready = loaded && choices.some(item => item.value === customerId) && !!orderType;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !ready) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const doc = await startDirectSelection(requestId, options.kind, customerId, orderType);
      close();
      options.created(doc);
    } catch (cause) {
      setError(explain(cause));
      locked.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={value => { if (!value && !locked.current) close(); }}>
    <DialogContent title={title} closeLabel={"关闭" + title} className="arc-workbench-theme business-action-dialog"
      id={contract ? "contract-create-dialog" : "order-create-dialog"}>
      <form onSubmit={submit} className="direct-entry">
        <Combobox label="客户" placeholder={loaded ? "搜索或选择客户" : "正在读取客户…"}
          value={customerId} options={choices} disabled={!loaded || busy} emptyMessage="没有匹配的客户"
          onValueChange={value => { setCustomerId(value); setError(""); }} />
        {loadError && <div role="alert">{loadError} <button type="button" onClick={() => void reload()}>重新读取</button></div>}
        <label className="quote-pick-contact">订单类型
          <select required value={orderType} disabled={busy} onChange={event => { setOrderType(event.target.value); setError(""); }}>
            <option value="" disabled>选择订单类型</option>
            {progressOrderTypes.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        {options.drafts.length > 0 && <details><summary>继续选型（{options.drafts.length}）</summary>
          {options.drafts.map(item => <a key={item.id} href={item.href}>{item.label}</a>)}
        </details>}
        <div className="quick-quote-actions">
          <button type="button" className="customer-text-button" disabled={busy} onClick={() => { close(); options.alternate(); }}>
            {contract ? "选择已有订单生成合同" : "从已确认报价转单"}
          </button>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!ready}>确定</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

export function openDirectEntry(host: HTMLElement, options: Options) {
  const root = createRoot(host);
  root.render(<DirectEntry options={options} close={() => root.unmount()} />);
}
