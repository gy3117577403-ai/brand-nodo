import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";

const stages = [
  ["intent", "意向已登记"], ["qualified", "需求确认中"], ["quoted", "已报价待反馈"],
  ["confirmed", "客户确认待转单"], ["won", "已成交"], ["lost", "已失标"]
] as const;

type Quote = { id: string; code: string; customer: string; subject: string; opportunityId?: string;
  orderId?: string | null; version?: string; outcome?: string | null; sent?: boolean };
type Entry = { id: string; owner: string; ownerName: string; revision: number; stage: string; canEdit: boolean;
  customer: string; project: string; kind: string; followupStage?: string; source: string; details: string;
  quotedAmountCents: number | null; lossReason?: string; quotes: Quote[];
  history: { label: string; note: string; by: string; at: string }[] };
export type OpportunityData = { records: Entry[]; quotes: Quote[]; choices: { kind: string[]; followupStage: string[] } };
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().trim().replace(/\s+/g, " ");
const stagedName = (stage: string) => stages.find(([key]) => key === stage)?.[1] ?? stage;
const archived = (stage: string) => stage === "won" || stage === "lost";
const openStage = (stage: string) => stage === "intent" || stage === "qualified";
const manualStage = (row: Entry) => openStage(row.stage) ? row.followupStage : undefined;
const choiceOptions = (values: string[] = []) => values.map(value => ({ value, label: value }));

export function OpportunityBoard({ data, failed, selectedId, visible, format, reload, createQuote, clearSelection,
  createRequest, focusCreateEntry }: {
  data?: OpportunityData;
  failed?: boolean;
  selectedId?: string;
  visible: boolean;
  format: (amount: number | null) => string;
  reload: () => Promise<unknown>;
  createQuote: (customer: string) => void;
  clearSelection: () => void;
  createRequest?: number;
  focusCreateEntry?: () => void;
}) {
  const [stage, selectStage] = useState("active");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<"view" | "edit" | "new" | "lost">("view");
  const [quote, setQuote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const handledCreate = useRef(0);
  const openedFromNavigation = useRef(false);
  const record = data?.records.find(item => item.id === selected);
  const rows = data?.records ?? [];
  const active = rows.filter(row => !archived(row.stage));
  const quoted = active.filter(row => row.quotedAmountCents != null);
  const customStages = new Map<string, string>();
  for (const row of active) {
    const label = manualStage(row);
    if (label) customStages.set("manual:" + normalize(label), label);
  }
  const availableQuotes = (data?.quotes ?? []).filter(item => record && normalize(item.customer) === normalize(record.customer) &&
    !item.opportunityId);
  const result = rows.filter(row => {
    const label = manualStage(row);
    const stageKey = label ? "manual:" + normalize(label) : row.stage;
    return (stage === "active" ? !archived(row.stage) : stageKey === stage) &&
      normalize([row.customer, row.project, row.ownerName, row.id].join(" ")).includes(normalize(query));
  });
  const canEdit = record?.canEdit && !archived(record.stage);

  useEffect(() => {
    if (selectedId) {
      setSelected(selectedId);
      setMode("view");
      setError("");
    }
  }, [selectedId]);

  useEffect(() => {
    if (!visible || busy || !createRequest || handledCreate.current === createRequest) return;
    handledCreate.current = createRequest;
    openedFromNavigation.current = true;
    setError("");
    setQuote("");
    setSelected("");
    setMode("new");
  }, [visible, busy, createRequest]);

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
      <input type="search" aria-label="搜索商机" placeholder="客户、产品、负责人或编号" value={query} onChange={e => setQuery(e.target.value)} />
      <label>阶段 <select value={stage} onChange={e => selectStage(e.target.value)}>
        <option value="active">进行中</option>
        {stages.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        {[...customStages].map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <span aria-live="polite">进行中 {active.length} 项 · 报价金额 {format(quoted.length ? quoted.reduce((sum, row) => sum + (row.quotedAmountCents ?? 0), 0) / 100 : null)}</span>
    </div>
    {!data ? <p role="status">{failed ? "读取商机失败。" : "正在读取商机…"} {failed && <Button size="sm" onClick={() => void reload()}>重试</Button>}</p>
      : result.length > 0 ? <div className="pipeline-table opportunity-table">
        <table aria-label="商机明细">
          <thead><tr>{["商机 / 产品", "客户", "阶段", "负责人", "报价金额"].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
          <tbody>{result.map(row => <tr key={row.id}>
            <td><button className="button ghost" type="button" onClick={() => show(row.id)}>{row.project}</button><small>{row.id} · {row.kind}</small></td>
            <td>{row.customer}</td><td>{manualStage(row) ?? stagedName(row.stage)}</td><td>{row.ownerName || row.owner}</td>
            <td>{format(row.quotedAmountCents == null ? null : row.quotedAmountCents / 100)}</td>
          </tr>)}</tbody>
        </table>
      </div> : null}
    <Dialog open={visible && Boolean(selected || mode === "new")} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="arc-workbench-theme opportunity-dialog" title={mode === "new" ? "新建商机" : mode === "edit" ? "记录跟进" : mode === "lost" ? "登记失标" : "商机详情"}
        aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if (!openedFromNavigation.current) return;
          event.preventDefault();
          openedFromNavigation.current = false;
          if (visible) focusCreateEntry?.();
        }}>
        {error && <p role="alert" className="opportunity-error">{error}</p>}
        {(mode === "new" || mode === "edit") ? <form key={mode} className="opportunity-form" onSubmit={e => submit(e, mode === "new" ? "create" : "update")}>
          <label>客户名称<input name="customer" autoComplete="off" required maxLength={200} defaultValue={record?.customer} readOnly={Boolean(record?.quotes.length)} /></label>
          <label>产品<input name="project" required maxLength={200} defaultValue={record?.project} /></label>
          <Combobox name="kind" label="意向类型" allowCustomValue autoComplete="off" required maxLength={50}
            options={choiceOptions(data?.choices?.kind)} defaultValue={record?.kind}
            placeholder="填写或选择历史选项" emptyMessage="输入新选项后保存" />
          <Combobox name="followupStage" label="跟进阶段" allowCustomValue autoComplete="off" required maxLength={50}
            options={choiceOptions(data?.choices?.followupStage)} defaultValue={record?.followupStage ?? (record && openStage(record.stage) ? stagedName(record.stage) : "")}
            placeholder="填写或选择历史选项" emptyMessage="输入新选项后保存" />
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
            <div><dt>客户</dt><dd>{record.customer}</dd></div>
            <div><dt>意向类型</dt><dd>{record.kind}</dd></div>
            <div><dt>当前阶段</dt><dd>{manualStage(record) ?? stagedName(record.stage)}</dd></div>
            {record.followupStage && !openStage(record.stage) && <div><dt>跟进阶段</dt><dd>{record.followupStage}</dd></div>}
            <div><dt>负责人</dt><dd>{record.ownerName || record.owner}</dd></div>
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
