import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useIntakeBackup } from "./draft-recovery";
import Button from "./arc/button/button";
import { ArrowRight, Check, Plus } from "lucide-react";
import { QuoteSwitch, useQuoteGlass } from "./quote-intake-motion";
import { RadioCards } from "./arc/radio-cards/radio-cards";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { Input } from "./arc/input/input";
import { IntakeProgress, ResultName, StartSearch, type ResultRow } from "./quote-start-search";
import { initialHistory, OrderPicker, type QuoteOrder } from "./quote-order-picker";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { CustomerEditor } from "./customer-editor";
import { newCustomer, normalizedName, notifyChanges, quotable, readCustomer,
  request, searchTerms, useCustomers, type Customer, type CustomerRef } from "./customers-api";
import { asSalesDraft, updateIntakeParty, type InquiryType, type LinkedParty } from "./quote-intake-store";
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

// Pinyin initials are a search hint only. Never resolve a customer's identity from transliteration.
const pinyin=new Intl.Collator("zh-CN-u-co-pinyin");
const letters="abcdefghjklmnopqrstwxyz";
const initials=Array.from("阿八嚓搭妸发旮哈击喀垃妈拿哦趴七然撒塌挖夕压匝");
function nameInitials(text:string){
  return Array.from(text.toLowerCase(),char=>{
    if(!/\p{Script=Han}/u.test(char))return char;
    let i=initials.length-1;
    while(i>0 && pinyin.compare(char,initials[i])<0)i--;
    return letters[i];
  }).join("");
}

function searchKey(value:string) {
  const text=compact(value);
  if (/^kh-\d*$/.test(text)) return text.replace("-","");
  return /^[+()\d-]+$/.test(text) && /\d/.test(text) ? text.replace(/\D/g,"") : text;
}

function useCustomerSearch(records:Customer[], recent:string[], owner:string, name:string, group:string) {
  const index=useMemo(()=>records.map(c=>({
    c, full:compact(c.name), code:searchKey(c.code), mine:c.ownerId===owner && !!owner && !c.pendingOwner,
    terms:[...searchTerms(c).filter(Boolean).map(searchKey),nameInitials(compact(c.name))]
  })),[records,owner]);
  return useMemo(()=>{
    const key=compact(name);
    const ids=new Map(index.map(row=>[row.c.id,row]));
    const last=recent.map(id=>ids.get(id)?.c).filter((c):c is Customer=>!!c && quotable(c)).slice(0,5);
    const mine=index.filter(row=>row.mine && quotable(row.c)).map(row=>row.c);
    const section=group || (!last.length && mine.length?"mine":"recent");
    if(!key)return {section,found:section==="mine"?mine:last,exact:[] as Customer[]};
    const needle=searchKey(key);
    const words=normalizedName(name).split(" ").filter(Boolean).map(searchKey);
    const hits=index.filter(row=>row.terms.some(s=>s.includes(needle)) ||
      words.every(word=>row.terms.some(s=>s.includes(word))));
    const codes=hits.filter(row=>row.code===needle);
    const legacy=hits.filter(row=>row.c.sourceCode && compact(row.c.sourceCode)===key);
    const exact=codes.length?codes:legacy.length?legacy:hits.filter(row=>row.full===key);
    const rank=(row:typeof hits[number])=>{
      const used=recent.indexOf(row.c.id);
      return (exact.includes(row)?0:1000)+(row.mine?0:100)+(used<0?60:used*10)+
        (row.full.startsWith(key)?0:row.full.includes(key)?1:2);
    };
    return {section,found:hits.sort((a,b)=>rank(a)-rank(b)).map(row=>row.c),exact:exact.map(row=>row.c)};
  },[index,recent,name,group]);
}

const methods=[
  {value:"new", label:"全新报价"},
  {value:"history", label:"历史订单报价"}
];
const noIds:string[]=[];
const customerGroups=[{value:"recent",label:"最近使用"},{value:"mine",label:"我的客户"}];
const batchSize=30;

