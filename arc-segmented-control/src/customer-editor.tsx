import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { newRecordId } from "./record-id";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Combobox } from "./arc/combobox/combobox";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { optionFor } from "./customer-tools";
import { useCustomerTerm, useDirectoryRead } from "./customer-list";
import { addressTypes, available, businessFields, customerLabel, memberLabel, newContact, normalizedName,
  saveCustomer,
  type Address, type BusinessKey, type Contact, type Customer, type DirectoryOptions } from "./customers-api";

type Props = {
  initial: Customer; customers: Customer[]; compact?: boolean; desk?: DirectoryOptions;
  initialSection?: string; lookupVersion?:number;
  onSaved: (c: Customer) => void; onCancel: () => void; onDirty?: (dirty:boolean)=>void;
  quote?: {
    submit: (c: Customer, confirmed: boolean, contact: string) => Promise<Customer>;
    contactId: string; staged?: boolean;
  };
  onConflict: () => void; onBusy?: (busy: boolean) => void;
};

const contactFilled = (p:Contact) => Boolean([p.name,p.phone,p.email,p.role,p.decisionRole,p.department,p.mobile,p.sourceId,p.fax,p.notes].some(v=>v?.trim()));
const sections=[{value:"base",label:"基本与归属"},{value:"people",label:"联系人"},{value:"places",label:"地址"},{value:"payment",label:"商务与开票"}];
function changesToConfirm(before: Customer, next: Customer) {
  const fields = new Set<string>();
  for (const k of ["name","alias","region","notes","sourceCode","category","sourceDepartment"] as const)
    if (before[k] && before[k] !== next[k]) fields.add("基本资料");
  if (next.taxId !== before.taxId || JSON.stringify(next.business ?? {}) !== JSON.stringify(before.business ?? {}))
    fields.add("商务与开票");
  for (const group of ["contacts","addresses"] as const) {
    for (const saved of before[group]) {
      const row = next[group].find(p=>p.id === saved.id);
      if (!row || Object.entries(saved).some(([k,v])=>k!=="id" && v && (!Array.isArray(v) || v.length)
            && JSON.stringify(v)!==JSON.stringify(Reflect.get(row,k))))
        fields.add(group === "contacts" ? "已有联系人" : "已有地址");
    }
  }
  return [...fields].join("、");
}

