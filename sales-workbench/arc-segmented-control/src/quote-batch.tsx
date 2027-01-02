import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Layers3 } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import type { SelectionDoc, SelectionLine, RelatedQuote } from "./selection-api";

export function useBatchScope(doc: SelectionDoc | null | undefined, blocked: boolean, memory?: string) {
  const enabled = !!doc && !blocked && !doc.directFlow && !doc.hasOfficialVersion &&
    !doc.draftVersion && !doc.copiedVersionId && !doc.legacyAEQuote;
  const [choice, update] = useState<{ id: string; keys: string[] }>();
  const ready = useMemo(() => {
    const lines = doc?.lines ?? [];
    const hold = new Set(lines.filter(line => line.quoteDisposition ||
      (line.status !== "confirmed" && line.status !== "submitted")).map(source));
    return new Set(lines.filter(line => !hold.has(source(line))).map(line => line.key));
  }, [doc?.lines]);
  const saved = doc?.draftQuoteOutput?.batchLineKeys;
  // Restore UI selection only for the same owner, version, draft settings and line revisions.
  // Neither money nor customer details belong in this preference.
  const fingerprint = useMemo(() => JSON.stringify([doc?.draftQuoteOutput?.revision, saved,
    doc?.lines.map(row => [row.key, row.revision, row.status, row.quoteDisposition])]), [doc?.lines, saved, doc?.draftQuoteOutput?.revision]);
  const storage = enabled && memory ? memory + ":batch" : undefined;
  const remembered = useMemo<string[] | undefined>(() => {
    if (!storage) return;
    try {
      const data = JSON.parse(sessionStorage.getItem(storage) || "null");
      if (data?.fingerprint === fingerprint && Array.isArray(data.keys) && data.keys.every((key: string) => ready.has(key)))
        return data.keys;
    } catch { /* Storage may be disabled. */ }
  }, [storage, fingerprint, ready, choice]);
  const selected = choice && choice.id === doc?.id ? choice.keys : remembered ?? saved;
  const chosen = useMemo(() => {
    if (!enabled || !doc || !selected) return ready;
    const keys = new Set(selected);
    const roots = new Set(doc.lines.filter(line => keys.has(line.key)).map(source));
    return new Set(doc.lines.filter(line => ready.has(line.key) && roots.has(source(line))).map(line => line.key));
  }, [enabled, doc, ready, selected]);
  return { chosen, ready, enabled, signature: [...chosen].join(","),
    pick: (keys: string[]) => {
      if (!doc || !enabled) return;
      if (storage) try { sessionStorage.setItem(storage, JSON.stringify({ fingerprint, keys })); } catch { /* Memory only. */ }
      update({ id: doc.id, keys });
    },
    reset: () => {
      if (storage) try { sessionStorage.removeItem(storage); } catch { /* Memory only. */ }
      update(undefined);
    } };
}

const source = (line: SelectionLine) => line.fields.accessorySource || line.key;
type Picker = {
  rows: SelectionLine[]; batch: ReturnType<typeof useBatchScope>; disabled: boolean;
  change: (keys: string[]) => void; continueAt: (key: string) => void;
};

