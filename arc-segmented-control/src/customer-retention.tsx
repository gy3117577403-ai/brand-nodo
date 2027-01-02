import { useState, type FormEvent } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { notifyChanges, request, type Customer } from "./customers-api";

export type Retention = {
  state: "current" | "review" | "lost";
  lastOrderOn?: string;
  lastContactOn?: string;
  manualOn?: string;
  manualNext?: string;
  lastFollowupOn?: string;
  lastMaintenanceOn?: string;
  losses: string[];
  lastLoss?: { on: string; by: string; reason: string };
};

export function CustomerRetention({ customer, onConfirmed }: {
  customer: Customer;
  onConfirmed: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const record = customer.retention;
  if (!record || record.state === "current") return null;
  const lastActivity = [record.lastContactOn, record.lastFollowupOn, record.lastMaintenanceOn]
    .filter(Boolean).sort().at(-1);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const result = await request<{ message: string }>("/" + customer.id + "/action", "POST", {
        action: "confirmLoss", revision: customer.revision, lastOrderOn: record?.lastOrderOn, reason: reason.trim(),
      });
      notifyChanges();
      setEditing(false);
      setReason("");
      onConfirmed(result.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "确认失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return <section className="customer-profile-block" aria-label="客户维护提醒">
    {record.state === "lost" ? <>
      <h3>已确认流失</h3>
      {record.lastLoss && <p>{record.lastLoss.on} · {record.lastLoss.by} · {record.lastLoss.reason}</p>}
    </> : <>
      <h3>客户维护提醒</h3>
      <p>近 90 天没有新增订单、有效沟通或维护记录，请核实客户近况。</p>
      <p>最近确认订单 {record.lastOrderOn || "—"} · 最近沟通或维护 {lastActivity || "—"}</p>
      {customer.canEdit && <><Button size="sm" variant="secondary" onClick={() => setEditing(true)}>核实后确认流失</Button>
      <Dialog open={editing} onOpenChange={open=>{if(!saving)setEditing(open);}}>
        <DialogContent className="arc-workbench-theme ci-dialog" title="确认流失" description={customer.name} closeLabel="关闭">
        <form onSubmit={confirm}>
        <label>确认流失依据 <input value={reason} required maxLength={1000}
          onChange={event => setReason(event.target.value)} /></label>
        <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => setEditing(false)}>取消</Button>
        <Button type="submit" size="sm" disabled={saving || !reason.trim()}>{saving ? "提交中" : "确认流失"}</Button>
        {error && <p role="alert">{error}</p>}
      </form></DialogContent></Dialog></>}
    </>}
  </section>;
}
