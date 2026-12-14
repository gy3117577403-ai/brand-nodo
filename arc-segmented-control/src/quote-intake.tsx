import { newRecordId } from "./record-id";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ChevronDown, FileStack, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import FileDropzone from "./arc/file-dropzone/file-dropzone";
import { Input } from "./arc/input/input";
import { Combobox } from "./arc/combobox/combobox";
import { CustomerEditor } from "./customer-editor";
import { available, customerLabel, defaultContact, newCustomer, normalizedName, searchTerms, useCustomers, type Contact, type Customer } from "./customers-api";
import { Textarea } from "./arc/textarea/textarea";
import { draftQuoteDrawings, openSelection, type Original, type SelectionDoc } from "./selection-api";
import { asSalesDraft, loadIntake, rememberQuoteCode, saveIntake, type IntakeKind, type IntakeLine, type IntakeSource, type SalesDraft } from "./quote-intake-store";
import "./quote-intake.css";

interface IntakeOptions {
  owner: string;
  ownerId: string;
  company: string;
  companyId: string;
  getInquiries: () => SalesDraft[];
  getProjects: () => IntakeSource[];
  onCreated: (draft: SalesDraft, selection?: SelectionDoc) => void;
}
interface Session {
  id: string;
  kind: IntakeKind;
  trigger: HTMLElement | null;
  projects: IntakeSource[];
  inquiries: SalesDraft[];
  customer?: Customer;
  customerName?: string;
  draft?: SalesDraft;
}
const acceptedFiles = ".pdf,.dxf,.dwg,.step,.stp,.png,.jpg,.jpeg,.webp";
const makeLine = (number: number): IntakeLine => ({
  key: newRecordId(), number, name: "", quantity: "1", unit: "件",
  material: "", thickness: "", requirements: "", revision: "", files: []
});
const lineLabel = (number: number) => "明细 " + String(number).padStart(2, "0");

// Keep internal notes, source identifiers and other contacts out of the business snapshot.
function partyContact(person?: Contact | null) {
  if (!person) return null;
  const { id, name, role, department, phone, mobile, email, isDefault } = person;
  return { id, name, role, department, phone, mobile, email, isDefault };
}

function QuickQuoteIntake({ open, session, options, close }: {
  open: boolean; session: Session; options: IntakeOptions; close: () => void;
}) {
  const [name, setName] = useState(session.customer?.name ?? session.customerName ?? "");
  const directory = useCustomers(open);
  const linked = session.customer?.name === name.trim() ? session.customer : undefined;
  const match = linked && (directory.loaded ? directory.items.find(c => c.id === linked.id) : linked);
  const blocked = linked ? !match || !available(match) || match.name !== linked.name :
    directory.items.some(c => !available(c) && normalizedName(c.name) === normalizedName(name));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const saved = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const customerName = name.trim();
    if (!customerName) {
      setError("请输入客户名称。");
      input.current?.focus();
      return;
    }
    if (blocked || (linked && !directory.loaded)) {
      setError(blocked ? "客户已停用、待分配或资料有变，请返回档案核对。" :
        directory.error || "正在核对客户档案，请稍后再试。");
      input.current?.focus();
      return;
    }
    locked.current = true;
    setSaving(true);
    setError("");
    try {
      const contact = match ? defaultContact(match) : undefined;
      const draft = await saveIntake({
        requestId: session.id, kind: "quote", ownerId: options.ownerId, companyId: options.companyId,
        owner: options.owner, company: options.company, customer: customerName,
        customerId: match?.id, contactId: contact?.id,
        customerSnapshot: match ? { name: match.name, code: match.code, contact: partyContact(contact),
          addresses: match.addresses.filter(address => address.isDefault) } : undefined,
        project: null, source: "", due: "", lines: []
      });
      saved.current = true;
      close();
      options.onCreated(asSalesDraft(draft));
    } catch {
      setError("无法保存报价草稿，请检查此浏览器的存储空间后重试。");
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  return <Dialog open={open} onOpenChange={value => { if (!value && !locked.current) close(); }}>
    <DialogContent id="sales-create-dialog" className="arc-workbench-theme quick-quote-intake" title="新建报价"
      onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!saved.current && session.trigger?.isConnected) session.trigger.focus({ preventScroll: true });
      }}>
      <form id="sales-create-form" className="quick-quote-form" onSubmit={submit} noValidate>
        <Input ref={input} label="客户名称" placeholder="输入客户名称" value={name} maxLength={200} required disabled={saving} aria-invalid={Boolean(error)}
          onChange={event => { setName(event.currentTarget.value); setError(""); }} />
        {match && !blocked && <p className="crm-quote-link">{["已关联 " + match.code, defaultContact(match)?.name].filter(Boolean).join(" · ")}</p>}
        {linked && directory.error && <button type="button" className="customer-text-button" onClick={()=>void directory.reload()}>重新核对档案</button>}
        {error && <p className="intake-error" role="alert">{error}</p>}
        <div className="quick-quote-actions">
          <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={close}>取消</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>创建草稿</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function DrawingFiles({ line, onChange }: { line: IntakeLine; onChange: (files: File[]) => void }) {
  const [items] = useState(() => line.files.map((file, index) => ({
    id: line.key + "-" + index, name: file.name, size: file.size, file,
    preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined
  })));
  useEffect(() => () => {
    for (const item of items) if (item.preview) URL.revokeObjectURL(item.preview);
  }, [items]);
  return <FileDropzone accept={acceptedFiles} maxFiles={Infinity} multiple compactAt={2}
    label="选择或拖入图纸" description="PDF、DWG、DXF、STEP 或图片" dropLabel="松开以添加原图" note="可多选，保留原始文件"
    defaultItems={items} onFilesChange={onChange}/>;
}