export function BatchPicker({ rows, batch, disabled, change, continueAt }: Picker) {
  const [selection, setSelection] = useState<Set<string>>();
  const [query, setQuery] = useState("");
  const close = () => { setSelection(undefined); setQuery(""); };
  if (rows.length < 2 && !rows.some(row => row.quoteDisposition)) return null;
  const filtered = query.trim().toLowerCase();
  const linked = new Set(rows.map(row => row.fields.accessorySource).filter(Boolean));
  const caption = ({ fields }: SelectionLine) => {
    const sides = [fields.width, fields.height, fields.depth];
    if (fields.kind === "cabinet" && sides.every(Boolean))
      return [fields.drawingNo, sides.join(" × ") + " mm"].filter(Boolean).join(" · ");
    return fields.drawingNo || fields.model;
  };
  const visible = rows.filter(row => !filtered ||
    [row.number, row.name, caption(row), row.fields.model].join(" ").toLowerCase().includes(filtered));
  const eligible = visible.filter(row => batch.ready.has(row.key));
  const all = eligible.length > 0 && eligible.every(row => selection?.has(row.key));
  const toggle = (items: SelectionLine[], checked: boolean) => {
    const roots = new Set(items.map(source));
    const next = new Set(selection);
    for (const row of rows) if (batch.ready.has(row.key) && roots.has(source(row))) {
      if (checked) next.add(row.key);
      else next.delete(row.key);
    }
    setSelection(next);
  };
  return <>
    <button type="button" className="qa-text qa-range" aria-haspopup="dialog" disabled={disabled}
      onClick={() => setSelection(new Set(batch.chosen))}>本次报价 <b>{batch.chosen.size} / {rows.length}</b><ChevronDown size={14}/></button>
    <Dialog open={!!selection} onOpenChange={open => { if (!open) close(); }}>
      {selection && <DialogContent className="arc-workbench-theme sel-dialog qa-batches" title="本次报价" closeLabel="关闭"
        description="只计入勾选的产品。其余产品保留，后续可继续报价。">
        <div className="qa-batch-tools">
          <label><input type="checkbox" checked={all} disabled={!eligible.length}
            onChange={() => toggle(eligible, !all)}/>{filtered ? "选中搜索结果" : "全选可报价项"}</label>
          {rows.length > 8 && <input type="search" placeholder="产品、型号或图号" aria-label="查找产品"
            value={query} onChange={event => setQuery(event.currentTarget.value)}/>}
        </div>
        <div className="qa-batch-list">
          {visible.map(row => {
            const available = batch.ready.has(row.key);
            const status = row.quoteDisposition === "cancelled" ? "已取消" : row.quoteDisposition === "later" ? "暂不报价"
              : row.status === "confirmed" && !available ? "关联项待选型" : "待选型";
            return <div className="qa-batch-row" key={row.key} data-check={selection.has(row.key) || undefined}>
              <label><input type="checkbox" checked={selection.has(row.key)} disabled={!available}
                onChange={event => toggle([row], event.currentTarget.checked)} />
                <span>{row.number}. {row.name}
                  <small>{[caption(row),
                    row.fields.quantity && row.fields.quantity + (row.fields.unit || row.unit || "台"),
                    linked.has(source(row)) && "柜体与附件联选"].filter(Boolean).join(" · ")}</small>
                </span>
              </label>
              {available ? <small>{selection.has(row.key) ? "本次报价" : "下次再报"}</small> :
                <button type="button" onClick={() => { close(); continueAt(row.key); }}>{status}<ChevronRight size={14}/></button>}
            </div>;
          })}
          {!visible.length && <p>没有符合条件的产品</p>}
        </div>
        <div className="qa-batch-tools">
          <span aria-live="polite">已选 <b>{selection.size}</b> 项</span>
          <Button type="button" variant="primary" size="sm" disabled={!selection.size || disabled}
            onClick={() => { change(rows.filter(row => selection.has(row.key)).map(row => row.key)); close(); }}>应用</Button>
        </div>
      </DialogContent>}
    </Dialog>
  </>;
}

export function batchLink(row: RelatedQuote) {
  const params = new URLSearchParams({ role: "sales", quote: row.code, rid: row.id, task: "current" });
  if (row.version) params.set("version", row.version);
  return "?" + params;
}
export function BatchHistory({ doc, resume = false }: { doc: SelectionDoc; resume?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!doc.quoteFamily || !doc.relatedQuotes?.length) return null;
  const next = resume && doc.relatedQuotes.find(row => row.id !== doc.id && ["待报价", "待选型"].includes(row.state)
    && row.count > (row.deferred ?? 0) + (row.cancelled ?? 0));
  const money = (value: number) => (value / 100).toLocaleString("zh-CN", { style: "currency", currency: "CNY" });
  return <>
    <button className="qa-family" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Layers3 size={15}/>{doc.quoteFamily.code} · 第 {doc.quoteFamily.number} 批<ChevronDown size={14}/></button>
    {next && <a className="qa-family qa-resume" href={batchLink(next)}>继续报价
      <b>{next.count - (next.deferred ?? 0) - (next.cancelled ?? 0)} 项</b><ChevronRight size={14}/></a>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="arc-workbench-theme sel-dialog qa-batches" title={doc.quoteFamily.code + " · 分批报价"} closeLabel="关闭"
        description={doc.customer}>
        <div className="qa-batch-list">
          {doc.relatedQuotes.map(row => <a className="qa-batch-row" key={row.id} href={row.id === doc.id ? undefined : batchLink(row)}
            aria-current={row.id === doc.id ? "page" : undefined} data-check={row.id === doc.id || undefined}>
            <span><b>第 {row.number} 批　{row.code}</b>　{row.version}
              <small>{row.count} 项　{row.state}{row.id === doc.id ? " · 当前" : ""}</small></span>
            {row.amountCents != null ? <span>{money(row.amountCents)}
              {row.freightCents != null && <small>含运费 {money(row.freightCents)}</small>}</span>
              : row.id !== doc.id && (row.state === "待报价" || row.state === "待选型") && <span>继续办理</span>}
            {row.id !== doc.id && <ChevronRight size={16}/>}
          </a>)}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
