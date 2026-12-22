import { useCallback, useEffect, useState } from "react";
import { Button } from "./arc/button/button";
import { DrawingViewer } from "./selection-drawing";
import { costingDrawingUrl, costingEntryLabel, costingFieldUnit, costingStatus, getCostingTask, updateCostingTask,
  type CostingRequest, type CostingResults } from "./quote-technical-costing-api";
import "./engineering-quote-costing.css";

export function EngineeringQuoteCosting({ taskId, back }: { taskId: string; back: string }) {
  const [task, setTask] = useState<CostingRequest>();
  const [selected, selectProduct] = useState("");
  const [results, setResults] = useState<CostingResults>({});
  const [person, setPerson] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const fileUrl = useCallback((file: string) => costingDrawingUrl(taskId, file), [taskId]);

  useEffect(() => {
    let alive = true;
    getCostingTask(taskId).then(result => {
      if (!alive) return;
      setTask(result);
      setResults(result.results);
      setError("");
    }).catch((failure: Error) => { if (alive) setError(failure.message); });
    return () => { alive = false; };
  }, [taskId, attempt]);

  async function update(action: "assign" | "save" | "complete") {
    if (!task || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await updateCostingTask(task, action === "assign" ? { action, person } : { action, results });
      setTask(result);
      setResults(result.results);
      setNotice(action === "assign" ? "已分配给" + result.assignee : action === "save" ? "核算信息已保存" : "核算完成，销售可查看结果");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  const product = task?.products.find(item => item.id === selected) ?? task?.products[0];
  const fields = task?.fields ?? [];
  const outstanding = task?.products.reduce((total, item) =>
    total + item.entries.reduce((missing, entry) => missing + fields.filter((field, column) => {
      const value = results[entry.id]?.[column]?.trim();
      return !value || (costingFieldUnit(field) && !(Number(value) > 0));
    }).length, 0), 0) ?? 0;
  return <article className="quote-tech-costing arc-workbench-theme">
    <header className="quote-tech-costing-heading">
      <a href={back}>← 我的待办</a>
      <h1>{task?.code ? task.code + " · 技术核算" : "技术核算"}</h1>
      {task && <span>{costingStatus[task.state]}{task.assignee && " · " + task.assignee}</span>}
    </header>
    {!task && (error ? <div role="alert">{error} <Button size="sm" onClick={() => retry(attempt + 1)}>重试</Button></div>
      : <p role="status">正在读取技术核算…</p>)}
    {task && product && <div className="quote-tech-costing-grid">
      <aside aria-label="产品" className="quote-tech-costing-products">
        <h2>产品 <small>{task.products.length} 项</small></h2>
        {task.products.map(item => <button type="button" key={item.id} aria-pressed={item.id === product.id}
          onClick={() => selectProduct(item.id)}>
          <strong>{item.name}</strong>
        </button>)}
      </aside>
      <div className="quote-tech-costing-drawing" aria-label="图纸">
        <DrawingViewer key={product.id} line={product} heading="图纸"
          fileUrl={fileUrl}
          fileTabs={product.files.length > 1 ? product.files.map(file => ({value: file.id, label: file.name})) : undefined} />
      </div>
      <aside className="quote-tech-costing-list" aria-label="报价清单">
        <h2>报价清单</h2>
        <div className="quote-tech-costing-table-scroll">
          <table className="quote-tech-costing-table" aria-label="核算信息">
            <thead><tr><th scope="col">明细</th>
              {fields.map(field => <th key={field} scope="col">{field}</th>)}
            </tr></thead>
            <tbody>{product.entries.map(entry => <tr key={entry.id}>
              <th scope="row"><strong>{costingEntryLabel(entry)}</strong>
                {(entry.specification || entry.material) && <small>{[entry.specification, entry.material].filter(Boolean).join(" · ")}</small>}
              </th>
              {fields.map((field, column) => {
                const unit = costingFieldUnit(field);
                const value = results[entry.id]?.[column] ?? "";
                return <td key={field}>{task.canEdit
                  ? <input aria-label={[costingEntryLabel(entry), field, unit].filter(Boolean).join(" ")}
                    type={unit ? "number" : "text"} min={unit ? "0.000001" : undefined} step={unit ? "any" : undefined}
                    inputMode={unit ? "decimal" : undefined} maxLength={unit ? undefined : 500}
                    placeholder={unit || undefined} value={value} disabled={busy}
                    onChange={event => {
                      const next = event.currentTarget.value;
                      setResults(previous => ({ ...previous, [entry.id]: { ...previous[entry.id], [column]: next } }));
                    }} />
                  : value ? [value, unit].filter(Boolean).join(" ") : "—"}</td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
        {task.canAssign && <form className="quote-tech-costing-actions" onSubmit={event => { event.preventDefault(); void update("assign"); }}>
          <label>技术人员 <select required value={person} disabled={busy} onChange={event => setPerson(event.target.value)}>
            <option value="">请选择技术人员</option>
            {task.designers.map(designer => <option key={designer.id} value={designer.id}>{designer.name}</option>)}
          </select></label>
          <Button size="sm" type="submit" variant="primary" disabled={busy || !person}>分配任务</Button>
        </form>}
        {task.canEdit && <div className="quote-tech-costing-actions">
          {outstanding > 0 && <small>还有 {outstanding} 项核算信息待填</small>}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update("save")}>保存核算信息</Button>
          <Button size="sm" variant="primary" disabled={busy || outstanding > 0} onClick={() => void update("complete")}>完成核算</Button>
        </div>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </aside>
    </div>}
  </article>;
}
