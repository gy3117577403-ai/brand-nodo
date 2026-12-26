import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useIntakeBackup } from "./draft-recovery";
import { Check, Pencil, Plus } from "lucide-react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { CustomerEditor } from "./customer-editor";
import { defaultContact, moveCustomers, newCustomer, normalizedName, notifyChanges, quotable, readCustomer,
  request, searchTerms, useCustomers, type Customer, type CustomerRef } from "./customers-api";
import { asSalesDraft, forgetQuoteDraft, saveIntake, updateIntakeParty, type InquiryType, type LinkedParty } from "./quote-intake-store";
import type { IntakeOptions, Session } from "./quote-intake";
import "./quote-customer.css";

type Suggestions = { recent: string[]; removed: CustomerRef[] };
type SyncResult = { party: LinkedParty; customer: Customer };
type Prepared = { record: Customer; confirmed: boolean };
type EditTarget = { requestId: string; customerId: string; contactId?: string; key?: number };
const compact = (v: string) => normalizedName(v).replaceAll(" ","");
const firstContact = (c: Customer) => defaultContact(c) ?? c.contacts.find(p=>!p.paused);
const message = (err: unknown) => err instanceof Error ? err.message : "未能保存，请稍后重试。";

async function syncParty(options: IntakeOptions, requestId: string, code: string, c: Customer,
                         contact: string, edited: boolean, confirmed: boolean, local: boolean) {
  const {id, revision, name, alias, region, taxId, category, sourceDepartment, sourceCode, notes, business, contacts, addresses} = c;
  const fields = !revision || edited ? {name,alias,region,taxId,category,sourceDepartment,sourceCode,notes,business,contacts,addresses} : undefined;
  const result = await request<SyncResult>("/quote","POST",{
    requestId, code, customerId:id, revision, create: !revision, fields, contactId:contact || null, confirmed
  });
  const draft = await updateIntakeParty(options, requestId, result.party);
  if (!draft && local) throw new Error("客户已保存，本机草稿不可用，请重试。");
  notifyChanges();
  return {...result,draft};
}

function PartyEditor({record, contactId, staged, cancel, submit, saved}: {
  record: Customer; contactId: string; staged?: boolean; cancel: ()=>void;
  submit: (c: Customer, confirmed: boolean, contact: string)=>Promise<Customer>; saved: ()=>void;
}) {
  const [busy,setBusy]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [discard,setDiscard]=useState(false);
  function close() {
    if (busy) return;
    if (dirty) setDiscard(true);
    else cancel();
  }
  return <Dialog open onOpenChange={v=>{if(!v)close();}}>
    <DialogContent title={record.revision?"编辑客户资料":"补充客户资料"} closeLabel="关闭资料"
      className="crm-customer-dialog arc-workbench-theme quote-party-dialog" data-view="edit" onPointerDownOutside={e=>e.preventDefault()}>
      {discard && <div className="quote-discard" role="alert">
        <span>放弃未保存的资料？</span>
        <Button type="button" size="sm" variant="secondary" onClick={()=>setDiscard(false)}>继续编辑</Button>
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>放弃修改</Button>
      </div>}
      <CustomerEditor initial={record} customers={[]} quote={{contactId,staged,submit}}
        onBusy={setBusy} onDirty={v=>{setDirty(v);setDiscard(false);}} onConflict={()=>{}}
        onCancel={close} onSaved={saved}/>
    </DialogContent>
  </Dialog>;
}

