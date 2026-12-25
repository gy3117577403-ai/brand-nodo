import { useEffect, useState } from "react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { costingEntryLabel, costingFieldUnit, costingStatus, quoteCostingRequest, requestQuoteCosting,
  type CostingProduct, type CostingRequest } from "./quote-technical-costing-api";
import "./quote-technical-costing-dialog.css";

export function QuoteTechnicalCostingDialog({ quoteId, code, canRequest, onClose }: {
  quoteId: string; code: string; canRequest: boolean; onClose: () => void;
}) {
  const [task, setTask] = useState<CostingRequest | null>();
  const [products, setProducts] = useState<CostingProduct[]>([]);
  const [fieldText, setFieldText] = useState("重量");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let mounted = true;
    quoteCostingRequest(quoteId).then(result => {
      if (!mounted) return;
      setTask(result.request);
      setProducts(result.products);
      setFieldText(result.request?.fields.join("、") ?? "重量");
      setError("");
    }).catch((failure: Error) => { if (mounted) setError(failure.message); });
    return () => { mounted = false; };
  }, [quoteId, attempt]);

  const fields = fieldText.split(/[、，,；;\n]+/).map(field => field.trim()).filter(Boolean);
  const details = (canRequest ? products : task?.products ?? products).flatMap(product => product.entries);
  const completedEntries = task?.products.flatMap(product => product.entries)
    .filter(entry => Object.keys(task.results[entry.id] ?? {}).length > 0) ?? [];

  async function submit() {
    if (busy || !canRequest || !details.length || !fields.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestQuoteCosting(quoteId, fields);
      setTask(result.request);
      setProducts(result.products);
      setFieldText(result.request?.fields.join("、") ?? fieldText);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "申请失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <DialogContent className="arc-workbench-theme sel-dialog quote-costing-dialog" title="申请技术核算" description={code}>
      {task === undefined && !error && <p role="status">正在读取技术核算…</p>}
      {task && <p role="status">{costingStatus[task.state]}{task.assignee ? " · " + task.assignee : ""}</p>}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        {task !== undefined && <div className="quote-costing-request-fields">
          <span className="quote-costing-request-label">明细</span>
          <div className="quote-costing-request-items" aria-label="明细">
            {details.length ? details.map(entry => <span key={entry.id} title={entry.specification}>{costingEntryLabel(entry)}</span>)
              : <span>请先保存柜体或附件明细。</span>}
          </div>
          <label className="quote-costing-request-label" htmlFor="quote-costing-fields">核算信息</label>
          <div>
            <input id="quote-costing-fields" value={fieldText} onChange={event => setFieldText(event.target.value)}
              disabled={busy || !canRequest} maxLength={1550} autoComplete="off" required
              placeholder="例如：重量、板厚" aria-describedby={canRequest ? "quote-costing-fields-help" : undefined} />
            {canRequest && <small id="quote-costing-fields-help">填写需要技术核算的项目，用顿号或逗号分隔。</small>}
          </div>
        </div>}
        {task && completedEntries.length > 0 && <details className="quote-costing-saved">
          <summary>已回填的核算结果</summary>
          <div className="quote-costing-saved-table">
            <table aria-label="核算结果">
              <thead><tr><th scope="col">明细</th>{task.fields.map(field => <th key={field} scope="col">{field}</th>)}</tr></thead>
              <tbody>{completedEntries.map(entry => <tr key={entry.id}>
                <th scope="row">{costingEntryLabel(entry)}</th>
                {task.fields.map((field, column) => {
                  const value = task.results[entry.id]?.[column];
                  return <td key={field}>{value ? [value, costingFieldUnit(field)].filter(Boolean).join(" ") : "—"}</td>;
                })}
              </tr>)}</tbody>
            </table>
          </div>
        </details>}
        {error && <p role="alert">{error}</p>}
        <div className="sel-dialog-actions">
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onClose}>{task ? "关闭" : "取消"}</Button>
          {task === undefined && error && <Button type="button" size="sm" onClick={() => retry(attempt + 1)}>重试</Button>}
          {canRequest && task !== undefined && <Button type="submit" size="sm" variant="primary"
            disabled={busy || !fields.length || !details.length}>
            {task ? "按当前明细申请" : "确认申请"}
          </Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