export function CustomerEditor({ initial, quote, compact = false, customers, initialSection, lookupVersion, onSaved, onCancel, onConflict, onBusy, onDirty, desk }: Props) {
  const directoryEditor = !quote && !compact;
  const [draft, setDraft] = useState<Customer>(() => ({
    ...initial, contacts: initial.contacts.length ? initial.contacts : [{ ...newContact(), isDefault: true }]
  }));
  const [confirm,setConfirm]=useState("");
  const [selected,setSelected]=useState(quote?.contactId ?? "");
  const [part,setPart]=useState(initialSection || "base");
  const [more,setMore]=useState(false);
  const quick=directoryEditor&&!initial.revision&&!more;
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const [sameName, setSameName] = useState(false);
  const [serverDuplicate, setServerDuplicate] = useState(false);
  const form = useRef<HTMLElement>(null);
  const categoryList = useId();
  const lookup=lookupVersion!==undefined;
  useLayoutEffect(()=>{
    if (!compact && form.current?.parentElement) form.current.parentElement.scrollTop=0;
  },[compact,initial.id]);
  const identity = (v:string) => normalizedName(v).replace(/\s/g,"");
  const phoneKey = (v:string) => v.replace(/\D/g,"").replace(/^86(?=1\d{10}$)/,"");
  const numbers = new Set(draft.contacts.flatMap(c => [c.mobile||"",c.phone]).map(phoneKey).filter(n=>n.length>=7));
  const probe=lookup?JSON.stringify({intent:"editor",name:draft.name,exclude:draft.id,phones:initial.revision?[]:[...numbers]}):"";
  const stable=useCustomerTerm(probe);
  const hints=useDirectoryRead<{same:Customer[];similar:Customer[];categories:string[]}>(
    lookup&&probe===stable,stable?JSON.parse(stable):{},lookupVersion??0);
  const current=hints.current&&probe===stable?hints.data:undefined;
  const categories=lookup?hints.data?.categories??[]:[...new Set(customers.map(customer=>customer.category?.trim()).filter(Boolean))].sort();
  const duplicates=lookup?current?.same??[]:customers.filter(c=>c.id!==draft.id&&identity(c.name)===identity(draft.name));
  const similar=lookup?current?.similar??[]:!initial.revision && numbers.size ? customers.filter(c=>!c.poolTeam && !c.paused && !duplicates.includes(c) &&
    c.contacts.some(p=>!p.paused && [p.mobile||"",p.phone].some(n=>numbers.has(phoneKey(n))))) : [];
  const showDuplicates = serverDuplicate || duplicates.length > 0 && (!initial.revision || normalizedName(initial.name) !== normalizedName(draft.name));
  const update = (fields: Partial<Customer>) => { setDraft(v => ({ ...v, ...fields })); setConfirm(""); setError(""); onDirty?.(true); };
  const team = desk?.people.find(p=>p.id===initial.ownerId)?.team ?? desk?.team;
  const people = desk?.people.filter(p=>p.team===team) || [];
  const assistants=draft.assistants??[];
  const ownerName=initial.revision
    ? initial.ownerName || people.find(p=>p.id===initial.ownerId)?.name
    : desk?.admin ? "待分配" : people.find(p=>p.id===desk?.me)?.name;
  const selectPart=(value:string)=>{
    setPart(value);
    if(form.current?.parentElement)form.current.parentElement.scrollTop=0;
  };
  // Apply focus at commit. A delayed frame could steal the next keystroke from a different field.
  const [target,setTarget]=useState<{field:string}>();
  function focus(field:string){setTarget({field});}
  useLayoutEffect(()=>{
    if(target)form.current?.querySelector<HTMLElement>('[name="'+target.field+'"]')?.focus();
  },[target]);
  function invalid(tab:string, message:string, field?:string) {
    if(tab!=="base")setMore(true);
    selectPart(tab);setError(message);if(field)focus(field);
  }
  function contact(id: string, change: Partial<Contact>) {
    update({ contacts: draft.contacts.map(p => p.id === id ? { ...p, ...change } : change.isDefault ? {...p,isDefault:false} : p) });
  }
  function removeContact(id:string) {
    update({contacts:draft.contacts.filter(p=>p.id!==id),addresses:draft.addresses.map(a=>({...a,contactIds:a.contactIds?.filter(k=>k!==id)}))});
  }
  function address(id: string, change: Partial<Address>) {
    const kind = draft.addresses.find(a => a.id === id)?.kind;
    update({ addresses: draft.addresses.map(a => a.id === id ? { ...a, ...change } :
      change.isDefault && a.kind === kind ? { ...a, isDefault: false } : a) });
  }
  async function save() {
    if (savingRef.current || (lookup&&!current)) return;
    if (!draft.name.trim()) return invalid("base","请填写客户名称。","customerFullName");
    if (quote && showDuplicates) return invalid("base","已有同名档案，请返回报价选择已有客户。");
    if (showDuplicates && !sameName) return invalid("base","请核对同名档案，或确认是另一家客户。");
    const contacts = draft.contacts.filter(contactFilled);
    for(const p of contacts){
      if(!/[\p{L}\p{N}]/u.test(p.name)&&!(p.needsName&&p.paused&&!p.name.trim()))return invalid("people","请为已填联系方式补上有效的联系人姓名或部门。","name-"+p.id);
      if(p.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()))return invalid("people","请核对联系人邮箱。","email-"+p.id);
    }
    const addressMissing=draft.addresses.find(a=>!a.address.trim());
    if(addressMissing)return invalid("places","请补全地址，或移除空白地址。","address-"+addressMissing.id);
    const b=draft.business;
    if(b?.taxRate && (!/^\d{1,3}(\.\d{1,4})?$/.test(b.taxRate)||Number(b.taxRate)>100))return invalid("payment","税率应为 0 至 100，可保留四位小数。","taxRate");
    if(b?.statementDay && (!/^\d{1,2}$/.test(b.statementDay)||Number(b.statementDay)>31))return invalid("payment","对账日请填写 0 至 31 的整数。","statementDay");
    if(b?.creditLimit && !/^\d{1,15}(\.\d{1,2})?$/.test(b.creditLimit))return invalid("payment","请核对额度，最多保留两位小数。","creditLimit");
    if (quote && !confirm) {
      const changes = changesToConfirm(initial,{...draft,contacts});
      if (changes) { setConfirm(changes); setError(""); return; }
    }
    savingRef.current = true; setSaving(true); onBusy?.(true);
    try {
      const active=contacts.filter(p=>!p.paused);
      const chosen=active.find(p=>p.id===selected) ?? active.find(p=>p.isDefault) ?? active[0];
      const saved=quote ? await quote.submit({...draft,contacts}, Boolean(confirm), chosen?.id ?? "")
        : await saveCustomer({ ...draft, contacts }, sameName);
      onDirty?.(false);onSaved(saved);
    } catch (e) {
      const message = e instanceof Error ? e.message : "未能保存客户档案。";
      setError(message);
      if (message.includes("同名")) {setServerDuplicate(true);selectPart("base");}
      if (message.includes("同名") || message.includes("已被更新")) onConflict();
    } finally { savingRef.current = false; setSaving(false); onBusy?.(false); }
  }
  const input=(key:"region"|"taxId"|"legalRepresentative"|"groupName"|"customerGrade"|"alias", label:string,placeholder="")=>
    <Input label={label} maxLength={500} value={draft[key]??""} placeholder={placeholder} onChange={e=>update({[key]:e.target.value})}/>;
  const nameField = <Input name="customerFullName" label="客户名称" required autoFocus autoComplete="organization" maxLength={500} value={draft.name}
    onChange={e=>{update({name:e.target.value});setSameName(false);setServerDuplicate(false);}}/>;
  const categoryField = <Input label={directoryEditor?"客户类型":"客户类别"} name="customerCategory" list={categories.length ? categoryList : undefined}
    placeholder={directoryEditor?undefined:"如设备集成、钣金加工、电气成套"} maxLength={500}
    value={draft.category ?? ""} onChange={event => update({ category: event.target.value })} />;
  const statusField = <label><span>客户状态</span><select value={draft.status} onChange={e=>update({status:e.target.value})}>
    {draft.imported&&!initial.status&&<option value="">未填写</option>}<option>跟进中</option><option>合作中</option>
  </select></label>;
  const priorityField = <label className="customer-check"><input type="checkbox" checked={draft.priority}
    onChange={e=>update({priority:e.target.checked})}/>重点客户</label>;
  const memberOptions=people.filter(p=>p.id!==(initial.ownerId||desk?.me)&&!assistants.includes(p.id));
  return <section className={"customer-editor"+(compact?" customer-editor-compact":" crm-editor")} ref={form}
    aria-label={initial.revision?"编辑客户资料":"建立客户档案"}
    onKeyDown={e=>{
      if(e.key==="Enter"&&!e.nativeEvent.isComposing&&e.target instanceof HTMLInputElement&&e.target.type!=="checkbox"&&e.target.getAttribute("role")!=="combobox"){
        e.preventDefault();if(compact||e.ctrlKey||e.metaKey)void save();
      }
    }}>
    {quick?null:compact?<header><h3>新建客户</h3></header>:<div className="crm-editor-nav">
      <SegmentedControl variant="workbench" label="编辑内容" value={part} onValueChange={selectPart} options={quote ? [{value:"base",label:"基本资料"},...sections.slice(1)] : sections}/>
    </div>}
    <fieldset disabled={saving} className="customer-form-body" key={part}>
      {(part==="base"||compact)&&<>
        {quick ? <div className="customer-fields hub-new">
          {nameField}{input("alias","客户简称")}
          <Input label="联系人" value={draft.contacts[0]?.name||""} onChange={e=>contact(draft.contacts[0].id,{name:e.target.value})}/>
          <Input label="手机号" type="tel" value={draft.contacts[0]?.mobile||""} onChange={e=>contact(draft.contacts[0].id,{mobile:e.target.value})}/>
          {input("region","所在地区","省 / 市")}
          <button type="button" className="customer-text-button" onClick={()=>setMore(true)}>完善其他资料</button>
        </div> : directoryEditor ? <section className="customer-basic-editor">
          <header className="customer-basic-heading"><h4>基本信息</h4><p>客户主体与归属</p></header>
          <div className="customer-basic-fields">
            {nameField}
            {input("alias","客户简称")}
            {categoryField}
            {input("groupName","集团名称")}
            <Input label="所属行业" value={draft.profile?.industry ?? ""} maxLength={500}
              onChange={event => update({profile:{...draft.profile,industry:event.target.value}})} />
            {input("region","所在地区")}
            {input("customerGrade","客户等级")}
            {statusField}{priorityField}
            <div className="customer-basic-owner"><span>负责人</span><strong>{ownerName || "—"}</strong></div>
            <Input type="date" label="档案跟进日期" value={draft.nextFollowupOn||""}
              onChange={event=>update({nextFollowupOn:event.target.value})}/>
          </div>
        </section> : <div className="customer-fields">
          {nameField}
          {!compact && categoryField}
          {input("region","地区","省 / 市")}
        </div>}
        {!compact && categories.length > 0 && <datalist id={categoryList}>{categories.map(category =>
          <option key={category} value={category} />)}</datalist>}
        {!quote&&showDuplicates&&<div className="customer-duplicates">
          <strong>已有同名档案</strong>
          {duplicates.map(c=>available(c)?<button type="button" key={c.id} onClick={()=>onSaved(c)}>选用 {customerLabel(c)}</button>:
            <span key={c.id}>{c.name} · {c.paused?"已停用":c.poolTeam?"公海":"待分配"}</span>)}
          <label className="customer-check"><input type="checkbox" checked={sameName} onChange={e=>setSameName(e.target.checked)}/>确认是另一家同名客户</label>
        </div>}
        {!compact&&<>
          {!quote&&!quick&&<details className="customer-editor-extra">
          <summary>其他资料与协作</summary>
          <div className="customer-fields">
            {input("legalRepresentative","法人代表")}
          </div>
          {people.length>0 && <div className="customer-fields">
            <Combobox key={assistants.join(",")} label="协办人" placeholder="按姓名或工号添加" options={memberOptions.map(optionFor)}
              emptyMessage="没有可添加的同组人员" value="" onValueChange={id=>id&&update({assistants:[...assistants,id]})}/>
            <Combobox label="销售内勤" placeholder="搜索同组人员" emptyMessage="没有匹配的人员"
              options={people.map(optionFor)} value={draft.coordinator||""} onValueChange={coordinator=>update({coordinator})}/>
          </div>}
          {assistants.length>0&&<div className="crm-tags">{assistants.map(id=><button key={id} type="button"
            onClick={()=>update({assistants:assistants.filter(k=>k!==id)})}>{memberLabel(desk,id)}<X size={12}/></button>)}</div>}
          <label>商务备注<textarea rows={3} maxLength={4000} value={draft.notes} onChange={e=>update({notes:e.target.value})}/></label>
          </details>}
          {quote && <label>商务备注<textarea rows={3} maxLength={4000} value={draft.notes} onChange={e=>update({notes:e.target.value})}/></label>}
        </>}
      </>}
      {(part==="people"||compact)&&<>
        {!compact&&<div className="customer-editor-label"><h4>联系人</h4>
          <button type="button" onClick={()=>{const p=newContact();update({contacts:[...draft.contacts,p]});focus("name-"+p.id);}}><Plus size={14}/>添加联系人</button>
        </div>}
        {quote && draft.contacts.some(p=>!p.paused&&p.name.trim()) &&
          <label className="quote-pick-contact">本单联系人
            <select value={selected} onChange={e=>{setSelected(e.target.value);onDirty?.(true);}}>
              <option value="">优先使用主联系人</option>
              {draft.contacts.filter(p=>!p.paused&&p.name.trim()).map(p=>
                <option key={p.id} value={p.id}>{[p.name,p.mobile||p.phone].filter(Boolean).join(" · ")}</option>)}
            </select>
          </label>}
        {draft.contacts.map((p,i)=>directoryEditor ? <div className="customer-fields customer-child" key={p.id}>
          <Input name={"name-"+p.id} label="姓名" value={p.name} onChange={e=>contact(p.id,{name:e.target.value})}/>
          <Input label="职位" value={p.role} onChange={e=>contact(p.id,{role:e.target.value})}/>
          <Input label="决策角色" value={p.decisionRole ?? ""} maxLength={500}
            onChange={e=>contact(p.id,{decisionRole:e.target.value})}/>
          <Input label="部门" value={p.department||""} onChange={e=>contact(p.id,{department:e.target.value})}/>
          <Input type="tel" label="手机号" value={p.mobile||""} onChange={e=>contact(p.id,{mobile:e.target.value})}/>
          <Input type="tel" label="电话" value={p.phone} onChange={e=>contact(p.id,{phone:e.target.value})}/>
          <Input type="email" name={"email-"+p.id} label="邮箱" value={p.email} onChange={e=>contact(p.id,{email:e.target.value})}/>
          <label className="customer-check"><input type="checkbox" checked={p.isDefault} disabled={p.paused}
            onChange={e=>contact(p.id,{isDefault:e.target.checked})}/>主联系人</label>
          <div className="crm-buttons customer-full">
            <button className="customer-remove" type="button" aria-label={"移除联系人 " + (p.name || i + 1)}
              onClick={() => removeContact(p.id)}><Trash2 size={14}/>移除</button>
          </div>
        </div> : <div className="customer-fields customer-child" key={p.id}>
          <Input name={"name-"+p.id} label={compact?"联系人":"联系人姓名"} value={p.name} onChange={e=>contact(p.id,{name:e.target.value})}/>
          {!compact&&<Input label="部门" value={p.department||""} onChange={e=>contact(p.id,{department:e.target.value})}/>}
          <Input type="tel" label="手机号" value={p.mobile||""} onChange={e=>contact(p.id,{mobile:e.target.value})}/>
          <Input type="tel" label="电话" value={p.phone} onChange={e=>contact(p.id,{phone:e.target.value})}/>
          <Input type="email" label="邮箱" name={"email-"+p.id} value={p.email} onChange={e=>contact(p.id,{email:e.target.value})}/>
          {!compact&&<>
            <Input label="职位" placeholder="如采购总监、技术经理" value={p.role} onChange={e=>contact(p.id,{role:e.target.value})}/>
            <Input label="决策角色" placeholder="如决策人、技术、财务" value={p.decisionRole ?? ""} maxLength={500}
              onChange={event=>contact(p.id,{decisionRole:event.target.value})}/>
            <Input label="传真" value={p.fax||""} onChange={e=>contact(p.id,{fax:e.target.value})}/>
            <label className="customer-full">联系人备注<textarea rows={2} maxLength={4000} value={p.notes||""} onChange={e=>contact(p.id,{notes:e.target.value})}/></label>
            {(!quote || !initial.contacts.some(c => c.id === p.id)) &&
              <div className="crm-buttons customer-full">
                <button className="customer-remove" type="button" aria-label={"移除联系人 " + (p.name || i + 1)}
                  onClick={() => removeContact(p.id)}><Trash2 size={14}/>移除</button>
              </div>}
          </>}
        </div>)}
        {!draft.contacts.length&&<p className="customer-muted">尚未填写联系人，可先保存基本资料。</p>}
      </>}
      {!compact&&part==="places"&&<>
        <div className="customer-editor-label"><h4>地址</h4><button type="button" onClick={()=>{
          const id=newRecordId();update({addresses:[...draft.addresses,{id,kind:"delivery",label:"",address:"",isDefault:!draft.addresses.some(a=>a.kind==="delivery")}]});focus("address-"+id);
        }}><Plus size={14}/>添加地址</button></div>
        {draft.addresses.length===0&&<p className="customer-muted">主体、收货、开票地址可分别指定一个默认项。</p>}
        {draft.addresses.map((a,i)=><div key={a.id} className="customer-fields customer-child">
          <label>地址类型<select value={a.kind} onChange={e=>address(a.id,{kind:e.target.value as Address["kind"],isDefault:false})}>
            {Object.entries(addressTypes).map(([key,v])=><option key={key} value={key}>{v}</option>)}</select></label>
          <Input label="地址名称" value={a.label} onChange={e=>address(a.id,{label:e.target.value})}/>
          <label className="customer-full">详细地址<textarea name={"address-"+a.id} rows={2} maxLength={500}
            value={a.address} onChange={e=>address(a.id,{address:e.target.value})}/></label>
          <Input label="邮编" value={a.postalCode||""} onChange={e=>address(a.id,{postalCode:e.target.value})}/>
          <label className="customer-check"><input type="checkbox" checked={a.isDefault} onChange={e=>address(a.id,{isDefault:e.target.checked})}/>本类默认地址</label>
          <div className="customer-full crm-buttons">
            <span>关联联系人</span>
            {draft.contacts.filter(p=>p.name.trim()&&(!p.paused||a.contactIds?.includes(p.id))).map(p=>
              <label key={p.id} className="customer-check"><input type="checkbox" checked={a.contactIds?.includes(p.id)??false}
                onChange={e=>address(a.id,{contactIds:e.target.checked?[...(a.contactIds??[]),p.id]:a.contactIds?.filter(k=>k!==p.id)})}/>
                {p.name}{p.department&&" · "+p.department}{p.paused&&"（已停用）"}</label>)}
            {!draft.contacts.some(p=>p.name.trim()&&!p.paused)&&<small>请先填写联系人</small>}
            {(!quote||!initial.addresses.some(v=>v.id===a.id))&&<button type="button" className="customer-remove" aria-label={"移除地址 "+(a.label||i+1)}
              onClick={()=>update({addresses:draft.addresses.filter(item=>item.id!==a.id)})}><Trash2 size={14}/>移除</button>}
          </div>
        </div>)}
      </>}
      {!compact&&part==="payment"&&<>
        <div className="customer-editor-label"><h4>开票信息与结算条款</h4></div>
        <div className="customer-fields">{input("taxId","税号")}
          {(Object.keys(businessFields) as BusinessKey[]).map(key=><Input key={key} name={key} label={businessFields[key]}
            maxLength={500} placeholder={key==="taxRate"?"例如 13":key==="creditTerm"?"例如 30 天":undefined}
            value={draft.business?.[key]||""} onChange={e=>update({business:{...draft.business,[key]:e.target.value}})}/>)}
        </div>
        <p className="customer-muted">仅用于客户档案。报价税率和订单条款仍以单据为准，信用资料只留档。</p>
      </>}
      {similar.length>0 && <div className="customer-duplicates" role="status">
        <strong>已有客户使用相同电话，请核对</strong>
        {similar.slice(0,3).map(c=>!quote&&available(c)?<button type="button" key={c.id} onClick={()=>onSaved(c)}>选用 {c.name}</button>:<span key={c.id}>{c.name}</span>)}
      </div>}
    </fieldset>
    <footer>{quote&&!error&&<p className="customer-muted" role="status">
      {confirm ? "将更新"+confirm+"，请再次确认。" : quote.staged ? "创建草稿时同步到客户管理" : "同步至本单和客户管理，历史单据保持原样"}
    </p>}{error&&<p role="alert" className="customer-error">{error}</p>}
      <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={onCancel}>{initial.revision?"取消编辑":"取消建档"}</Button>
      {lookup&&hints.error&&<span role="alert">重名核对失败。<button type="button" onClick={onConflict}>重试</button></span>}
      <Button type="button" size="sm" className="customer-primary" loading={saving} disabled={lookup&&!current} onClick={()=>void save()}><Check size={14}/>
        {quote?(confirm?"确认更新":quote.staged?"应用到报价":"保存并同步"):compact?"建档并选用":initial.revision?"保存修改":"建立档案"}</Button>
    </footer>
  </section>;
}
