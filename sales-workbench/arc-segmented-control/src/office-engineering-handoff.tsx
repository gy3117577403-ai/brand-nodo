import { WorkbenchTable } from "./workbench-table";
import { upload } from "./work-progress";
import { useState, type FormEvent } from "react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Textarea } from "./arc/textarea/textarea";
import { workspaceApiOrigin, type SelectionDoc, type SelectionLine } from "./selection-api";

const states = { pending: "待接收", working: "处理中", supplement: "待补资料", done: "已核对", superseded: "已换版" };
const changeStates: Record<string, string> = {
  pending: "待销售审批", applying: "正在生成", applied: "已应用", rejected: "已退回", failed: "生成失败", superseded: "已换版",
};
type Mode = "send" | "supplement" | "change";

async function updateEngineering(path: string, data: object | FormData): Promise<SelectionDoc> {
  const multipart = data instanceof FormData;
  const endpoint = workspaceApiOrigin + "/api/engineering" + path;
  const reply = multipart ? await upload(endpoint, data, { "X-NODO-Request": "engineering" }) : await fetch(endpoint, {
    method: "POST",
    headers: { "X-NODO-Request": "engineering", "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const doc = await reply.json().catch(() => null);
  if (!reply.ok || !Array.isArray(doc?.lines)) throw new Error(doc?.error || "暂时无法保存技术交接。");
  return doc;
}

export function OfficeEngineeringHandoff({ quoteId, line, disabled, onChanged, initialChange }: {
  quoteId: string;
  line: SelectionLine;
  disabled: boolean;
  onChanged: (doc: SelectionDoc) => void;
  initialChange?: string;
}) {
  const review = line.engineering;
  const change = review?.change;
  const originals = line.files.filter(file => file.revisionLabel && file.revisionLabel.toUpperCase() === line.revisionLabel?.toUpperCase()
    && !file.engineeringSupplement);
  const canSend = (!review || review.state === "superseded") && line.status === "confirmed";
  const canSupplement = review?.state === "supplement" && review.returnKind !== "revision";
  const canDecide = !disabled && review?.state === "working" && change?.state === "pending";
  const [mode, setMode] = useState<Mode | undefined>(
    canDecide && initialChange && change?.id === initialChange ? "change" : undefined);
  const [original, setOriginal] = useState("");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [uploads, setUploads] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);
  if (!canSend && !review) return null;

  function open(next: Mode) {
    setOriginal(originals[0]?.id ?? "");
    setDue("");
    setNote("");
    setUploads([]);
    setError("");
    setReturning(false);
    setMode(next);
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      let result: SelectionDoc;
      const task = review ? "/" + encodeURIComponent(review.id) : "";
      if (mode === "send") {
        result = await updateEngineering("", { quoteId, lineId: line.key, revision: line.revision, fileId: original, note, due });
      } else if (mode === "supplement" && review) {
        const form = new FormData();
        const files = uploads.map((file, index) => {
          const part = "f" + index;
          form.append(part, file, file.name);
          return { part, name: file.name };
        });
        form.append("quote", JSON.stringify({ version: review.version, note, files }));
        result = await updateEngineering(task + "/supplement", form);
      } else if (canDecide && change) {
        result = await updateEngineering(task + "/changes/" + encodeURIComponent(change.id),
          { action: returning ? "return" : "approve", note });
      } else return;
      setMode(undefined);
      onChanged(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "暂时无法保存技术交接。");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "send" ? "交技术核对" : mode === "supplement" ? "补资料并重提" : "工程变更";
  return <section className="sel-surface-fields" aria-label="技术核对">
    <h3>技术核对</h3>
    {review && <p>{[states[review.state], review.drawingRevision, review.assignee].filter(Boolean).join(" · ")}</p>}
    {review?.returnNote && <p>{review.returnNote}</p>}
    {review?.conclusion && <p>{review.conclusion}</p>}
    {canSend && <Button size="sm" variant="secondary" disabled={disabled || !originals.length}
      onClick={() => open("send")}>交技术核对</Button>}
    {canSend && !originals.length && <p>请先上传当前图版的主原图。</p>}
    {canSupplement && <Button size="sm" variant="secondary" disabled={disabled} onClick={() => open("supplement")}>补资料并重提</Button>}
    {review?.state === "supplement" && review.returnKind === "revision" && <p>请更换主原图并确认选型后重新交接。</p>}
    {change && <p>{changeStates[change.state] ?? "工程变更"} <Button size="sm" variant="secondary"
      onClick={() => open("change")}>{canDecide ? "审批变更" : "查看变更"}</Button></p>}
    <Dialog open={Boolean(mode)} onOpenChange={value => { if (!value && !busy) setMode(undefined); }}>
      <DialogContent className="arc-workbench-theme sel-dialog" title={title} description={line.name}
        closeLabel="关闭" style={mode === "change" ? { width: "min(820px, calc(100vw - 32px))" } : undefined}>
        <form className="form-body form-grid" style={{ gridTemplateColumns: "minmax(0, 1fr)", overflowWrap: "anywhere" }} onSubmit={send}>
          {mode === "send" && <>
            <label>主原图<select value={original} onChange={event => setOriginal(event.currentTarget.value)}>
              {originals.map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
            </select></label>
            <Input type="date" label="技术核对期限" value={due} onChange={event => setDue(event.currentTarget.value)} />
          </>}
          {mode === "supplement" && <label>补件文件<input type="file" multiple
            onChange={event => setUploads(Array.from(event.currentTarget.files ?? []))} /></label>}
          {mode === "change" && change && <>
            <p>{change.reason}</p>
            <WorkbenchTable style={{ minWidth: 0, width: "100%", tableLayout: "fixed" }}>
              <thead><tr><th>参数</th><th>原值</th><th>新值</th></tr></thead>
              <tbody>{change.differences.map((row, index) => <tr key={index}>
                <th scope="row">{row.label}</th><td>{row.before}</td><td>{row.after}</td>
              </tr>)}</tbody>
            </WorkbenchTable>
            {change.decisionNote && <p>{change.decisionNote}</p>}
          </>}
          {(mode !== "change" || returning) && <Textarea
            label={mode === "send" ? "要核对的问题" : mode === "supplement" ? "补件说明" : "退回原因"}
            required maxLength={1600} value={note} onChange={event => setNote(event.currentTarget.value)} />}
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions" style={{ flexWrap: "wrap" }}>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setMode(undefined)}>取消</Button>
            {mode === "change" && canDecide && !returning && <Button type="button" variant="secondary"
              disabled={busy} onClick={() => setReturning(true)}>退回修改</Button>}
            {(mode !== "change" || canDecide) && <Button type="submit" variant="primary" loading={busy}
              disabled={busy || (mode !== "change" || returning) && !note.trim() || mode === "supplement" && !uploads.length}>
              {mode === "change" ? returning ? "确认退回" : "同意变更" : title}
            </Button>}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
