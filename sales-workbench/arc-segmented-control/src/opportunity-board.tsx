import { useEffect, useState, type FormEvent } from "react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";

const stages = [
  ["intent", "意向已登记"], ["qualified", "需求确认中"], ["quoted", "已报价待反馈"],
  ["confirmed", "客户确认待转单"], ["won", "已成交"], ["lost", "已失标"]
] as const;

type Quote = { id: string; code: string; customer: string; subject: string; opportunityId?: string;
  orderId?: string | null; version?: string; outcome?: string | null; sent?: boolean };
type Entry = { id: string; owner: string; ownerName: string; revision: number; stage: string; canEdit: boolean;
  customer: string; project: string; kind: string; nextOn: string; source: string; details: string;
  amountCents: number | null; estimateCents: number | null; lossReason?: string; quotes: Quote[];
  history: { label: string; note: string; by: string; at: string }[] };
export type OpportunityData = { records: Entry[]; quotes: Quote[] };
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().trim().replace(/\s+/g, " ");
const stagedName = (stage: string) => stages.find(([key]) => key === stage)?.[1] ?? stage;
const archived = (stage: string) => stage === "won" || stage === "lost";

export function OpportunityBoard({ data, failed, selectedId, today, format, reload, createQuote, clearSelection }: {
  data?: OpportunityData;
  failed?: boolean;
  selectedId?: string;
  today: string;
  format: (amount: number | null) => string;
  reload: () => Promise<unknown>;
  createQuote: (customer: string) => void;
  clearSelection: () => void;
}) {
  const [stage, selectStage] = useState("active");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<"view" | "edit" | "new" | "lost">("view");
  const [quote, setQuote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const record = data?.records.find(item => item.id === selected);
  const rows = data?.records ?? [];
  const active = rows.filter(row => !archived(row.stage));
  const total = active.filter(row => row.amountCents != null);
  const availableQuotes = (data?.quotes ?? []).filter(item => record && normalize(item.customer) === normalize(record.customer) &&
    !item.opportunityId);
  const result = rows.filter(row => (stage === "active" ? !archived(row.stage) : row.stage === stage) &&
    normalize([row.customer, row.project, row.ownerName, row.id].join(" ")).includes(normalize(query)));
  const canEdit = record?.canEdit && !archived(record.stage);

  useEffect(() => {
    if (selectedId) {
      setSelected(selectedId);
      setMode("view");
      setError("");
    }
  }, [selectedId]);

  function show(id: string) {
    setError("");
    setQuote("");
    setMode("view");
    setSelected(id);
  }
  function close() {
    if (busy) return;
    show("");
    if (selectedId) clearSelection();
  }

  async function save(action: string, values: Record<string, string> = {}) {
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/opportunities", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
        body: JSON.stringify({ ...values, action, id: record?.id, revision: record?.revision })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "商机保存失败。");
      await reload();
      show(result.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "商机保存失败。");
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void save(action, values);
  }

  function quoteHref(item: Quote) {
    const url = new URL(location.pathname, location.href);
    if (item.orderId) url.searchParams.set("project", item.orderId);
    else {
      url.searchParams.set("role", "sales");
      url.searchParams.set("quote", item.code);
      url.searchParams.set("rid", item.id);
      url.searchParams.set("task", "current");
      if (item.version) url.searchParams.set("version", item.version);
      if (item.outcome === "lost") url.searchParams.set("quoteHistory", "1");
    }
    return url.href;
  }

  return <>
    <div className="opportunity-tools">
      <Button variant="primary" size="sm" disabled={!data} onClick={() => { show(""); setMode("new"); }}>新建商机</Button>
      <input type="search" aria-label="搜索商机" placeholder="客户、项目、负责人或编号" value={query} onChange={e => setQuery(e.target.value)} />
      <label>阶段 <select value={stage} onChange={e => selectStage(e.target.value)}>
        <option value="active">进行中</option>
        {stages.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <span aria-live="polite">进行中 {active.length} 项 · 预计金额 {format(total.length ? total.reduce((sum, row) => sum + (row.amountCents ?? 0), 0) / 100 : null)}</span>
    </div>
    {!data ? <p role="status">{failed ? "读取商机失败。" : "正在读取商机…"} {failed && <Button size="sm" onClick={() => void reload()}>重试</Button>}</p>
      : result.length > 0 ? <div className="pipeline-table opportunity-table">
        <table aria-label="商机明细">
          <thead><tr>{["商机 / 项目", "客户", "阶段", "负责人", "预计金额", "下次跟进"].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
          <tbody>{result.map(row => <tr key={row.id}>
            <td><button className="button ghost" type="button" onClick={() => show(row.id)}>{row.project}</button><small>{row.id} · {row.kind}</small></td>
            <td>{row.customer}</td><td>{stagedName(row.stage)}</td><td>{row.ownerName || row.owner}</td>
            <td>{format(row.amountCents == null ? null : row.amountCents / 100)}</td>
            <td><span data-late={!archived(row.stage) && row.nextOn < today ? "true" : undefined}>{row.nextOn || "—"}</span></td>
          </tr>)}</tbody>
        </table>
      </div> : <p role="status">当前范围暂无商机。</p>}
    <Dialog open={Boolean(selected || mode === "new")} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="arc-workbench-theme opportunity-dialog" title={mode === "new" ? "新建商机" : mode === "edit" ? "记录跟进" : mode === "lost" ? "登记失标" : "商机详情"}
        aria-describedby={undefined}>
        {error && <p role="alert" className="opportunity-error">{error}</p>}
        {(mode === "new" || mode === "edit") ? <form className="opportunity-form" onSubmit={e => submit(e, mode === "new" ? "create" : "update")}>
          <label>客户名称<input name="customer" required maxLength={200} defaultValue={record?.customer} readOnly={Boolean(record?.quotes.length)} /></label>
          <label>项目名称<input name="project" required maxLength={200} defaultValue={record?.project} /></label>
          <label>意向类型<select name="kind" defaultValue={record?.kind || "报价意向"}><option>报价意向</option><option>采购意向</option></select></label>
          <label>跟进阶段<select name="stage" defaultValue={record?.stage === "intent" || !record ? "intent" : "qualified"}>
            <option value="intent">意向已登记</option><option value="qualified">需求确认中</option>
          </select></label>
          <label>预计金额（元）<input name="estimate" type="number" min="0" step="0.01" defaultValue={record?.estimateCents == null ? "" : record.estimateCents / 100} /></label>
          <label>下次跟进日期<input name="nextOn" type="date" required defaultValue={record?.nextOn || today} /></label>
          <label className="opportunity-wide">来源<input name="source" maxLength={150} defaultValue={record?.source} /></label>
          <label className="opportunity-wide">需求说明<textarea name="details" rows={2} maxLength={2000} defaultValue={record?.details} /></label>
          <label className="opportunity-wide">本次跟进<textarea name="note" rows={2} maxLength={1500} /></label>
          <footer className="opportunity-wide"><Button size="sm" type="button" disabled={busy} onClick={() => mode === "new" ? close() : show(selected)}>取消</Button>
            <Button variant="primary" size="sm" type="submit" disabled={busy}>保存</Button></footer>
        </form> : mode === "lost" ? <form className="opportunity-form" onSubmit={e => submit(e, "lost")}>
          <label className="opportunity-wide">失标原因<textarea name="reason" rows={3} maxLength={1500} required /></label>
          <footer className="opportunity-wide"><Button size="sm" type="button" disabled={busy} onClick={() => show(selected)}>取消</Button>
            <Button variant="primary" size="sm" type="submit" disabled={busy}>保存失标记录</Button></footer>
        </form> : record ? <div className="opportunity-detail">
          <h3>{record.project}</h3>
          <dl>
            <div><dt>客户</dt><dd>{record.customer}</dd></div><div><dt>当前阶段</dt><dd>{stagedName(record.stage)}</dd></div>
            <div><dt>负责人</dt><dd>{record.ownerName || record.owner}</dd></div><div><dt>下次跟进</dt><dd>{record.nextOn}</dd></div>
            {record.source && <div><dt>来源</dt><dd>{record.source}</dd></div>}
            {record.details && <div><dt>需求说明</dt><dd>{record.details}</dd></div>}
            {record.lossReason && <div><dt>失标原因</dt><dd>{record.lossReason}</dd></div>}
          </dl>
          <h3>关联报价和订单</h3>
          {record.quotes.length > 0 ? <ul>{record.quotes.map(item => <li key={item.id}>
            <a href={quoteHref(item)}>{item.orderId || item.code}{item.orderId ? "" : " " + item.version}</a>
            {item.orderId && <span>　来源报价 {item.code}</span>}
            {canEdit && !item.sent && <Button size="sm" disabled={busy} onClick={() => void save("unlink", { quoteId: item.id })}>解除关联</Button>}
          </li>)}</ul> : <p>暂无关联报价。</p>}
          {canEdit && <div className="opportunity-tools">
            <select aria-label="选择同一客户的报价" value={quote} onChange={event => setQuote(event.target.value)}>
              <option value="">选择同一客户的报价</option>
              {availableQuotes.map(item => <option key={item.id} value={item.id}>{item.code} · {item.subject || item.customer}</option>)}
            </select>
            <Button size="sm" disabled={busy || !quote} onClick={() => void save("link", { quoteId: quote })}>关联报价</Button>
            <Button size="sm" disabled={busy} onClick={() => { const customer = record.customer; close(); createQuote(customer); }}>新建报价</Button>
          </div>}
          <h3>跟进记录</h3><ol>{record.history.slice().reverse().map((item, index) =>
            <li key={index}><strong>{item.label}</strong> · {item.by} · {item.at.slice(0, 16).replace("T", " ")}{item.note && <p>{item.note}</p>}</li>)}</ol>
          {canEdit && <footer><Button size="sm" disabled={busy} onClick={() => setMode("lost")}>登记失标</Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => setMode("edit")}>记录跟进</Button></footer>}
        </div> : <p role="status">{data ? "找不到可访问的商机。" : "正在读取商机…"}</p>}
      </DialogContent>
    </Dialog>
  </>;
}
