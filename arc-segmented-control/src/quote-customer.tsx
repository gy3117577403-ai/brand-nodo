import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useIntakeBackup } from "./draft-recovery";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { CustomerEditor } from "./customer-editor";
import { newCustomer, normalizedName, notifyChanges, quotable, readCustomer,
  request, searchTerms, useCustomers, type Customer, type CustomerRef } from "./customers-api";
import { asSalesDraft, forgetQuoteDraft, saveIntake, updateIntakeParty, type InquiryType, type LinkedParty } from "./quote-intake-store";
import type { IntakeOptions, Session } from "./quote-intake";
import "./quote-customer.css";

type Suggestions = { recent: string[]; removed: CustomerRef[]; granted?: CustomerRef[] };
type SyncResult = { party: LinkedParty; customer: Customer };
type EditTarget = { requestId: string; customerId: string; contactId?: string; key?: number };
const compact = (v: string) => normalizedName(v).replaceAll(" ","");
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
function searchCustomers(items: Customer[], recent: string[], owner: string, name: string) {
  const query=compact(name);
  if (!query) {
    const available=new Map(items.filter(quotable).map(c=>[c.id,c]));
    const last: Customer[]=[];
    for (const id of recent) {
      const c=available.get(id);
      if (!c) continue;
      last.push(c);
      available.delete(id);
      if (last.length===5) break;
    }
    const mine=owner ? [...available.values()].filter(c=>c.ownerId===owner&&!c.pendingOwner) : [];
    const rest=mine.length ? mine : [...available.values()];
    return {found:[...last,...rest], recentCount:last.length, mineCount:mine.length};
  }
  const needle=searchKey(query);
  const terms=normalizedName(name).split(" ").filter(Boolean).map(searchKey);
  const found=items.flatMap(c=>{
    const values=searchTerms(c).filter(Boolean).map(searchKey);
    const full=compact(c.name);
    if (!values.some(s=>s.includes(needle))&&!terms.every(t=>values.some(s=>s.includes(t)))) return [];
    const rank=full===query || searchKey(c.code)===needle ? 0 : full.startsWith(query) ? 1 : full.includes(query) ? 2 : 3;
    return [{c,rank}];
  }).sort((a,b)=>a.rank-b.rank||Number(b.c.ownerId===owner)-Number(a.c.ownerId===owner)).map(v=>v.c);
  return {found,recentCount:0,mineCount:0};
}

function searchKey(value:string) {
  const text=compact(value);
  if (/^kh-\d*$/.test(text)) return text.replace("-","");
  return /^[+()\d-]+$/.test(text) && /\d/.test(text) ? text.replace(/\D/g,"") : text;
}

