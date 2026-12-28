import { WorkbenchTable } from "./workbench-table";
import { TimedLoad } from "./quote-cost-progress";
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
  const [designers, setDesigners] = useState<CostingRequest["designers"]>([]);
  const [person, setPerson] = useState("");
  const [fieldText, setFieldText] = useState("重量");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let mounted = true;
    quoteCostingRequest(quoteId).then(result => {
      if (!mounted) return;
      setTask(result.request);
      setProducts(result.products);
      setDesigners(result.designers ?? []);
      setPerson(result.request?.assigneeId ?? "");
      setFieldText(result.request?.fields.join("、") ?? "重量");
      setError("");
    }).catch((failure: Error) => { if (mounted) setError(failure.message); });
    return () => { mounted = false; };
  }, [quoteId, attempt]);

  const selectedPerson = designers.some(option => option.id === person) ? person : "";
  const fields = fieldText.split(/[、，,；;\n]+/).map(field => field.trim()).filter(Boolean);
  const details = (canRequest ? products : task?.products ?? products).flatMap(product => product.entries);
  const completedEntries = task?.products.flatMap(product => product.entries)
    .filter(entry => Object.keys(task.results[entry.id] ?? {}).length > 0) ?? [];

  async function submit() {
    if (busy || !canRequest || !details.length || !fields.length || !selectedPerson) return;
    setBusy(true);
    setError("");
    setConfirmation("");
    try {
      const result = await requestQuoteCosting(quoteId, fields, selectedPerson);
      setTask(result.request);
      setProducts(result.products);
      setDesigners(result.designers ?? []);
      const saved = result.request;
      setPerson(saved?.assigneeId ?? "");
      setFieldText(saved?.fields.join("、") ?? fieldText);
      if (saved) {
        setConfirmation(saved.state === "done" ? "这项协同已完成，可查看核算结果。"
          : saved.id === task?.id && saved.revision === task.revision
            ? `已发送给${saved.assignee}，可在技术工作台的「协同跟进」查看。`
            : `申请已提交，已发送给${saved.assignee}。`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "申请失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <DialogContent className="arc-workbench-theme sel-dialog quote-costing-dialog" title="技术协同" description={code}>
      {task === undefined && !error && <p><TimedLoad compact label="正在读取技术核算" /></p>}
      {task && task.state !== "pending" && <p role="status">{costingStatus[task.state]}</p>}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        {task !== undefined && <div className="quote-costing-request-fields">
          <label className="quote-costing-request-label" htmlFor="quote-costing-person">技术人员</label>
          <select id="quote-costing-person" value={canRequest ? selectedPerson : task?.assigneeId ?? ""} required
            disabled={busy || !canRequest || !designers.length} onChange={event => { setPerson(event.target.value); setConfirmation(""); }}>
            <option value="">{canRequest ? designers.length ? "请选择技术人员" : "暂无可选技术人员" : "未指定"}</option>
            {(canRequest ? designers : task?.assigneeId ? [{ id: task.assigneeId, name: task.assignee }] : [])
              .map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
          <span className="quote-costing-request-label">明细</span>
          <div className="quote-costing-request-items" aria-label="明细">
            {details.length ? details.map(entry => <span key={entry.id} title={entry.specification}>{costingEntryLabel(entry)}</span>)
              : <span>请先保存柜体或附件明细。</span>}
          </div>
          <label className="quote-costing-request-label" htmlFor="quote-costing-fields">核算信息</label>
          <div>
            <input id="quote-costing-fields" value={fieldText} onChange={event => { setFieldText(event.target.value); setConfirmation(""); }}
              disabled={busy || !canRequest} maxLength={1550} autoComplete="off" required
              placeholder="例如：重量、板厚" aria-describedby={canRequest ? "quote-costing-fields-help" : undefined} />
            {canRequest && <small id="quote-costing-fields-help">填写需要技术核算的项目，用顿号或逗号分隔。</small>}
          </div>
        </div>}
        {task && completedEntries.length > 0 && <details className="quote-costing-saved">
          <summary>已回填的核算结果</summary>
          <div className="quote-costing-saved-table">
            <WorkbenchTable aria-label="核算结果">
              <thead><tr><th scope="col">明细</th>{task.fields.map(field => <th key={field} scope="col">{field}</th>)}</tr></thead>
              <tbody>{completedEntries.map(entry => <tr key={entry.id}>
                <th scope="row">{costingEntryLabel(entry)}</th>
                {task.fields.map((field, column) => {
                  const value = task.results[entry.id]?.[column];
                  return <td key={field}>{value ? [value, costingFieldUnit(field)].filter(Boolean).join(" ") : "—"}</td>;
                })}
              </tr>)}</tbody>
            </WorkbenchTable>
          </div>
        </details>}
        {confirmation && <p role="status">{confirmation}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="sel-dialog-actions">
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onClose}>{task ? "关闭" : "取消"}</Button>
          {task === undefined && error && <Button type="button" size="sm" onClick={() => retry(attempt + 1)}>重试</Button>}
          {canRequest && task !== undefined && <Button type="submit" size="sm" variant="primary"
            disabled={busy || !fields.length || !details.length || !selectedPerson}>
            {busy ? "提交中…" : task ? "按当前明细申请" : "确认申请"}
          </Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
