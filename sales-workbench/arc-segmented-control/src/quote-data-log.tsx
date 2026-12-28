import { useEffect, useId, useState } from "react";
import { TimedLoad } from "./quote-cost-progress";
import { createRoot } from "react-dom/client";
import { workspaceApiOrigin } from "./selection-api";

type Entry = { id: string; action: string; actor: string; at: string; before: string; after: string };

const flowActions = new Set(["新建报价","提交报价审批","退回报价","批准报价","分配技术核算","保存核算信息","完成技术核算","登记发出","报价跟进","生成合同","报价转单"]);

export function QuoteActivity({quoteId, owner, current}: {quoteId: string; owner: string; current: string}) {
  const [flow, setFlow] = useState(true);
  const prefix = useId();
  return <aside className="order-flow-panel" aria-label="报价动态">
    <div className="order-side-tabs" role="tablist" aria-label="报价动态">
      {["流程动态", "数据日志"].map((label, i) => <button className="detail-tab" type="button" role="tab" key={label}
        id={prefix + i} aria-selected={flow === !i} aria-controls={prefix + "panel"} tabIndex={flow === !i ? 0 : -1}
        onClick={() => setFlow(!i)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const first = event.key === "Home" || (event.key !== "End" && !flow);
          setFlow(first);
          document.getElementById(prefix + (first ? 0 : 1))?.focus({preventScroll:true});
        }}>{label}</button>)}
    </div>
    <div className="order-side-panel" id={prefix + "panel"} role="tabpanel" aria-labelledby={prefix + (flow ? 0 : 1)} tabIndex={0}>
      {flow && <section className="order-flow-step order-flow-current" aria-label="当前节点">
        <h4>{current}</h4><dl><div><dt>报价负责人</dt><dd>{owner || "—"}</dd></div></dl>
      </section>}
      <QuoteDataLog quoteId={quoteId} flow={flow} />
    </div>
  </aside>;
}

export function QuoteDataLog({ quoteId, flow = false }: { quoteId?: string; flow?: boolean }) {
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
  const rows = flow ? entries.filter(entry => flowActions.has(entry.action)) : entries;
  return <section aria-label={flow ? "报价流程动态" : "报价数据日志"} className="quote-data-log">
    {rows.map((entry, index) => {
      const [action, ...labels] = entry.action.split(" · ");
      const time = new Date(entry.at);
      if (flow) return <details className="order-flow-step" key={entry.id} open={index === 0}>
        <summary>{action}<time dateTime={entry.at}>{Number.isNaN(time.getTime()) ? entry.at : time.toLocaleString("sv-SE", {hour12:false})}</time></summary>
        <dl><div><dt>处理人</dt><dd>{entry.actor || "—"}</dd></div>
          {entry.after && <div><dt>处理结果</dt><dd>{entry.after}</dd></div>}</dl>
      </details>;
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
    {state === "loading" && <p><TimedLoad compact label="正在加载数据日志" /></p>}
    {state === "done" && !rows.length && <p className="order-flow-empty">{flow ? "暂无流程动态" : "暂无数据日志"}</p>}
    {state === "error" && <button type="button" className="button" onClick={() => setRetry(n => n + 1)}>加载失败，重试</button>}
    {state === "more" && <button type="button" className="button" onClick={() => setOffset(n => n + 50)}>查看更多</button>}
  </section>;
}

export function mountQuoteDataLog(host: HTMLElement, quoteId?: string) {
  const root = createRoot(host);
  root.render(<QuoteDataLog quoteId={quoteId}/>);
  return () => root.unmount();
}