// Reserve the actual height of Arc's animated popover, including wrapped names.
function useMenuSpace(host: HTMLDivElement|null) {
  useEffect(()=>{
    if (!host) return;
    const size=new ResizeObserver(([entry])=>{
      if (entry) host.style.setProperty("--quote-menu-height",entry.borderBoxSize[0].blockSize+"px");
    });
    let panel:Element|null=null;
    const track=()=>{
      const next=host.querySelector(".nodo-option-panel");
      if (panel===next) return;
      if (panel) size.unobserve(panel);
      panel=next;
      if (panel) size.observe(panel);
    };
    const changes=new MutationObserver(track);
    changes.observe(host,{childList:true,subtree:true});
    track();
    return ()=>{changes.disconnect();size.disconnect();};
  },[host]);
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
  const [suggest,setSuggest]=useState<Suggestions>();
  const [loadError,setLoadError]=useState("");
  const [attempt,retry]=useState(0);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [explicitNew,setExplicitNew]=useState(false);
  const [spacer,setSpacer]=useState<HTMLDivElement|null>(null);
  const input=useRef<HTMLInputElement>(null);
  const locked=useRef(false);
  const completed=useRef(false);
  const reserved=useRef(false);
  const [fresh]=useState(()=>newCustomer());
  const backup=useIntakeBackup("quick:"+ (session.customer?.id??"new"),open,
    {name,picked,explicitNew,kind:inquiryType,deadline:bidDeadline,opening:bidOpening},data=>{
      if(locked.current||completed.current)return false;
      setInquiryType(origin?.tender || data.kind==="投标" ? "投标" : "常规");
      setBidDeadline(data.deadline ?? origin?.tender?.deadline ?? "");
      setBidOpening(data.opening ?? origin?.tender?.opening ?? "");
      setName(data.name);setPicked(data.picked);
      setExplicitNew(!!data.explicitNew);
      return true;
    });
  const directory=useCustomers(open);
  useMenuSpace(spacer);
  useSearchHighlight(name);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setLoadError("");
    request<Suggestions>("/quote").then(data=>{if(active)setSuggest(data);})
      .catch(e=>{if(active)setLoadError(message(e));});
    return ()=>{active=false;};
  },[open,attempt]);
  const notice=directory.error||loadError;
  const ready=directory.loaded && !!suggest && !notice;
  // Delegated customers are quote-only references, never a grant to browse their CRM data.
  const records=useMemo(()=>{
    if (!ready) return [];
    const ids=new Set(directory.items.map(c=>c.id));
    const granted=(suggest.granted??[]).filter(c=>!ids.has(c.id)).map(c=>({...fresh,...c}));
    return directory.items.concat(granted);
  },[directory.items,ready,suggest,fresh]);
  const {found,recentCount,mineCount}=useMemo(()=>searchCustomers(records,suggest?.recent??[],options.ownerId,name),
    [records,suggest,options.ownerId,name]);
  const draftName=name.trim();
  const key=compact(name);
  const needle=searchKey(key);
  const exactId=key ? found.find(c=>searchKey(c.code)===needle) : undefined;
  const legacyMatches=key && !exactId ? found.filter(c=>c.sourceCode && compact(c.sourceCode)===key) : [];
  const exact=exactId ? [exactId] : legacyMatches.length ? legacyMatches : key ? found.filter(c=>compact(c.name)===key) : [];
  const removed=key && !exact.length && suggest?.removed.some(c=>searchKey(c.code??"")===needle || compact(c.name)===key);
  const match=picked ? records.find(c=>c.id===picked) : exact.length===1 ? exact[0] : undefined;
  const wrongLead=!!origin && normalizedName(match?.name??name)!==normalizedName(session.customerName??"");
  const blockReason=wrongLead ? "请选择与商机名称相同的客户。" :
    picked && !match ? "档案或报价授权已变更，请重新选择。" :
    removed ? "回收站有匹配的客户，请联系管理员恢复。" :
    !match && exact.length>1 ? "存在同名客户，请用完整客户编号或联系人查找。" :
    match?.paused ? "客户已停用，无法新建报价。" : match?.poolTeam ? "请先完成公海认领。" : "";
  const needsChoice=!!draftName && !match && !explicitNew;
  const choices=useMemo(()=>{
    const names=new Map<string,number>();
    const selectable=found.filter(quotable);
    for (const c of selectable) names.set(compact(c.name),(names.get(compact(c.name))??0)+1);
    return selectable.map((c,i)=>({value:"customer-"+c.id+(recentCount && !mineCount && i===recentCount ? "-more" : ""),
      label:c.name, keywords:[name],
      disabled:names.get(compact(c.name))!>1 && c.id!==exactId?.id}));
  },[found,name,exactId,recentCount,mineCount]);
  const entries=[...choices];
  if (!key) {
    if (mineCount) entries.splice(recentCount,0,{value:"group-mine",label:"我的客户",keywords:[],disabled:true});
    if (recentCount) entries.unshift({value:"group-recent",label:"最近使用",keywords:[],disabled:true});
  }
  const lookupHit=needsChoice && found.length>0 && (/^\d{4,}$/.test(needle)||/^kh\d+$/.test(needle) ||
    found.some(c=>compact(c.alias||"")===key || c.contacts.some(p=>compact(p.name||"")===key)));
  const canCreate=ready && needsChoice && !blockReason && !lookupHit;
  if (canCreate) entries.push({value:"new-"+fresh.id,label:"＋ 新建客户「"+draftName+"」",keywords:[name],disabled:false});

  function change(value:string) {
    setError("");
    const selected=found.find(c=>value==="customer-"+c.id || value==="customer-"+c.id+"-more");
    const create=canCreate && value==="new-"+fresh.id;
    setExplicitNew(create);
    setPicked(selected?.id ?? "");
    setName(create ? draftName : selected?.name ?? value);
  }
  function commitSearch() {
    if (!key || !ready || blockReason || picked || explicitNew) return;
    if (match) change("customer-"+match.id);
    else if (choices.length===1 && !choices[0].disabled) change(choices[0].value);
    else if (!choices.length && canCreate) change("new-"+fresh.id);
    else setError("请选择对应的客户名称。");
  }
  function cancel() {
    if (locked.current) return;
    backup.clear();
    if (reserved.current&&!completed.current) void forgetQuoteDraft(options,session.id,true).catch(()=>{});
    close();
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(locked.current || blockReason || needsChoice || !ready || !draftName)return;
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
      let saved;
      if (c.pendingOwner) {
        // Make the local draft durable before the server can assign an unowned customer.
        const party: LinkedParty={customer:c.name,customerId:c.id,contactId:null,customerCreatedForQuote:false,
          customerSnapshot:{code:c.code,name:c.name,contact:null,addresses:c.addresses.filter(a=>a.isDefault)}};
        saved=await updateIntakeParty(options,session.id,party);
        if (!saved) throw new Error("未能保存草稿，请重试。");
        try {
          await request<SyncResult>("/quote","POST",{requestId:session.id,code:asSalesDraft(saved).id,
            customerId:c.id,revision:c.revision,create:false,contactId:null,confirmed:false});
        } catch (err) {
          // A disconnected response does not imply that the server rolled back the claim.
          const receipt=await request<{customerId:string|null}>("/quote/"+session.id).catch(()=>null);
          if (receipt?.customerId!==c.id) {
            await forgetQuoteDraft(options,session.id);
            throw err;
          }
        }
        notifyChanges();
      } else {
        const sync=await syncParty(options,session.id,asSalesDraft(draft).id,c,"",false,false,true);
        saved=sync.draft!;
      }
      completed.current=true;
      backup.clear();
      close();
      options.onCreated(asSalesDraft(saved));
    } catch(err) {
      setError(message(err));
      setSuggest(undefined);void directory.reload();retry(v=>v+1);
    } finally {locked.current=false;setSaving(false);}
  }
  return <Dialog open={open} onOpenChange={v=>{if(!v)cancel();}}>
      <DialogContent id="sales-create-dialog" className="arc-workbench-theme quick-quote-intake" title="新建报价" closeLabel="关闭新建报价"
        onOpenAutoFocus={e=>{
          e.preventDefault();
          if (session.customer) document.querySelector<HTMLButtonElement>("#sales-create-form .quick-quote-actions button:enabled")?.focus();
          else input.current?.focus();
        }}
        onEscapeKeyDown={e=>{if(input.current?.getAttribute("aria-expanded")==="true")e.preventDefault();}}
        onCloseAutoFocus={e=>{e.preventDefault();if(!completed.current&&session.trigger?.isConnected)session.trigger.focus({preventScroll:true});}}>
        <form id="sales-create-form" className="quick-quote-form" onSubmit={submit} noValidate
          onPointerDownCapture={event=>{
            // Arc closes on outside pointerdown. Keep the pressed target stationary until click.
            const slot=spacer;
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
          <div className="quote-customer-search" ref={setSpacer}>
            <Combobox ref={input} id="quote-customer" label="客户名称" placeholder="搜索或新建客户" value={name}
              autoComplete="off" maxLength={500} required disabled={saving} allowCustomValue
              onKeyDownCapture={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)e.stopPropagation();}}
              aria-invalid={!!error||!!blockReason} options={entries} onValueChange={change} onCommitCustomValue={commitSearch}
              emptyMessage={notice?"暂时无法读取客户":!ready?"正在读取客户…":blockReason?"暂无可选客户":
                explicitNew?"输入其他名称可重新搜索":key?"暂无可选客户":"输入名称搜索或新建客户"}/>
          </div>
          {notice && <p role="alert" className="intake-error">{notice} <button type="button" className="customer-text-button"
            onClick={()=>{setSuggest(undefined);void directory.reload();retry(v=>v+1);input.current?.focus();}}>重新读取</button></p>}
          {ready && blockReason && !error && <p className="intake-error" role="alert">{blockReason}</p>}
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
            {backup.notice}
            <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={cancel}>取消</Button>
            <Button type="submit" variant="primary" size="sm" disabled={!draftName||!!blockReason||needsChoice||!ready} loading={saving}>创建草稿</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>;
}
