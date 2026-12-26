import { WorkbenchTable } from "./workbench-table";
import { useState } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Textarea } from "./arc/textarea/textarea";
import { configurationChangeLabel, decideCabinetChange, type EngineeringSummary } from "./engineering-api";
import { explain, type SelectionDoc } from "./selection-api";

export function QuoteConfigurationReview({ review, onDecided, readOnly = false }: {
  review: EngineeringSummary;
  readOnly?: boolean;
  onDecided: (doc: SelectionDoc) => void;
}) {
  const [open, setOpen] = useState(false);
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = review.change;
  if (!change) return null;

  async function decide(action: "approve" | "return") {
    if (!change || busy) return;
    setBusy(true);
    setError("");
    try {
      const doc = await decideCabinetChange(review.id, change.id, action, note);
      setOpen(false);
      onDecided(doc);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(false);
    }
  }

  const pending = !readOnly && change.state === "pending" && review.state === "working";
  return <div className="sel-change-status" aria-label="工程变更">
    <span>{configurationChangeLabel[change.state]}</span>
    <Button size="sm" variant={pending ? "primary" : "secondary"} onClick={() => {
      setReturning(false); setNote(""); setError(""); setOpen(true);
    }}>{pending ? "审批变更" : "查看变更"}</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent className="arc-workbench-theme eng-config-dialog eng-approval-dialog"
        title={pending ? "审批工程变更" : "工程变更详情"}
        description={review.drawingRevision + " · " + change.author}>
        <div className="eng-config-dialog-body">
          <p>{change.reason}</p>
          <WorkbenchTable className="eng-config-diff">
            <thead><tr><th>项目</th><th>原值</th><th>申请值</th></tr></thead>
            <tbody>{change.differences.map((entry, index) => <tr key={entry.label + "-" + index}>
              <th scope="row">{entry.label}</th><td>{entry.before}</td><td>{entry.after}</td>
            </tr>)}</tbody>
          </WorkbenchTable>
          {change.decisionNote && <p>{change.decisionNote}</p>}
          {returning && <Textarea label="退回原因" value={note} maxLength={1600}
            onChange={event => setNote(event.target.value)} />}
          {error && <p role="alert" className="eng-config-error">{error}</p>}
        </div>
        <div className="eng-config-dialog-actions">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>关闭</Button>
          {pending && (returning
            ? <Button size="sm" variant="primary" disabled={busy || !note.trim()} loading={busy}
              onClick={() => void decide("return")}>确认退回</Button>
            : <>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setReturning(true)}>退回修改</Button>
              <Button size="sm" variant="primary" disabled={busy} loading={busy}
                onClick={() => void decide("approve")}>同意变更</Button>
            </>)}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
