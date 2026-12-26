import { useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "lucide-react";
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
  if (name === null) return <button type="button" className="quote-new-line" disabled={disabled}
    onClick={() => { key.current = crypto.randomUUID(); setName(""); }}>
    <Plus size={15} aria-hidden="true"/>新增明细
  </button>;
  function cancel() {
    if (saving.current) return;
    setName(null);
    setError("");
  }
  return <form className="quote-new-line-form" aria-label="新增明细" onSubmit={async event => {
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

export function QuoteProductDetails({ busy, onAdd, onCopy, onDelete, deleteReason, ...details }: Props) {
  const { lines, products } = details;
  const index = lines.findIndex(line => line.id === products?.selected);
  const selected = lines[index];
  const tools = selected && onAdd && (onCopy || onDelete || products?.onMove) &&
    <div className="quote-product-tools" role="group" aria-label="明细操作">
      {products?.onMove && lines.length > 1 && <>
        <button className="button" type="button" aria-label="上移产品" title="上移产品" disabled={busy || index === 0}
          onClick={() => products.onMove?.(selected.id, index - 1)}><ArrowUp size={15}/></button>
        <button className="button" type="button" aria-label="下移产品" title="下移产品" disabled={busy || index === lines.length - 1}
          onClick={() => products.onMove?.(selected.id, index + 1)}><ArrowDown size={15}/></button>
      </>}
      {onCopy && <button className="button" type="button" aria-label="复制产品" title={"复制「" + selected.name + "」"}
        disabled={busy} onClick={onCopy}><Copy size={15}/></button>}
      {onDelete && <button className="button quote-product-delete" type="button" aria-label="删除产品"
        title={deleteReason || "删除「" + selected.name + "」"} disabled={busy || !!deleteReason}
        onClick={onDelete}><Trash2 size={15}/></button>}
    </div>;
  const footer = onAdd && lines.length > 0 && <NewDetail disabled={busy} onAdd={onAdd}/>;
  return <QuoteDetailTabs {...details} overview={{ actions: tools, footer }}/>;
}

export function mountQuoteProductDetails(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  const setBusy = (busy: boolean) => root.render(<QuoteProductDetails {...props} busy={busy}/>);
  setBusy(false);
  return { setBusy, dispose: () => root.unmount() };
}