export function EditQuoteCustomer({options, target, code, done, close}: {
  options: IntakeOptions; target: EditTarget; code: string; done: (party:LinkedParty)=>void; close: ()=>void;
}) {
  const [record,setRecord]=useState<Customer>();
  const [error,setError]=useState("");
  const [attempt,retry]=useState(0);
  const result=useRef<LinkedParty | null>(null);
  useEffect(()=>{
    let active=true;
    setError("");
    readCustomer(target.customerId).then(c=>{
      if (!active) return;
      if (!quotable(c) || !c.canEdit) setError("客户已停用或当前账号无权编辑。");
      else setRecord(c);
    }).catch(e=>{if(active)setError(message(e));});
    return ()=>{active=false;};
  },[target.customerId,attempt]);
  return record ? <PartyEditor record={record} contactId={target.contactId || ""}
    cancel={close} submit={async(c,confirmed,contact)=>{
      const sync=await syncParty(options,target.requestId,code,c,contact,true,confirmed,!!target.key);
      result.current=sync.party;
      return sync.customer;
    }} saved={()=>{if(result.current)done(result.current);close();}}/> :
    <Dialog open onOpenChange={v=>{if(!v)close();}}>
      <DialogContent title="编辑客户资料" className="arc-workbench-theme" closeLabel="关闭">
        {error?<p className="customer-error" role="alert">{error} <button type="button" onClick={()=>retry(attempt+1)}>重新读取</button></p>:
          <p role="status">正在读取客户资料…</p>}
      </DialogContent>
    </Dialog>;
}

// Rank normalized business fields before passing the result to the stock Arc listbox.
function searchCustomers(items: Customer[], recent: string[], name: string) {
  const query=compact(name);
  const terms=normalizedName(name).split(" ").filter(Boolean);
  if (!query) {
    const last=recent.flatMap(id=>items.filter(c=>c.id===id&&quotable(c)));
    return last.length ? last : items.filter(quotable).slice(0,5);
  }
  return items.flatMap(c=>{
    const values=searchTerms(c).filter(Boolean).map(compact);
    const full=compact(c.name);
    if (!values.some(s=>s.includes(query))&&!terms.every(t=>values.some(s=>s.includes(t)))) return [];
    const rank=full===query ? 0 : full.startsWith(query) ? 1 : full.includes(query) ? 2 : 3;
    return [{c,rank}];
  }).sort((a,b)=>a.rank-b.rank||Number(!!b.c.ownerId)-Number(!!a.c.ownerId)).map(v=>v.c);
}

function useSearchHighlight(name: string) {
  useEffect(()=>{
    if (!name.trim() || !("highlights" in CSS) || typeof Highlight==="undefined") return;
    const draw=()=>{
      const ranges: Range[]=[];
      document.querySelectorAll("#quote-customer-listbox [role=option] span").forEach(s=>{
        const node=s.firstChild;
        if (!node || node.nodeType!==Node.TEXT_NODE) return;
        const label=node.textContent?.toLocaleLowerCase()||"";
        for(const term of normalizedName(name).split(" ").filter(Boolean)) {
          const start=label.indexOf(term);
          if (start<0 || start+term.length>node.textContent!.length) continue;
          const range=new Range();
          range.setStart(node,start); range.setEnd(node,start+term.length);
          ranges.push(range);
        }
      });
      CSS.highlights.set("quote-match", new Highlight(...ranges));
    };
    const observer=new MutationObserver(draw);
    const host=document.getElementById("sales-create-form");
    if (host) observer.observe(host,{childList:true,subtree:true,characterData:true});
    draw();
    return ()=>{observer.disconnect();CSS.highlights.delete("quote-match");};
  },[name]);
}

