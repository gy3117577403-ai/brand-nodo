import { newRecordId } from "./record-id";
import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { addressTypes, customerLabel, newContact, normalizedName, saveCustomer, type Address, type Contact, type Customer } from "./customers-api";

type Props = {
  initial: Customer; customers: Customer[]; compact?: boolean;
  onSaved: (c: Customer) => void; onCancel: () => void;
  onConflict: () => void; onBusy?: (busy: boolean) => void;
};

export function CustomerEditor({ initial, compact = false, customers, onSaved, onCancel, onConflict, onBusy }: Props) {
  const [draft, setDraft] = useState<Customer>(() => ({
    ...initial, contacts: initial.contacts.length ? initial.contacts : [{ ...newContact(), isDefault: true }]
  }));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const [sameName, setSameName] = useState(false);
  const [serverDuplicate, setServerDuplicate] = useState(false);
  const form = useRef<HTMLElement>(null);
  const duplicates = customers.filter(c => c.id !== draft.id && normalizedName(c.name) === normalizedName(draft.name));
  const showDuplicates = serverDuplicate || duplicates.length > 0 && (!initial.revision || normalizedName(initial.name) !== normalizedName(draft.name));
  const update = (fields: Partial<Customer>) => { setDraft(v => ({ ...v, ...fields })); setError(""); };
  function contact(id: string, change: Partial<Contact>) {
    update({ contacts: draft.contacts.map(p => p.id === id ? { ...p, ...change } : change.isDefault ? { ...p, isDefault: false } : p) });
  }
  function address(id: string, change: Partial<Address>) {
    const kind = draft.addresses.find(a => a.id === id)?.kind;
    update({ addresses: draft.addresses.map(a => a.id === id ? { ...a, ...change } :
      change.isDefault && a.kind === kind ? { ...a, isDefault: false } : a) });
  }
  async function save() {
    if (savingRef.current) return;
    if (!draft.name.trim()) {
      setError("请填写客户全称。"); form.current?.querySelector<HTMLInputElement>('[name="customerFullName"]')?.focus(); return;
    }
    if (showDuplicates && !sameName) { setError("请核对同名档案，或确认是另一家客户。"); return; }
    const contacts = draft.contacts.filter(p => [p.name,p.phone,p.email,p.role].some(v => v.trim()));
    if (contacts.some(p => !p.name.trim())) { setError("请为已填联系方式补上联系人姓名或部门。"); return; }
    if (contacts.some(p => p.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()))) {
      setError("请核对联系人邮箱。"); return;
    }
    if (draft.addresses.some(a => !a.address.trim())) { setError("请补全地址，或移除空白地址。"); return; }
    savingRef.current = true; setSaving(true); onBusy?.(true);
    try { onSaved(await saveCustomer({ ...draft, contacts }, sameName)); }
    catch (e) {
      const message = e instanceof Error ? e.message : "未能保存客户档案。";
      setError(message);
      if (message.includes("同名")) setServerDuplicate(true);
      if (message.includes("同名") || message.includes("已被更新")) onConflict();
    } finally { savingRef.current = false; setSaving(false); onBusy?.(false); }
  }
  return <section className={"customer-editor" + (compact ? " customer-editor-compact" : "")} ref={form}
    aria-label={initial.revision ? "编辑客户资料" : "建立客户档案"}
    onKeyDown={e => {
      if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement && e.target.type !== "checkbox") {
        e.preventDefault(); void save();
      }
    }}>
    <header><h3>{initial.revision ? "编辑客户资料" : "新建客户"}</h3></header>
    <fieldset disabled={saving} className="customer-form-body">
      <div className="customer-fields">
        <Input name="customerFullName" label="客户全称" required autoFocus autoComplete="organization" maxLength={500} value={draft.name}
          onChange={e => { update({ name: e.target.value }); setSameName(false); setServerDuplicate(false); }}/>
        <Input label="地区" placeholder="省 / 市" value={draft.region} onChange={e => update({ region: e.target.value })}/>
        {!compact && <>
          <Input label="客户简称" value={draft.alias} onChange={e => update({ alias: e.target.value })}/>
          <Input label="税号" value={draft.taxId} onChange={e => update({ taxId: e.target.value })}/>
          <label>合作状态<select value={draft.status} onChange={e => update({ status: e.target.value })}><option>跟进中</option><option>合作中</option></select></label>
          <label className="customer-check"><input type="checkbox" checked={draft.priority} onChange={e => update({ priority: e.target.checked })}/>重点客户</label>
        </>}
      </div>
      {showDuplicates && <div className="customer-duplicates">
        <strong>已有同名档案</strong>
        {duplicates.map(c => <button type="button" key={c.id} onClick={() => onSaved(c)}>选用 {customerLabel(c)}</button>)}
        <label className="customer-check"><input type="checkbox" checked={sameName} onChange={e => setSameName(e.target.checked)}/>确认是另一家同名客户</label>
      </div>}
      {!compact && <div className="customer-editor-label"><h4>联系人</h4><button type="button" onClick={() => update({ contacts: [...draft.contacts, newContact()] })}><Plus size={14}/>添加联系人</button></div>}
      {draft.contacts.map((p, i) => <div className="customer-fields customer-child" key={p.id}>
        <Input label={compact ? "联系人" : "联系人姓名或部门"} value={p.name} onChange={e => contact(p.id, { name: e.target.value })}/>
        <Input type="tel" label="电话" value={p.phone} onChange={e => contact(p.id, { phone: e.target.value })}/>
        <Input type="email" label="邮箱" value={p.email} onChange={e => contact(p.id, { email: e.target.value })}/>
        {!compact && <>
          <Input label="职责" placeholder="如采购、技术" value={p.role} onChange={e => contact(p.id, { role: e.target.value })}/>
          <label className="customer-check"><input type="checkbox" checked={p.isDefault} onChange={e => contact(p.id, { isDefault: e.target.checked })}/>主联系人</label>
          <button className="customer-remove" type="button" aria-label={"移除联系人 " + (p.name || i + 1)} onClick={() => update({ contacts: draft.contacts.filter(c => c.id !== p.id) })}><X size={15}/>移除</button>
        </>}
      </div>)}
      {!compact && <>
        <div className="customer-editor-label"><h4>地址</h4><button type="button" onClick={() => update({ addresses: [...draft.addresses,
          { id: newRecordId(), kind: "delivery", label: "", address: "", isDefault: !draft.addresses.some(a => a.kind === "delivery") }] })}><Plus size={14}/>添加地址</button></div>
        {draft.addresses.map((a,i) => <div key={a.id} className="customer-fields customer-child">
          <label>地址类型<select value={a.kind} onChange={e => address(a.id, { kind:e.target.value as Address["kind"], isDefault:false })}>
            {Object.entries(addressTypes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <Input label="地址名称" value={a.label} onChange={e => address(a.id, { label:e.target.value })}/>
          <label className="customer-full">详细地址<input value={a.address} onChange={e => address(a.id, { address:e.target.value })}/></label>
          <label className="customer-check"><input type="checkbox" checked={a.isDefault} onChange={e => address(a.id,{ isDefault:e.target.checked })}/>本类默认地址</label>
          <button className="customer-remove" type="button" aria-label={"移除地址 " + (a.label || i + 1)} onClick={() => update({ addresses: draft.addresses.filter(item => item.id !== a.id) })}><X size={15}/>移除</button>
        </div>)}
        <label>商务备注<textarea rows={2} maxLength={4000} value={draft.notes} onChange={e => update({ notes:e.target.value })}/></label>
      </>}
    </fieldset>
    {error && <p role="alert" className="customer-error">{error}</p>}
    <footer><Button type="button" size="sm" variant="secondary" disabled={saving} onClick={onCancel}>{initial.revision ? "取消编辑" : "取消建档"}</Button>
      <Button type="button" size="sm" className="customer-primary" loading={saving} onClick={() => void save()}>{compact ? "建档并选用" : initial.revision ? "保存修改" : "建立档案"}</Button></footer>
  </section>;
}
