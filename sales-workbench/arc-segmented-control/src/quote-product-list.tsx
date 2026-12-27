import { useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Copy, Plus, Trash2 } from "lucide-react";
import { QuoteDetailTabs } from "./quote-detail-tabs";
import { explain, type NewQuoteProduct } from "./selection-api";

type Props = ComponentProps<typeof QuoteDetailTabs> & {
  busy?: boolean;
  onAdd?: (product: NewQuoteProduct) => Promise<void>;
  onCopy?: () => void;
  onDelete?: () => void;
  deleteReason?: string;
};

function NewDetail({ disabled, onAdd }: { disabled?: boolean; onAdd: NonNullable<Props["onAdd"]> }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const key = useRef("");
  const saving = useRef(false);
  if (name === null) return <button type="button" className="button quote-product-add" disabled={disabled}
    aria-label="添加产品" title="添加产品"
    onClick={() => { key.current = crypto.randomUUID(); setName(""); }}>
    <Plus size={15} aria-hidden="true"/>
  </button>;
  function cancel() {
    if (saving.current) return;
    setName(null);
    setError("");
  }
  return <form className="quote-new-line-form" aria-label="添加产品" onSubmit={async event => {
    event.preventDefault();
    if (!name.trim() || disabled || saving.current) return;
    saving.current = true;
    try {
      await onAdd({ key: key.current, name: name.trim(), quantity: "1", unit: "件" });
      setName(null);
      setError("");
    } catch (cause) {
      setError(explain(cause));
    } finally {
      saving.current = false;
    }
  }}>
    <input autoFocus aria-label="产品名称" placeholder="产品名称" value={name} maxLength={200}
      onChange={event => { setName(event.target.value); setError(""); }} disabled={disabled}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); cancel(); } }}/>
    <button className="button" type="submit" disabled={disabled || !name.trim()}>确认</button>
    <button className="button" type="button" disabled={disabled} onClick={cancel}>取消</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}

export type ProductControls = Pick<Props, "busy" | "lines" | "products" | "onAdd" | "onCopy" | "onDelete" | "deleteReason">;

export function QuoteProductRail({ lines, products, busy, onAdd, onCopy, onDelete, deleteReason, statuses }:
  ProductControls & { statuses?: Record<string, string> }) {
  const current = products?.selected ?? lines[0]?.id;
  return <aside className="sel-product-rail" aria-label="产品">
    <header>
      <h2>产品</h2>
      <span>{lines.length} 项</span>
      {onAdd && <div className="quote-product-tools">
        <NewDetail disabled={busy} onAdd={onAdd}/>
        <button type="button" className="button" aria-label="复制产品" title="复制产品" disabled={busy || !onCopy} onClick={onCopy}>
          <Copy size={15}/>
        </button>
        <button type="button" className="button quote-product-delete" aria-label="删除产品" title={deleteReason || "删除产品"}
          disabled={busy || !onDelete || !!deleteReason} onClick={onDelete}><Trash2 size={15}/></button>
      </div>}
    </header>
    <div className="sel-product-list">
      {lines.map(item => <button key={item.id} type="button" aria-pressed={current === item.id}
        disabled={busy || !products} onClick={() => products?.onSelect(item.id)}>
        <strong>{item.name}</strong>
        <span>{item.quantity} {item.unit}{statuses?.[item.id] && " · " + statuses[item.id]}</span>
      </button>)}
    </div>
  </aside>;
}

export function QuoteProductDetails({ busy, onAdd, onCopy, onDelete, deleteReason, ...details }: Props) {
  return <QuoteDetailTabs {...details}/>;
}

export function mountQuoteProductDetails(host: HTMLElement, { railHost, ...props }: Props & { railHost?: HTMLElement }) {
  const root = createRoot(host);
  const setBusy = (busy: boolean) => root.render(<>
    {railHost && createPortal(<QuoteProductRail {...props} busy={busy}/>, railHost)}
    <QuoteProductDetails {...props} busy={busy}/>
  </>);
  setBusy(false);
  return { setBusy, dispose: () => root.unmount() };
}