export function QuickQuoteIntake({open, session, options, close}: {
  open:boolean; session:Session; options:IntakeOptions; close:()=>void;
}) {
  const origin = session.opportunity;
  const [inquiryType, setInquiryType] = useState<InquiryType>(origin?.tender ? "投标" : "常规");
  const [bidDeadline, setBidDeadline] = useState(origin?.tender?.deadline ?? "");
  const [bidOpening, setBidOpening] = useState(origin?.tender?.opening ?? "");
  const [name,setName]=useState(session.customer?.name ?? session.customerName ?? "");
  const [picked,setPicked]=useState(session.customer?.id ?? "");
  const [staged,setStaged]=useState<Prepared>();
  const [contact,setContact]=useState<string>();
  const [editing,setEditing]=useState<Customer>();
  const [suggest,setSuggest]=useState<Suggestions>();
  const [loadError,setLoadError]=useState("");
  const [attempt,retry]=useState(0);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [explicitNew,setExplicitNew]=useState(false);
  const spacer=useRef<HTMLDivElement>(null);
  const [confirmRestore,setConfirmRestore]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const locked=useRef(false);
  const completed=useRef(false);
  const reserved=useRef(false);
  const [fresh]=useState(()=>newCustomer());
  const backup=useIntakeBackup("quick:"+ (session.customer?.id??"new"),open,
    {name,picked,contact,staged,explicitNew},data=>{
      if(locked.current||editing||completed.current)return false;
      setName(data.name);setPicked(data.picked);setContact(data.contact);
      setStaged(data.staged?{...data.staged,confirmed:false}:undefined);
      setConfirmRestore(false);setExplicitNew(data.explicitNew);
      return true;
    });
  const directory=useCustomers(open);
  useSearchHighlight(name);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setLoadError("");
    request<Suggestions>("/quote").then(data=>{if(active)setSuggest(data);})
      .catch(e=>{if(active)setLoadError(message(e));});
    return ()=>{active=false;};
  },[open,attempt]);
  const ready=directory.loaded && !!suggest && !loadError;
  const found=useMemo(()=>searchCustomers(directory.items,suggest?.recent??[],name),[directory.items,suggest,name]);
  const key=compact(name);
  const exactId=key ? found.find(c=>compact(c.code)===key) : undefined;
  const legacyMatches=key && !exactId ? found.filter(c=>c.sourceCode && compact(c.sourceCode)===key) : [];
  const exact=exactId ? [exactId] : legacyMatches.length ? legacyMatches : found.filter(c=>compact(c.name)===key);
  const removed=key && !exact.length ? suggest?.removed.find(c=>compact(c.code)===key || compact(c.name)===key) : undefined;
  const match=staged?.record ?? (picked ? directory.items.find(c=>c.id===picked) : exact.length===1 ? exact[0] : undefined);
  const chosen=match ? contact ?? firstContact(match)?.id ?? "" : "";
  const contacts=match?.contacts.filter(p=>!p.paused) ?? [];
  const wrongLeadCustomer = Boolean(origin && normalizedName(match?.name ?? name) !== normalizedName(session.customerName ?? ""));
  const blocked=wrongLeadCustomer || !!(match && !quotable(match)) || !!(picked&&!match) || !!(!match&&exact.length>1) || !!removed;
  const draftName=name.trim();
  const creating=!!draftName&&ready&&!blocked&&!match?.revision;
  const ambiguous=creating && found.length>0 && !staged && !explicitNew;
  const activeContact=contacts.find(p=>p.id===chosen);
  const entries=found.map(c=>{
    const main=firstContact(c);
    const detail=c.paused ? "已停用" : c.poolTeam ? "公海" : c.pendingOwner ? "待分配" : c.ownerName;
    const person=key&&c.contacts.find(p=>!p.paused&&[p.name,p.phone,p.mobile].some(v=>v&&compact(v).includes(key)));
    return {value:"customer-"+c.id, label:[c.name,c.code,person?person.name:main?.name,detail].filter(Boolean).join(" · "),
      keywords:[name], disabled:!quotable(c)};
  });
  if (creating && !staged) entries.push({value:"new-"+fresh.id,label:"＋ 新建客户「"+draftName+"」",keywords:[name],disabled:false});
  const notice=directory.error||loadError;
  function change(value:string) {
    setError(""); setContact(undefined); setConfirmRestore(false);
    const selected=found.find(c=>value==="customer-"+c.id);
    setExplicitNew(value==="new-"+fresh.id);
    if(value==="new-"+fresh.id) return;
    setStaged(undefined);
    setPicked(selected?.id ?? "");
    setName(selected?.name ?? value);
  }
  function cancel() {
    if (locked.current) return;
    backup.clear();
    if (reserved.current&&!completed.current) void forgetQuoteDraft(options,session.id,true).catch(()=>{});
    close();
  }
  async function restore(c: CustomerRef) {
    if (!confirmRestore) {setConfirmRestore(true);return;}
    if(locked.current)return;
    locked.current=true;setSaving(true);
    try {
      await moveCustomers("restore",[c]);
      setSuggest(undefined);retry(v=>v+1);setPicked(c.id);setConfirmRestore(false);setError("");
      await directory.reload();
    } catch(e){setError(message(e));}
    finally {locked.current=false;setSaving(false);}
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(locked.current || blocked || ambiguous || !ready || editing)return;
    if(!draftName){setError("请输入客户名称。");input.current?.focus();return;}
    if (chosen && !activeContact) {setError("联系人已变更，请重新选择。");return;}
    if (inquiryType === "投标" && (!bidDeadline || !bidOpening || bidOpening < bidDeadline)) {
      setError(!bidDeadline || !bidOpening ? "请填写截标时间和开标时间。" : "开标时间不能早于截标时间。");
      return;
    }
    locked.current=true;setSaving(true);setError("");
    try {
      const c=match ?? {...fresh,name:draftName};
      const draft=await saveIntake({
        requestId:session.id,kind:"quote",ownerId:options.ownerId,companyId:options.companyId,
        owner:options.owner,company:options.company,customer:c.name,pendingLink:true,
        inquiryType, bid: inquiryType === "投标" ? { deadline: bidDeadline, opening: bidOpening } : undefined,
        originOpportunityId: origin?.id,
        project: origin ? { id: origin.id, name: origin.project, customer: c.name } : null,
        source: origin?.tender?.url ? "招投标网站" : origin ? "商机线索" : "", due:"",lines:[]
      });
      reserved.current=true;
      const sync=await syncParty(options,session.id,asSalesDraft(draft).id,c,chosen,!!staged,!!staged?.confirmed,true);
      completed.current=true;
      backup.clear();
      close();
      options.onCreated(asSalesDraft(sync.draft!));
    } catch(err) {
      setError(message(err));
      void directory.reload();
    } finally {locked.current=false;setSaving(false);}
  }
  return <>
    <Dialog open={open&&!editing} onOpenChange={v=>{if(!v&&!editing)cancel();}}>
      <DialogContent id="sales-create-dialog" className="arc-workbench-theme quick-quote-intake" title="新建报价" closeLabel="关闭新建报价"
        onOpenAutoFocus={e=>{
          e.preventDefault();
          if (staged || session.customer) document.querySelector<HTMLButtonElement>("#sales-create-form .quick-quote-actions button:enabled")?.focus();
          else input.current?.focus();
        }}
        onEscapeKeyDown={e=>{if(input.current?.getAttribute("aria-expanded")==="true")e.preventDefault();}}
        onCloseAutoFocus={e=>{e.preventDefault();if(!editing&&!completed.current&&session.trigger?.isConnected)session.trigger.focus({preventScroll:true});}}>
        <form id="sales-create-form" className="quick-quote-form" onSubmit={submit} noValidate
          onPointerDownCapture={event=>{
            // Arc closes on outside pointerdown. Keep the pressed target stationary until click.
            const slot=spacer.current;
            if(!slot||slot.contains(event.target as Node)||input.current?.getAttribute("aria-expanded")!=="true")return;
            slot.style.paddingBottom=getComputedStyle(slot).paddingBottom;
            const release=()=>{
              window.removeEventListener("pointerup",release);
              window.removeEventListener("pointercancel",release);
              requestAnimationFrame(()=>slot.style.removeProperty("padding-bottom"));
            };
            window.addEventListener("pointerup",release);
            window.addEventListener("pointercancel",release);
          }}>
          {backup.notice}
          <div className="quote-customer-search" ref={spacer}>
            <Combobox ref={input} id="quote-customer" label="客户名称" placeholder="搜索名称、简称、客户 ID 或联系人，也可输入新客户" value={name}
              autoComplete="off" maxLength={500} required disabled={saving} allowCustomValue
              onKeyDownCapture={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)e.stopPropagation();}}
              aria-invalid={!!error} options={entries} onValueChange={change}
              emptyMessage={notice?"暂时无法读取客户":!ready?"正在读取客户…":removed?"回收站有同名档案":"输入名称即可新建客户"}/>
          </div>
          {notice && <p role="alert" className="intake-error">{notice} <button type="button" className="customer-text-button"
            onClick={()=>{void directory.reload();retry(v=>v+1);}}>重新读取</button></p>}
          {ready && removed && <div className="quote-link-summary"><span>回收站有匹配的客户</span>
            <button type="button" className="customer-text-button" onClick={()=>void restore(removed)} disabled={saving}>
              {confirmRestore?"确认恢复原档案":"恢复并选用"}</button></div>}
          {ready && blocked && !removed && <p className="intake-error" role="alert">{wrongLeadCustomer ? "请选择与商机名称相同的客户。" : match?.paused?"客户已停用，无法新建报价。":
            match?.poolTeam?"请先完成公海认领。":picked?"档案已变化，请重新选择。":"有多家同名客户，请选择对应的档案。"}</p>}
          {ready && !blocked && draftName && <>
            <div className="quote-link-summary">
              {ambiguous?<button type="button" className="customer-text-button quote-use-name" title={draftName} onClick={()=>setExplicitNew(true)}>
                <Plus size={15}/><span>使用「{draftName}」新建</span></button>:<div><strong>{creating?<Plus size={15}/>:<Check size={15}/>}
                {creating?"创建草稿时同步新客户":match?.code?"客户 ID "+match.code:"已选客户"}</strong>
                {match?.pendingOwner?<small>待分配 · 提交前请先分配负责人</small>:
                  match?.ownerName?<small>客户负责人 {match.ownerName}</small>:null}
                {staged && !creating && <small>已补充资料，创建草稿时同步</small>}</div>}
              <button type="button" className="customer-text-button" disabled={saving}
                onClick={()=>setEditing(match??{...fresh,name:draftName})}><Pencil size={13}/>补充资料</button>
            </div>
            {contacts.length>0&&<label className="quote-pick-contact">本单联系人
              <select value={chosen} disabled={saving} onChange={e=>setContact(e.target.value)}>
                {contacts.map(p=><option key={p.id} value={p.id}>{[p.name,p.role,p.mobile||p.phone,p.isDefault?"主联系人":""].filter(Boolean).join(" · ")}</option>)}
              </select>
            </label>}
          </>}
          {origin && <div className="quote-link-summary"><span>来源商机</span><strong>{origin.project}</strong></div>}
          <label className="quote-pick-contact">报价类型
            <select value={inquiryType} disabled={saving || Boolean(origin?.tender)}
              onChange={event => setInquiryType(event.target.value === "投标" ? "投标" : "常规")}>
              <option>常规</option><option>投标</option>
            </select>
          </label>
          {inquiryType === "投标" && <div className="quick-quote-bid-dates">
            <label className="quote-pick-contact">截标时间（北京时间）
              <input type="datetime-local" value={bidDeadline} required disabled={saving}
                onChange={event => setBidDeadline(event.target.value)} />
            </label>
            <label className="quote-pick-contact">开标时间（北京时间）
              <input type="datetime-local" value={bidOpening} min={bidDeadline} required disabled={saving}
                onChange={event => setBidOpening(event.target.value)} />
            </label>
          </div>}
          {error&&<p className="intake-error" role="alert">{error}</p>}
          <div className="quick-quote-actions">
            <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={cancel}>取消</Button>
            <Button type="submit" variant="primary" size="sm" disabled={blocked||ambiguous||!ready} loading={saving}>创建草稿</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    {editing&&<PartyEditor record={editing} contactId={chosen} staged cancel={()=>setEditing(undefined)}
      submit={async(record,confirmed,id)=>{
        if(directory.items.some(c=>c.id!==record.id&&compact(c.name)===compact(record.name)))
          throw new Error("已有同名客户，请返回选择档案。");
        setStaged({record,confirmed:confirmed||!!staged?.confirmed});
        setPicked(record.revision?record.id:"");setContact(id);setName(record.name.trim());setError("");
        return record;
      }} saved={()=>setEditing(undefined)}/>}
  </>;
}