export function QuickQuoteIntake({open, session, options, close}: {
  open:boolean; session:Session; options:IntakeOptions; close:()=>void;
}) {
  const origin=session.opportunity;
  const {observeForm,...glass}=useQuoteGlass();
  const [inquiryType,setInquiryType]=useState<InquiryType>(origin?.tender ? "投标" : "常规");
  const [bidDeadline,setBidDeadline]=useState(origin?.tender?.deadline ?? "");
  const [bidOpening,setBidOpening]=useState(origin?.tender?.opening ?? "");
  const [name,setName]=useState(session.customer?.name ?? session.customerName ?? "");
  const [picked,setPicked]=useState(session.customer?.id ?? "");
  const [explicitNew,setExplicitNew]=useState(false);
  const [group,setGroup]=useState("");
  const [limit,setLimit]=useState(batchSize);
  const [method,setMethod]=useState("new");
  const [history,setHistory]=useState(initialHistory);
  const [order,setOrder]=useState<QuoteOrder|null>(null);
  const [suggest,setSuggest]=useState<Suggestions>();
  const [loadError,setLoadError]=useState("");
  const [attempt,retry]=useState(0);
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const locked=useRef(false);
  const completed=useRef(false);
  const [requestId,setRequestId]=useState(session.id);
  const [fresh,setFresh]=useState(()=>newCustomer());
  const backup=useIntakeBackup("quick:"+(origin?.id??session.customer?.id??"new"),open,
    {name,picked,group,explicitNew,method,history,kind:inquiryType,deadline:bidDeadline,opening:bidOpening,requestId,newId:fresh.id},data=>{
      if(locked.current||completed.current)return false;
      setInquiryType(origin?.tender || data.kind==="投标" ? "投标" : "常规");
      setBidDeadline(data.deadline ?? origin?.tender?.deadline ?? "");
      setBidOpening(data.opening ?? origin?.tender?.opening ?? "");
      setName(data.name);setPicked(data.picked);setGroup(data.group??"");
      setExplicitNew(!!data.explicitNew);
      setMethod(data.method==="history"?"history":"new");
      setHistory(data.history??initialHistory);setOrder(null);
      if(data.requestId)setRequestId(data.requestId);
      if(data.newId)setFresh(current=>({...current,id:data.newId}));
      return true;
    });
  const directory=useCustomers(open);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setLoadError("");
    request<Suggestions>("/quote","GET",undefined,controller.signal).then(data=>{
      if(!controller.signal.aborted)setSuggest(data);
    }).catch(e=>{if(!controller.signal.aborted)setLoadError(message(e));});
    return ()=>controller.abort();
  },[open,attempt]);
  const notice=directory.error||loadError;
  const ready=directory.loaded && !!suggest && !notice;
  // Delegated customers are quote-only references, never a grant to browse their CRM data.
  const records=useMemo(()=>{
    if(!ready)return [];
    const ids=new Set(directory.items.map(c=>c.id));
    return directory.items.concat((suggest.granted??[]).filter(c=>!ids.has(c.id)).map(c=>({...fresh,...c})));
  },[directory.items,ready,suggest,fresh]);
  const byId=useMemo(()=>new Map(records.map(c=>[c.id,c])),[records]);
  const {section,found,exact}=useCustomerSearch(records,suggest?.recent??noIds,options.ownerId,name,group);
  const fromOrder=method==="history";
  const draftName=name.trim();
  const key=compact(name);
  const needle=searchKey(key);
  const removed=key && !exact.length && suggest?.removed.some(c=>searchKey(c.code??"")===needle || compact(c.name)===key);
  const chosenId=fromOrder?order?.customerId:picked;
  const customer=chosenId ? byId.get(chosenId) : undefined;
  const match=customer ?? (!fromOrder && exact.length===1 ? exact[0] : undefined);
  const wrongLead=!!origin && !!(match||!fromOrder) && normalizedName(match?.name??name)!==normalizedName(session.customerName??"");
  const blockReason=!ready ? "" : wrongLead ? "请选择与商机名称相同的客户。" :
    chosenId && !customer ? "客户资料或报价授权已变更，请重新选择。" :
    !fromOrder && removed ? "回收站有匹配的客户，请联系管理员恢复。" :
    !fromOrder && !customer && exact.length>1 ? "存在同名客户，请用完整客户编号或联系人查找。" :
    match?.paused ? "客户已停用，无法发起报价。" : match?.poolTeam ? "请先完成公海认领。" : "";
  const lookupHit=found.length>0 && (/^\d{4,}$/.test(needle)||/^kh\d+$/.test(needle) ||
    found.some(c=>compact(c.alias||"")===key || c.contacts.some(p=>compact(p.name||"")===key)));
  const canCreate=!fromOrder && ready && !!key && !exact.length && !blockReason && !lookupHit;
  const validOrder=order && order.id===history.choice?.orderId && order.token===history.choice.token &&
    history.choice.lineKeys.length>0 && history.choice.lineKeys.every(k=>order.lines.some(line=>line.key===k));
  const canSubmit=ready && !blockReason && !saving && (fromOrder ? !!customer && validOrder : !!customer || (explicitNew && canCreate));
  const available=found.filter(quotable);
  const counts=new Map<string,number>();
  for(const c of available)counts.set(compact(c.name),(counts.get(compact(c.name))??0)+1);
  // Recovery restores an ID and a query, not the previous pagination depth.
  // Include a valid saved selection without rendering hundreds of earlier matches.
  const visible=available.slice(0,limit);
  if(!fromOrder && customer && quotable(customer) && !visible.some(c=>c.id===customer.id))
    visible.unshift(customer);
  const rows:ResultRow[]=visible.map(c=>({
    key:"customer-"+c.id,label:c.name,selected:picked===c.id,
    disabled:counts.get(compact(c.name))!>1 && !(exact.length===1 && exact[0].id===c.id) && picked!==c.id,
    content:<><ResultName text={c.name} query={name}/>
      {picked===c.id && <span className="start-customer-icon" aria-hidden="true"><Check size={13} strokeWidth={2.5}/></span>}</>
  }));
  if(canCreate){
    const text="新建客户「"+draftName+"」";
    rows.push({key:"new-"+fresh.id,label:text,selected:explicitNew,
      content:<><ResultName text={text}/><span className="start-customer-icon" aria-hidden="true">
        {explicitNew ? <Check size={13} strokeWidth={2.5}/> : <Plus size={16}/>}
      </span></>});
  }

  function change(value:string) {
    setError("");setName(value);setPicked("");setExplicitNew(false);setLimit(batchSize);
  }
  function select(value:string) {
    if(locked.current)return;
    setError("");
    if(value==="new-"+fresh.id && canCreate){
      setExplicitNew(!explicitNew);setPicked("");
    } else {
      const c=byId.get(value.slice("customer-".length));
      if(c){setPicked(picked===c.id?"":c.id);setExplicitNew(false);}
    }
    input.current?.focus({preventScroll:true});
  }
  function reload(){
    setSuggest(undefined);void directory.reload();retry(v=>v+1);input.current?.focus();
  }
  function cancel() {
    if(locked.current)return;
    backup.clear();close();
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(locked.current || completed.current || !canSubmit)return;
    if(inquiryType==="投标" && (!bidDeadline || !bidOpening || bidOpening<bidDeadline)){
      setError(!bidDeadline || !bidOpening ? "请填写截标时间和开标时间。" : "开标时间不能早于截标时间。");
      return;
    }
    locked.current=true;setSaving(true);setError("");
    try {
      const c=customer ?? {...fresh,name:draftName};
      const draft={
        inquiryType, bid: inquiryType==="投标" ? {deadline:bidDeadline,opening:bidOpening} : undefined,
        originOpportunityId:origin?.id,
        project:origin ? {id:origin.id,name:origin.project,customer:c.name} : null,
        source:origin?.tender?.url ? "招投标网站" : origin ? "商机线索" : "",due:""
      };
      type Receipt = {customerId:string;code:string;createdAt:string;party:LinkedParty;
        selection?:Parameters<IntakeOptions["onCreated"]>[1]};
      let receipt:Receipt;
      try {
        receipt=await request<Receipt>("/quote","POST",{
          requestId,customerId:c.id,revision:c.revision,create:!c.revision,
          fields:!c.revision?{name:c.name}:undefined,contactId:null,confirmed:false,draft,
          history:fromOrder?history.choice:undefined
        });
      } catch(err) {
        // A lost response may follow a successful commit. Keep the original request id on retries.
        const found=await request<Receipt>("/quote/"+requestId).catch(()=>null);
        if(!found?.code || found.customerId!==c.id)throw err;
        const sources=found.selection?.lines.map(line=>"sourceOrder" in line
          ? line.sourceOrder as {id:string;lineKey:string} : undefined) ?? [];
        const expected=fromOrder ? history.choice : null;
        if(expected ? sources.length!==expected.lineKeys.length || sources.some((source,index)=>
          source?.id!==expected.orderId || source.lineKey!==expected.lineKeys[index]) : sources.some(Boolean))throw err;
        receipt=found;
      }
      if(!receipt.code || receipt.customerId!==c.id)throw new Error("未能确认报价编号，请刷新后核对草稿。");
      const saved=asSalesDraft({...draft,...receipt.party,requestId,kind:"quote",key:0,lines:[],
        ownerId:options.ownerId,companyId:options.companyId,owner:options.owner,company:options.company,
        createdAt:receipt.createdAt,officialCode:receipt.code});
      completed.current=true;
      backup.clear();close();notifyChanges();options.onCreated(saved,receipt.selection);
    } catch(err) {
      setError(message(err));reload();
      if(fromOrder)setOrder(null);
    } finally {locked.current=false;setSaving(false);}
  }
  const issue=error||blockReason;
  const customerStatus=!ready ? !notice && <IntakeProgress label="读取客户"/> :
    !rows.length && !issue && <span role="status">{key?"没有可选客户":section==="recent"?"暂无最近使用的客户":"暂无本人负责的客户"}</span>;
  return <Dialog open={open} onOpenChange={v=>{if(!v)cancel();}}>
    <DialogContent {...glass} id="sales-create-dialog" className="arc-workbench-theme quick-quote-intake" title="发起报价" closeLabel="关闭发起报价"
      onOpenAutoFocus={e=>{e.preventDefault();input.current?.focus();}}
      onCloseAutoFocus={e=>{e.preventDefault();if(!completed.current&&session.trigger?.isConnected)session.trigger.focus({preventScroll:true});}}>
      <form ref={observeForm} id="sales-create-form" className="quick-quote-form" onSubmit={submit} noValidate
        data-recent-count={suggest?.recent.length} data-method={method}
        onKeyDownCapture={e=>{
          if(e.nativeEvent.isComposing || e.nativeEvent.keyCode===229){e.stopPropagation();return;}
          if(e.key==="Enter" && (e.ctrlKey||e.metaKey)){
            e.preventDefault();e.stopPropagation();e.currentTarget.requestSubmit();
          } else if(e.key==="Enter" && e.target instanceof HTMLInputElement && e.target.type!=="search"){
            e.preventDefault();
          }
        }}>
        <QuoteSwitch placement="method" second={fromOrder} disabled={saving}>
          <RadioCards className="start-method" options={methods} aria-label="报价方式" minColumnWidth={85}
            value={method} disabled={saving} onValueChange={choice=>{
              setError("");setMethod(choice);
              requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
            }}/>
        </QuoteSwitch>
        {origin && <div className="quote-link-summary"><span>来源商机</span><strong>{origin.project}</strong></div>}
        {fromOrder ? <OrderPicker input={input} customerId={session.customer?.id}
          customerName={origin?session.customerName:undefined} disabled={saving}
          search={history} current={order} update={(next,item)=>{
            setHistory(next);setOrder(item);
            if(next!==history)setError("");
          }}/> :
          <StartSearch id="quote-customer" input={input} label="客户名称" value={name}
            placeholder="搜索或新建客户" change={change} disabled={saving} choose={select}
            rows={rows} resetKey={section+"|"+name} invalid={!!issue} status={customerStatus}
            controls={<SegmentedControl label="客户范围" className="start-groups"
              value={section} options={customerGroups.map(g=>({...g,disabled:saving}))}
              onValueChange={value=>{if(key||value!==section){change("");setGroup(value);}}}/>}
            more={available.length>limit?()=>setLimit(prev=>prev+batchSize):undefined}/>}
        {notice && <p role="alert" className="intake-error">{notice}
          <button type="button" className="customer-text-button" onClick={reload}>重新读取</button></p>}
        {fromOrder && !ready && !notice && <IntakeProgress label="核对客户"/>}
        {inquiryType==="投标" && <div className="quick-quote-bid-dates">
          <Input label="截标时间（北京时间）" type="datetime-local" value={bidDeadline} required disabled={saving}
            onChange={event=>{setError("");setBidDeadline(event.target.value);}}/>
          <Input label="开标时间（北京时间）" type="datetime-local" value={bidOpening} min={bidDeadline} required disabled={saving}
            onChange={event=>{setError("");setBidOpening(event.target.value);}}/>
        </div>}
        {issue && <p className="intake-error" role="alert">{issue}</p>}
        <div className="quick-quote-actions">
          {backup.notice}
          <QuoteSwitch placement="kind" second={inquiryType==="投标"} disabled={saving||!!origin?.tender}>
            <SegmentedControl className="start-kind" label="报价类型" fullWidth value={inquiryType}
              options={["常规","投标"].map(value=>({value,label:value+"报价",disabled:saving||!!origin?.tender}))}
              onValueChange={value=>{setError("");setInquiryType(value==="投标"?"投标":"常规");}}/>
          </QuoteSwitch>
          {saving && <IntakeProgress label="创建报价"/>}
          <Button type="submit" variant="primary" disabled={!canSubmit} loading={saving} aria-keyshortcuts="Control+Enter Meta+Enter">
            开始报价<ArrowRight size={15} strokeWidth={1.75} aria-hidden/>
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
