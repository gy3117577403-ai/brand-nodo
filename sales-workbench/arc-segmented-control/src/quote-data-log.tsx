import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { workspaceApiOrigin } from "./selection-api";

type Entry = { id: string; action: string; actor: string; at: string; before: string; after: string };

export function QuoteDataLog({ quoteId }: { quoteId?: string }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<"loading" | "more" | "done" | "error">("loading");
  useEffect(() => {
    if (!quoteId) return;
    const ctrl = new AbortController();
    const query = new URLSearchParams({ quote: quoteId, offset: String(offset) });
    const read = () => fetch(workspaceApiOrigin + "/api/workspace/quote-ledger/history?" + query,
      { cache: "no-store", signal: ctrl.signal });
    async function load() {
      setState("loading");
      let response = await read();
      if (response.status === 404) {
        query.set("scope", "all");
        response = await read();
      }
      if (!response.ok) throw new Error();
      const data: { items: Entry[]; more: boolean } = await response.json();
      if (ctrl.signal.aborted) return;
      setEntries(old => offset ? [...old, ...data.items.filter(row => !old.some(e => e.id === row.id))] : data.items);
      setState(data.more ? "more" : "done");
    }
    void load().catch(() => { if (!ctrl.signal.aborted) setState("error"); });
    return () => ctrl.abort();
  }, [quoteId, offset, retry]);
  if (!quoteId) return <p className="order-flow-empty">暂无数据日志</p>;
  return <section aria-label="报价数据日志" className="quote-data-log">
    {entries.map(entry => {
      const [action, ...labels] = entry.action.split(" · ");
      const time = new Date(entry.at);
      return <article className="order-flow-step order-flow-message" key={entry.id}>
        <header><strong>{entry.actor || "—"}</strong><time dateTime={entry.at}>
          {Number.isNaN(time.getTime()) ? entry.at : time.toLocaleString("sv-SE", { hour12: false })}
        </time></header>
        <p>{labels.length && (entry.before || entry.after) ? action : entry.action}</p>
        {(entry.before || entry.after) && <ul><li className="order-field-change">
          {labels.length > 0 && <strong>{labels.join(" · ")}</strong>}
          <span>原值　{entry.before || "—"}</span><span>新值　{entry.after || "—"}</span>
        </li></ul>}
      </article>;
    })}
    {state === "loading" && <p role="status">正在加载数据日志…</p>}
    {state === "done" && !entries.length && <p className="order-flow-empty">暂无数据日志</p>}
    {state === "error" && <button type="button" className="button" onClick={() => setRetry(n => n + 1)}>加载失败，重试</button>}
    {state === "more" && <button type="button" className="button" onClick={() => setOffset(n => n + 50)}>查看更多</button>}
  </section>;
}

export function mountQuoteDataLog(host: HTMLElement, quoteId?: string) {
  const root = createRoot(host);
  root.render(<QuoteDataLog quoteId={quoteId}/>);
  return () => root.unmount();
}
