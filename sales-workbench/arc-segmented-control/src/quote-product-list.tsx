import { useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "lucide-react";
import { QuoteDetailTabs } from "./quote-detail-tabs";
import { QuoteProductEntry } from "./quote-product-editors";
import type { NewQuoteProduct } from "./selection-api";

type Props = ComponentProps<typeof QuoteDetailTabs> & {
  busy?: boolean;
  onAdd?: (product: NewQuoteProduct) => Promise<void>;
  onCopy?: () => void;
  onDelete?: () => void;
  deleteReason?: string;
};

export function QuoteProductDetails({ busy, onAdd, onCopy, onDelete, deleteReason, ...details }: Props) {
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const { lines, products } = details;
  const index = lines.findIndex(line => line.id === products?.selected);
  const selected = lines[index];
  const pending = busy || adding;
  const tools = onAdd && <div className="quote-product-controls">
    <div className="quote-product-tools" role="group" aria-label="产品操作">
      <span>{lines.length} 项</span>
      {selected && products?.onMove && lines.length > 1 && <>
        <button className="button" type="button" aria-label="上移产品" title="上移产品" disabled={pending || index === 0}
          onClick={() => products.onMove?.(selected.id, index - 1)}><ArrowUp size={15}/></button>
        <button className="button" type="button" aria-label="下移产品" title="下移产品" disabled={pending || index === lines.length - 1}
          onClick={() => products.onMove?.(selected.id, index + 1)}><ArrowDown size={15}/></button>
      </>}
      {selected && onCopy && <button className="button" type="button" aria-label="复制产品" title={"复制「" + selected.name + "」"}
        disabled={pending} onClick={onCopy}><Copy size={15}/></button>}
      {selected && onDelete && <button className="button quote-product-delete" type="button" aria-label="删除产品"
        title={deleteReason || "删除「" + selected.name + "」"} disabled={pending || !!deleteReason}
        onClick={onDelete}><Trash2 size={15}/></button>}
      <button ref={add} type="button" className="button quote-product-add" disabled={busy} aria-expanded={adding}
        onClick={() => setAdding(!adding)}><Plus size={15} aria-hidden="true"/>添加产品</button>
    </div>
    <QuoteProductEntry open={adding} disabled={busy} onSave={onAdd} onClose={() => {
      setAdding(false);
      requestAnimationFrame(() => add.current?.focus({ preventScroll: true }));
    }}/>
  </div>;
  return <QuoteDetailTabs {...details} productTools={tools}/>;
}

export function mountQuoteProductDetails(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  const setBusy = (busy: boolean) => root.render(<QuoteProductDetails {...props} busy={busy}/>);
  setBusy(false);
  return { setBusy, dispose: () => root.unmount() };
}