function QuoteIntake({ open, session, options, close }: {
  open: boolean; session: Session; options: IntakeOptions; close: () => void;
}) {
  const directory = useCustomers(open);
  const [known, setKnown] = useState<Customer | undefined>(session.customer);
  const [customerId, setCustomerId] = useState(session.draft?.intake.customerId ?? session.customer?.id ?? "");
  const [contactId, setContactId] = useState(session.draft?.intake.contactId ?? (session.customer ? defaultContact(session.customer)?.id ?? "" : ""));
  const [query, setQuery] = useState("");
  const [legacyName, setLegacyName] = useState(session.draft?.customer ?? "");
  const [creating, setCreating] = useState<Customer | null>(null);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const visible = known && !directory.loaded && !directory.items.some(c => c.id === known.id) ? [known, ...directory.items] : directory.items;
  const customers = visible.filter(c => !c.paused && !c.poolTeam).map(c =>
    c.contacts.some(p => p.paused) ? { ...c, contacts:c.contacts.filter(p=>!p.paused) } : c);
  const customer = customers.find(c => c.id === customerId);
  const contact = customer?.contacts.find(p => p.id === contactId);
  const [source, setSource] = useState("");
  const [due, setDue] = useState("");
  const [project, setProject] = useState<IntakeSource | null>(null);
  const [originId, setOriginId] = useState("");
  const [pendingImport, setPendingImport] = useState<SalesDraft | null>(null);
  const [lines, setLines] = useState<IntakeLine[]>(() => [makeLine(1)]);
  const [activeKey, setActiveKey] = useState(() => lines[0].key);
  const [drawings, setDrawings] = useState<Original[]>([]);
  const [drawingTargets, setDrawingTargets] = useState<Record<string, string>>({});
  const [drawingError, setDrawingError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const didSave = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const nextNumber = useRef(2);
  const line = lines.find(item => item.key === activeKey)!;
  const isInquiry = session.kind === "inquiry";
  const fileCount = drawings.length + lines.reduce((count, item) => count + item.files.length, 0);
  const draftId = session.draft?.intake.requestId;
  useEffect(() => {
    if (!open || !draftId) return;
    let current = true;
    setDrawingError("");
    void draftQuoteDrawings(draftId).then(files => {
      if (current) setDrawings(files);
    }).catch(() => {
      if (current) setDrawingError("暂时无法读取待关联图纸。");
    });
    return () => { current = false; };
  }, [open, draftId]);

  function chooseCustomer(c?: Customer) {
    setKnown(c); setCustomerId(c?.id ?? ""); setContactId(c ? defaultContact(c)?.id ?? "" : "");
    setQuery(""); setLegacyName(""); setCreating(null);
    clearError("customer");
  }
  function importInquiry(draft: SalesDraft) {
    const receipt = draft.intake;
    const imported = receipt.lines.map(item => ({ ...item, originLineKey: item.key, key: newRecordId() }));
    setCustomerId(receipt.customerId ?? ""); setContactId(receipt.contactId ?? "");
    setLegacyName(receipt.customerId ? "" : receipt.customer || ""); setQuery(""); setCreating(null);
    setDue(receipt.due);
    setSource(receipt.source);
    setProject(receipt.project);
    setOriginId(draft.id);
    setLines(imported);
    setActiveKey(imported[0].key);
    nextNumber.current = Math.max(...imported.map(item => item.number)) + 1;
    setErrors({});
    setPendingImport(null);
  }

  function chooseInquiry(id: string) {
    const draft = session.inquiries.find(item => item.id === id);
    if (!draft) return;
    const hasInput = customerId || legacyName || query || creating || due || source || project || lines.length > 1 || lines.some(item =>
      item.name || item.files.length || item.material || item.requirements || item.revision || item.thickness || item.quantity !== "1" || item.unit !== "件");
    if (hasInput) setPendingImport(draft);
    else importInquiry(draft);
  }

  function clearError(field: string) {
    setErrors(previous => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function patchLine(patch: Partial<IntakeLine>) {
    setLines(previous => previous.map(item => item.key === line.key ? { ...item, ...patch } : item));
    for (const field of Object.keys(patch)) clearError(line.key + field);
  }

  function focusField(id: string) {
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  function addLine() {
    const item = makeLine(nextNumber.current++);
    setLines(previous => [...previous, item]);
    setActiveKey(item.key);
    focusField("intake-name");
  }

  function removeLine() {
    const position = lines.indexOf(line);
    const rest = lines.filter(item => item.key !== line.key);
    setActiveKey(rest[Math.min(position, rest.length - 1)].key);
    setLines(rest);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current || pendingImport || creating) return;
    const originalParty = session.draft?.intake;
    if (customerId && visible.some(c=>c.id === customerId && (c.paused || c.poolTeam ||
      c.contacts.some(p=>p.id===contactId && p.paused)))) {
      setErrors({customer:"客户或联系人已停用或待分配，请重新选择。"}); focusField("intake-customer"); return;
    }
    const retainedParty = !customer && customerId && originalParty?.customerId === customerId
      && (originalParty.contactId ?? "") === contactId ? originalParty : undefined;
    const mayUseName = !customerId && !query.trim() && (isInquiry || Boolean(legacyName.trim()));
    if ((!customer && !retainedParty && !mayUseName) || (contactId && !contact && !retainedParty)) {
      setErrors({ customer: contactId && customer ? "请重新选择本单联系人" : "请选择客户档案或新建客户" });
      focusField("intake-customer");
      return;
    }
    for (const item of lines) {
      const invalid = !item.name.trim() ? ["name", "请填写产品或零件名称"]
        : !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0 ? ["quantity", "数量须大于 0"]
        : item.thickness !== "" && (!Number.isFinite(Number(item.thickness)) || Number(item.thickness) <= 0) ? ["thickness", "板厚须大于 0"] : null;
      if (invalid) {
        setActiveKey(item.key);
        setErrors({ [item.key + invalid[0]]: invalid[1] });
        if (invalid[0] === "thickness") form.current?.querySelector("details")?.setAttribute("open", "");
        focusField("intake-" + invalid[0]);
        return;
      }
    }
    locked.current = true;
    setSaving(true);
    setErrors({});
    let draft: SalesDraft;
    let selection: SelectionDoc | undefined;
    try {
      const lineKeys = new Set(lines.map(item => item.key));
      const saved = await saveIntake({
        requestId: session.id, kind: session.kind, originInquiryId: originId || undefined,
        ownerId: options.ownerId, companyId: options.companyId, owner: options.owner, company: options.company,
        customer: customer?.name ?? retainedParty?.customer ?? (session.draft ? legacyName : ""),
        customerId: customer?.id ?? retainedParty?.customerId ?? (session.draft ? undefined : null),
        contactId: contact?.id ?? retainedParty?.contactId ?? null,
        customerSnapshot: customer ? { name: customer.name, code: customer.code, contact: partyContact(contact),
          addresses: customer.addresses.filter(a => a.isDefault) } : retainedParty?.customerSnapshot, project, source, due,
        lines: lines.map(item => ({ ...item, name: item.name.trim(), material: item.material.trim(),
          requirements: item.requirements.trim(), revision: item.revision.trim() })),
        drawingAssignments: drawings.flatMap(drawing => {
          const lineKey = drawingTargets[drawing.id];
          return lineKeys.has(lineKey) ? [{ drawingId: drawing.id, lineKey }] : [];
        })
      });
      draft = asSalesDraft(saved);
      if (saved.kind === "quote") {
        try { selection = await openSelection(draft); }
        catch { /* The original stays in IndexedDB and registration retries when the line is opened. */ }
        if (selection) {
          draft.id = selection.code;
          await rememberQuoteCode(saved, selection.code).catch(() => {});
        }
      }
    } catch {
      setErrors({ save: "未能保存到此浏览器。请检查可用存储空间后重试，已填内容仍在。" });
      return;
    } finally {
      locked.current = false;
      setSaving(false);
    }
    didSave.current = true;
    close();
    options.onCreated(draft, selection);
  }

  return <Dialog open={open} onOpenChange={value => { if (!value && !locked.current && !savingCustomer) close(); }}>
    <DialogContent id="sales-create-dialog" className="arc-workbench-theme intake-dialog"
      title={isInquiry ? "新建询价" : "补录报价资料"} description={options.company + "  /  销售负责人 " + options.owner}
      onOpenAutoFocus={event => {
        event.preventDefault();
        const dialog = form.current?.closest('[role="dialog"]');
        dialog?.querySelector('button[aria-label="Close dialog"]')?.setAttribute("aria-label", "关闭窗口");
        const heading = dialog?.querySelector<HTMLElement>("h2");
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      }}
      onEscapeKeyDown={event => {
        if (form.current?.querySelector('#intake-customer[aria-expanded="true"]')) event.preventDefault();
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!didSave.current && session.trigger?.isConnected && session.trigger.getClientRects().length) session.trigger.focus({ preventScroll: true });
      }}>
      <form id="sales-create-form" className="intake-form" ref={form} onSubmit={submit} noValidate>
        <fieldset className="intake-scroll" disabled={saving} aria-label="草稿资料">
          <div className="intake-main">
            <section className="intake-section" aria-labelledby="intake-customer-title">
              <div className="intake-section-head"><h3 id="intake-customer-title">客户与交期</h3>
                {!isInquiry && session.inquiries.length > 0 && <select className="intake-import" aria-label="从已有询价带入" value={originId}
                  onChange={event => chooseInquiry(event.target.value)}>
                  <option value="" disabled>从已有询价带入</option>
                  {session.inquiries.map(item => <option key={item.id} value={item.id}>{item.id} · {item.customer} · {item.subject}</option>)}
                </select>}
              </div>
              {pendingImport && <div className="intake-import-confirm" role="group" aria-label="确认带入询价">
                <span>使用 {pendingImport.id} 的客户、明细和原图替换已填内容？</span>
                <button type="button" onClick={() => setPendingImport(null)}>保留已填内容</button>
                <button type="button" onClick={() => importInquiry(pendingImport)}>确认带入</button>
              </div>}
              {creating ? <CustomerEditor key={creating.id} compact initial={creating} customers={customers}
                onBusy={setSavingCustomer} onConflict={directory.reload}
                onCancel={() => { setCreating(null); focusField("intake-add-customer"); }}
                onSaved={c => { chooseCustomer(c); void directory.reload(); focusField(c.contacts.length ? "intake-contact" : "intake-name"); }}/> :
                <div className="intake-party-picker">
                  <Combobox id="intake-customer" label="客户名称" placeholder="搜索全称、简称、编号或联系人" value={customerId}
                    aria-required={!isInquiry} aria-invalid={Boolean(errors.customer)} emptyMessage={directory.error ? "未能读取客户" : directory.loaded ? "没有匹配的客户" : "正在读取客户…"}
                    options={customers.map(c => ({ value:c.id, label:c.id === customerId
                      ? [c.name,c.code,c.region].filter(Boolean).join(" · ") : customerLabel(c), keywords:searchTerms(c) }))}
                    onInput={e => {
                      setQuery(e.currentTarget.value);
                      if (customerId && e.currentTarget.value) { setCustomerId(""); setContactId(""); }
                      clearError("customer");
                    }}
                    onValueChange={id => chooseCustomer(customers.find(c => c.id === id))}/>
                  <Button id="intake-add-customer" type="button" variant="ghost" size="sm" onClick={() => setCreating(newCustomer(query.trim() || legacyName))}>
                    <Plus size={14}/>新建客户</Button>
                  {legacyName && <p className="customer-muted">{session.draft ? "本单客户「" + legacyName + "」，可选关联客户档案。" : "原询价客户「" + legacyName + "」，请选择对应档案。"}</p>}
                  {errors.customer && <p className="customer-error" role="alert">{errors.customer}</p>}
                  {!customer && query && <button type="button" className="customer-text-button" onClick={() => { setQuery(""); focusField("intake-customer"); }}>清除搜索</button>}
                  {directory.error && <p className="customer-error" role="alert">{directory.error} <button type="button" onClick={() => void directory.reload()}>重试</button></p>}
                </div>}
              <div className="intake-fields intake-customer-fields">
                <label>本单联系人<select id="intake-contact" value={contactId} disabled={!customer?.contacts.length}
                  onChange={e => {setContactId(e.target.value); clearError("customer");}}>
                  <option value="">{customer?.contacts.length ? "选择本单联系人" : "暂无联系人"}</option>
                  {customer?.contacts.map(p => <option key={p.id} value={p.id}>{[p.name,p.role,p.mobile || p.phone].filter(Boolean).join(" · ")}</option>)}
                </select></label>
                <Input label="期望交期" type="date" value={due} onChange={event => setDue(event.target.value)}/>
              </div>
              <div className="intake-fields intake-source-fields">
                <label>需求来源<select aria-label="需求来源" value={source} onChange={event => setSource(event.target.value)}>
                  <option value="">选择来源</option>{["客户来图", "邮件", "电话", "客户采购平台", "业务面谈", "其他"].map(value => <option key={value}>{value}</option>)}
                </select></label>
                {(session.projects.length > 0 || project) && <label>关联项目<select aria-label="关联项目" value={project?.id ?? ""} onChange={event => {
                  const match = session.projects.find(item => item.id === event.target.value);
                  setProject(match ?? null);
                  if (!customerId) setLegacyName(match?.customer || "");
                }}><option value="">选择项目（可选）</option>{project && !session.projects.some(item => item.id === project.id) && <option value={project.id}>{project.id} · {project.name}</option>}{session.projects.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}</select></label>}
              </div>
            </section>
            <section className="intake-section intake-lines" aria-labelledby="intake-lines-title">
              <div className="intake-section-head"><h3 id="intake-lines-title">需求明细</h3>
                <Button type="button" size="sm" variant="ghost" className="intake-add" onClick={addLine}><Plus size={15}/>添加明细</Button>
              </div>
              {lines.length > 1 && <div className="intake-line-switch" aria-label="选择需求明细">{lines.map(item =>
                <button type="button" key={item.key} aria-pressed={item.key === activeKey} onClick={() => setActiveKey(item.key)}>{lineLabel(item.number)}</button>
              )}</div>}
              <Input id="intake-name" label="产品或零件名称" placeholder="填写柜型、零件或服务名称" required value={line.name}
                error={errors[line.key + "name"]} onChange={event => patchLine({ name: event.target.value })}/>
              <div className="intake-fields intake-quantity">
                <Input id="intake-quantity" label="需求数量" type="number" min="0" step="any" required value={line.quantity}
                  error={errors[line.key + "quantity"]} onChange={event => patchLine({ quantity: event.target.value })}/>
                <label>单位<select aria-label="单位" value={line.unit} onChange={event => patchLine({ unit: event.target.value })}>
                  {["件", "台", "套", "个", "批", "项", "米", "千克"].map(unit => <option key={unit}>{unit}</option>)}
                </select></label>
                {lines.length > 1 && <button type="button" className="intake-remove" aria-label={"移除" + lineLabel(line.number)} onClick={removeLine}><Trash2 size={15}/>移除此项</button>}
              </div>
              <details className="intake-specs">
                <summary><ChevronDown size={15}/>规格与工艺要求</summary>
                <div className="intake-fields">
                  <Input label="主材质" value={line.material} onChange={event => patchLine({ material: event.target.value })}/>
                  <Input id="intake-thickness" label="板厚（mm）" type="number" min="0" step="any" value={line.thickness}
                    error={errors[line.key + "thickness"]} onChange={event => patchLine({ thickness: event.target.value })}/>
                </div>
                <Textarea label="工艺与客户要求" rows={2} placeholder="填写加工、表面处理或验收要求" value={line.requirements}
                  onChange={event => patchLine({ requirements: event.target.value })}/>
              </details>
            </section>
          </div>
          <aside className="intake-drawings" aria-labelledby="intake-drawings-title">
            <div className="intake-section-head"><h3 id="intake-drawings-title"><FileStack size={17}/>客户原图</h3><span className="intake-chip">{lineLabel(line.number)}</span></div>
            {drawingError && <p className="intake-error" role="status">{drawingError}</p>}
            {drawings.length > 0 && <div className="intake-drawing-assignments">
              <h4>已上传图纸</h4>
              {drawings.map(drawing => <label key={drawing.id}>
                <span title={drawing.name}>{drawing.name}</span>
                <select aria-label={"关联图纸 " + drawing.name}
                  value={lines.some(item => item.key === drawingTargets[drawing.id]) ? drawingTargets[drawing.id] : ""}
                  onChange={event => setDrawingTargets({ ...drawingTargets, [drawing.id]: event.target.value })}>
                  <option value="">暂不关联</option>
                  {lines.map(item => <option key={item.key} value={item.key}>
                    {lineLabel(item.number)}{item.name.trim() ? " · " + item.name.trim() : ""}
                  </option>)}
                </select>
              </label>)}
            </div>}
            <div className="intake-drop"><DrawingFiles key={line.key} line={line} onChange={files => patchLine({ files })}/></div>
            <Input label="本组图纸版次" value={line.revision} placeholder="填写客户标注的版次"
              onChange={event => patchLine({ revision: event.target.value })}/>
          </aside>
        </fieldset>
        <footer className="intake-footer">
          <div className="intake-totals"><strong>{lines.length} 项明细</strong><span aria-hidden="true">·</span>{fileCount} 份原图<span className="intake-local">保存至此浏览器</span></div>
          <div className="intake-submit">{errors.save && <span className="intake-error" role="alert">{errors.save}</span>}
            <Button type="button" variant="secondary" size="sm" disabled={saving || savingCustomer} onClick={close}>取消</Button>
            <Button type="submit" size="sm" className="intake-primary" loading={saving} disabled={Boolean(pendingImport || creating)}>{session.draft ? "保存报价资料" : "创建草稿"}</Button>
          </div>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

export function mountQuoteIntake(host: HTMLElement, options: IntakeOptions) {
  const root = createRoot(host);
  let session: Session | null = null;
  let open = false;
  const render = () => root.render(session && (session.kind === "quote" && !session.draft
    ? <QuickQuoteIntake key={session.id} open={open} session={session} options={options} close={close}/>
    : <QuoteIntake key={session.id} open={open} session={session} options={options} close={close}/>));
  function close() {
    if (open) { open = false; render(); }
  }
  return {
    open(kind: IntakeKind, customer?: Customer, customerName?: string) {
      if (open) return;
      session = { id: newRecordId(), kind, customer, customerName, trigger: document.activeElement as HTMLElement,
        projects: options.getProjects(), inquiries: options.getInquiries() };
      open = true;
      render();
    },
    complete(draft: SalesDraft) {
      if (open || draft.intake.kind !== "quote" || draft.intake.lines.length) return;
      session = { id: draft.intake.requestId, kind: "quote", draft, trigger: document.activeElement as HTMLElement,
        projects: options.getProjects(), inquiries: options.getInquiries() };
      open = true;
      render();
    },
    close,
    load: async () => (await loadIntake(options)).map(asSalesDraft)
  };
}
